import { inflateSync } from "fflate";
import type { WorkspaceFileInput } from "./types.js";

export const DEFAULT_MAX_WORKSPACE_FILES = 2_000;
export const DEFAULT_MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

export type WorkspaceImportErrorCode =
  | "INVALID_INPUT"
  | "INVALID_PATH"
  | "DUPLICATE_PATH"
  | "UNSUPPORTED_FILE_TYPE"
  | "INVALID_ARCHIVE"
  | "UNSUPPORTED_ARCHIVE_FEATURE"
  | "TOO_MANY_FILES"
  | "SIZE_LIMIT_EXCEEDED"
  | "INVALID_UTF8"
  | "FILE_READ_FAILED"
  | "FILE_SIZE_MISMATCH";

export class WorkspaceImportError extends Error {
  readonly code: WorkspaceImportErrorCode;
  readonly relativePath?: string;

  constructor(code: WorkspaceImportErrorCode, message: string, relativePath?: string) {
    super(message);
    this.name = "WorkspaceImportError";
    this.code = code;
    if (relativePath !== undefined) this.relativePath = relativePath;
  }
}

/** The browser File subset needed by the pure core ingestion API. */
export interface WorkspaceFileLike {
  name: string;
  size?: number;
  relativePath?: string;
  webkitRelativePath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Bytes for environments that already have a file's contents in memory. */
export interface WorkspaceByteInput {
  relativePath: string;
  bytes: ArrayBuffer | ArrayBufferView;
}

export interface NamedWorkspaceFile {
  relativePath: string;
  file: WorkspaceFileLike;
}
export type WorkspaceImportInput = WorkspaceFileLike | WorkspaceByteInput | WorkspaceFileInput | NamedWorkspaceFile;

export interface WorkspaceSkippedFile {
  relativePath: string;
  bytes: number;
  /** Decoded text, only for Markdown files (viewable in the Markdown viewer). */
  markdownText?: string;
}

export interface WorkspaceImportLimits {
  maxFiles?: number;
  maxUncompressedBytes?: number;
  caseInsensitivePaths?: boolean;
  /** When set, non-YAML/JSON files are reported here instead of failing the import. */
  onSkipped?: (file: WorkspaceSkippedFile) => void;
}

const isSupportedPath = (relativePath: string): boolean => /\.(?:yaml|yml|json)$/i.test(relativePath);
const isMarkdownPath = (relativePath: string): boolean => /\.(?:md|markdown)$/i.test(relativePath);

const reportSkipped = (
  limits: WorkspaceImportLimits,
  relativePath: string,
  bytes: Uint8Array
): void => {
  let markdownText: string | undefined;
  if (isMarkdownPath(relativePath)) {
    try {
      markdownText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      markdownText = undefined;
    }
  }
  limits.onSkipped?.({ relativePath, bytes: bytes.byteLength, ...(markdownText !== undefined ? { markdownText } : {}) });
};

const resolveLimits = (limits: WorkspaceImportLimits): Required<Omit<WorkspaceImportLimits, "onSkipped">> => {
  const resolved = {
    maxFiles: limits.maxFiles ?? DEFAULT_MAX_WORKSPACE_FILES,
    maxUncompressedBytes: limits.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES,
    caseInsensitivePaths: limits.caseInsensitivePaths ?? false
  };
  if (
    typeof resolved.caseInsensitivePaths !== "boolean" ||
    !Number.isSafeInteger(resolved.maxFiles) ||
    resolved.maxFiles < 0 ||
    !Number.isSafeInteger(resolved.maxUncompressedBytes) ||
    resolved.maxUncompressedBytes < 0
  ) {
    throw new WorkspaceImportError("INVALID_INPUT", "Import limits must be non-negative safe integers.");
  }
  return resolved;
};

const isFileLike = (input: WorkspaceImportInput): input is WorkspaceFileLike =>
  "arrayBuffer" in input && typeof input.arrayBuffer === "function";

const isTextInput = (input: WorkspaceImportInput): input is WorkspaceFileInput =>
  "text" in input && typeof input.text === "string";

const normalizeRelativePath = (path: string): string => {
  if (path.length === 0 || path.includes("\0")) {
    throw new WorkspaceImportError("INVALID_PATH", "Workspace paths must be non-empty and contain no NUL bytes.", path);
  }

  const slashPath = path.replaceAll("\\", "/");
  if (slashPath.startsWith("/") || /^[A-Za-z]:/.test(slashPath)) {
    throw new WorkspaceImportError("INVALID_PATH", `Absolute workspace path is not allowed: "${path}".`, path);
  }

  const segments = slashPath.split("/");
  if (segments.some((segment) => segment === "..")) {
    throw new WorkspaceImportError("INVALID_PATH", `Path traversal is not allowed: "${path}".`, path);
  }

  const normalized = segments.filter((segment) => segment !== "" && segment !== ".").join("/");
  if (normalized.length === 0) {
    throw new WorkspaceImportError("INVALID_PATH", `Workspace path does not name a file: "${path}".`, path);
  }
  return normalized;
};

const pathCollisionKey = (path: string, caseInsensitive: boolean): string =>
  caseInsensitive ? path.toLowerCase() : path;

const validateSupportedPath = (relativePath: string): void => {
  if (!isSupportedPath(relativePath)) {
    throw new WorkspaceImportError(
      "UNSUPPORTED_FILE_TYPE",
      `Unsupported workspace file type: "${relativePath}". Only YAML and JSON files are accepted.`,
      relativePath
    );
  }
};

interface ZipEntryMetadata {
  path: string;
  offset: number;
  compressedSize: number;
  method: number;
  crc: number;
  uncompressedSize: number;
  isDirectory: boolean;
}

const readZipMetadata = (
  bytes: Uint8Array,
  maxFiles: number,
  maxUncompressedBytes: number,
  allowUnsupported: boolean,
  caseInsensitivePaths: boolean
): ZipEntryMetadata[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEndRecordLength = 22;
  const maxCommentLength = 65_535;
  const searchStart = Math.max(0, bytes.byteLength - minEndRecordLength - maxCommentLength);
  let endRecordOffset = -1;
  for (let offset = bytes.byteLength - minEndRecordLength; offset >= searchStart; offset -= 1) {
    if (
      view.getUint32(offset, true) === 0x06054b50 &&
      offset + minEndRecordLength + view.getUint16(offset + 20, true) === bytes.byteLength
    ) {
      endRecordOffset = offset;
      break;
    }
  }
  if (endRecordOffset < 0) {
    throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP end-of-central-directory record is missing.");
  }

  const diskNumber = view.getUint16(endRecordOffset + 4, true);
  const centralDirectoryDisk = view.getUint16(endRecordOffset + 6, true);
  const diskEntryCount = view.getUint16(endRecordOffset + 8, true);
  const entryCount = view.getUint16(endRecordOffset + 10, true);
  const centralDirectorySize = view.getUint32(endRecordOffset + 12, true);
  const centralDirectoryOffset = view.getUint32(endRecordOffset + 16, true);
  const commentLength = view.getUint16(endRecordOffset + 20, true);
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    diskEntryCount !== entryCount ||
    entryCount === 0xffff ||
    centralDirectorySize === 0xffffffff ||
    centralDirectoryOffset === 0xffffffff ||
    endRecordOffset + minEndRecordLength + commentLength > bytes.byteLength
  ) {
    throw new WorkspaceImportError(
      "UNSUPPORTED_ARCHIVE_FEATURE",
      "Multi-disk, ZIP64, or malformed ZIP archives are not supported."
    );
  }
  if (centralDirectoryOffset + centralDirectorySize > endRecordOffset) {
    throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP central directory is outside the archive bounds.");
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: ZipEntryMetadata[] = [];
  const seenPaths = new Set<string>();
  let offset = centralDirectoryOffset;
  let totalUncompressedBytes = 0;
  let fileCount = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > centralDirectoryOffset + centralDirectorySize ||
      view.getUint32(offset, true) !== 0x02014b50
    ) {
      throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP central directory entry is malformed.");
    }

    const hostSystem = view.getUint8(offset + 5);
    const flags = view.getUint16(offset + 8, true);
    const compressionMethod = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const entryCommentLength = view.getUint16(offset + 32, true);
    const startDisk = view.getUint16(offset + 34, true);
    const externalAttributes = view.getUint32(offset + 38, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const recordLength = 46 + nameLength + extraLength + entryCommentLength;
    if (offset + recordLength > centralDirectoryOffset + centralDirectorySize) {
      throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP central directory entry exceeds its bounds.");
    }
    if (flags & 0x0001 || flags & 0x0040) {
      throw new WorkspaceImportError(
        "UNSUPPORTED_ARCHIVE_FEATURE",
        "Encrypted ZIP entries are not supported."
      );
    }
    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new WorkspaceImportError(
        "UNSUPPORTED_ARCHIVE_FEATURE",
        `ZIP compression method ${compressionMethod} is not supported.`
      );
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      startDisk !== 0
    ) {
      throw new WorkspaceImportError("UNSUPPORTED_ARCHIVE_FEATURE", "ZIP64 entries are not supported.");
    }

    const filenameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength);
    if (!(flags & 0x0800) && filenameBytes.some((byte) => byte > 0x7f)) {
      throw new WorkspaceImportError(
        "UNSUPPORTED_ARCHIVE_FEATURE",
        "Non-ASCII ZIP entry names must be encoded as UTF-8."
      );
    }
    let rawPath: string;
    try {
      rawPath = decoder.decode(filenameBytes);
    } catch {
      throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP entry name is not valid UTF-8.");
    }

    if (rawPath.includes("\\")) {
      throw new WorkspaceImportError(
        "INVALID_PATH",
        `ZIP paths must use POSIX separators: "${rawPath}".`,
        rawPath
      );
    }

    if (
      localHeaderOffset + 30 > centralDirectoryOffset ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new WorkspaceImportError(
        "INVALID_ARCHIVE",
        `ZIP local file header is invalid for "${rawPath}".`,
        rawPath
      );
    }
    const localFlags = view.getUint16(localHeaderOffset + 6, true);
    const localMethod = view.getUint16(localHeaderOffset + 8, true);
    const localCompressedSize = view.getUint32(localHeaderOffset + 18, true);
    const localUncompressedSize = view.getUint32(localHeaderOffset + 22, true);
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const localDataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const localName = bytes.subarray(
      localHeaderOffset + 30,
      localHeaderOffset + 30 + localNameLength
    );
    if (
      localFlags !== flags ||
      localMethod !== compressionMethod ||
      localNameLength !== nameLength ||
      localName.some((byte, nameIndex) => byte !== filenameBytes[nameIndex]) ||
      localDataOffset + compressedSize > centralDirectoryOffset ||
      (!(flags & 0x0008) &&
        (localCompressedSize !== compressedSize || localUncompressedSize !== uncompressedSize))
    ) {
      throw new WorkspaceImportError(
        "INVALID_ARCHIVE",
        `ZIP local and central directory metadata disagree for "${rawPath}".`,
        rawPath
      );
    }

    const isDirectory = rawPath.endsWith("/");
    const path = normalizeRelativePath(isDirectory ? rawPath.slice(0, -1) : rawPath);
    const collisionKey = pathCollisionKey(path, caseInsensitivePaths);
    if (seenPaths.has(collisionKey)) {
      throw new WorkspaceImportError(
        "DUPLICATE_PATH",
        `ZIP workspace contains duplicate path "${path}".`,
        path
      );
    }
    seenPaths.add(collisionKey);
    const unixMode = externalAttributes >>> 16;
    if (hostSystem === 3 && (unixMode & 0xf000) === 0xa000) {
      throw new WorkspaceImportError(
        "UNSUPPORTED_ARCHIVE_FEATURE",
        `Symbolic links are not allowed in ZIP workspaces: "${path}".`,
        path
      );
    }
    if (isDirectory && uncompressedSize !== 0) {
      throw new WorkspaceImportError(
        "INVALID_ARCHIVE",
        `ZIP directory entry "${path}" has a non-zero uncompressed size.`,
        path
      );
    }
    if (!isDirectory) {
      fileCount += 1;
      if (fileCount > maxFiles) {
        throw new WorkspaceImportError(
          "TOO_MANY_FILES",
          `ZIP workspace contains more than ${maxFiles} files.`,
          path
        );
      }
      if (!allowUnsupported) validateSupportedPath(path);
      if (uncompressedSize > maxUncompressedBytes - totalUncompressedBytes) {
        throw new WorkspaceImportError(
          "SIZE_LIMIT_EXCEEDED",
          `ZIP workspace exceeds the ${maxUncompressedBytes}-byte uncompressed size limit.`,
          path
        );
      }
      totalUncompressedBytes += uncompressedSize;
    }
    entries.push({ path, uncompressedSize, isDirectory, offset: localDataOffset, compressedSize,
      method: compressionMethod, crc: view.getUint32(offset + 16, true) });
    offset += recordLength;
  }

  if (offset !== centralDirectoryOffset + centralDirectorySize) {
    throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP central directory size does not match its entries.");
  }
  return entries;
};

const extractWorkspaceZipBytes = (
  bytes: Uint8Array,
  limits: Required<Omit<WorkspaceImportLimits, "onSkipped">>,
  allowUnsupported: boolean
): WorkspaceByteInput[] => {
  const metadata = readZipMetadata(
    bytes,
    limits.maxFiles,
    limits.maxUncompressedBytes,
    allowUnsupported,
    limits.caseInsensitivePaths
  );
  const files = metadata.filter((entry) => !entry.isDirectory);
  if (files.length === 0) {
    throw new WorkspaceImportError("INVALID_ARCHIVE", "ZIP workspace contains no YAML or JSON files.");
  }

  const byteInputs: WorkspaceByteInput[] = [];
  for (const entry of files) {
    const data = bytes.subarray(entry.offset, entry.offset + entry.compressedSize);
    let archiveBytes: Uint8Array;
    try {
      // One sentinel byte detects oversized inflation without allocating unbounded output.
      archiveBytes = entry.method === 0 ? data : inflateSync(data, { out: new Uint8Array(entry.uncompressedSize + 1) });
    } catch (error) {
      throw new WorkspaceImportError("INVALID_ARCHIVE", `Cannot inflate "${entry.path}": ${String(error)}`, entry.path);
    }
    let crc = -1;
    for (const byte of archiveBytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
    if (archiveBytes.byteLength !== entry.uncompressedSize || (~crc >>> 0) !== entry.crc) {
      throw new WorkspaceImportError(
        "INVALID_ARCHIVE",
        `ZIP size or checksum does not match the declaration for "${entry.path}".`,
        entry.path
      );
    }
    byteInputs.push({ relativePath: entry.path, bytes: archiveBytes });
  }
  return byteInputs;
};

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

const getBytes = (input: WorkspaceImportInput): Promise<Uint8Array> | Uint8Array => {
  if ("file" in input) return input.file.arrayBuffer().then(buffer => new Uint8Array(buffer));
  if (isFileLike(input)) {
    return input.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  if (isTextInput(input)) return new TextEncoder().encode(input.text);
  if (input.bytes instanceof ArrayBuffer) return new Uint8Array(input.bytes);
  if (ArrayBuffer.isView(input.bytes)) {
    return new Uint8Array(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength);
  }
  throw new WorkspaceImportError("INVALID_INPUT", "Expected a File-like object or byte buffer.");
};

/**
 * Validate and materialize files or directory selections into parser-ready inputs.
 * Paths are POSIX-normalized, text is decoded as strict UTF-8, and no input is silently skipped.
 */
export async function normalizeWorkspaceInputs(
  inputs: readonly WorkspaceImportInput[],
  limits: WorkspaceImportLimits = {}
): Promise<WorkspaceFileInput[]> {
  if (!Array.isArray(inputs)) {
    throw new WorkspaceImportError("INVALID_INPUT", "Workspace inputs must be supplied as an array.");
  }
  const resolvedLimits = resolveLimits(limits);
  const { maxFiles, maxUncompressedBytes, caseInsensitivePaths } = resolvedLimits;
  if (inputs.length > maxFiles) {
    throw new WorkspaceImportError(
      "TOO_MANY_FILES",
      `Workspace contains ${inputs.length} files; the limit is ${maxFiles}.`
    );
  }

  const normalizedFiles: WorkspaceFileInput[] = [];
  const seenPaths = new Set<string>();
  let totalBytes = 0;

  for (const input of inputs) {
    if (!input || typeof input !== "object") {
      throw new WorkspaceImportError("INVALID_INPUT", "Each workspace input must be a File-like object or byte buffer.");
    }

    const file = "file" in input ? input.file : isFileLike(input) ? input : undefined;
    const rawPath = isFileLike(input)
      ? input.relativePath || input.webkitRelativePath || input.name
      : input.relativePath;
    if (typeof rawPath !== "string") {
      throw new WorkspaceImportError("INVALID_PATH", "Each workspace input must have a relative path.");
    }
    const relativePath = normalizeRelativePath(rawPath);
    if (file?.size !== undefined) {
      if (!Number.isSafeInteger(file.size) || file.size < 0) {
        throw new WorkspaceImportError("INVALID_INPUT", "File size must be a non-negative safe integer.", relativePath);
      }
      if (file.size > maxUncompressedBytes - totalBytes) {
        throw new WorkspaceImportError(
          "SIZE_LIMIT_EXCEEDED",
          `Workspace exceeds the ${maxUncompressedBytes}-byte uncompressed size limit.`,
          relativePath
        );
      }
    }

    let bytes: Uint8Array;
    try {
      bytes = await getBytes(input);
    } catch (error) {
      if (error instanceof WorkspaceImportError) throw error;
      throw new WorkspaceImportError(
        "FILE_READ_FAILED",
        `Could not read "${relativePath}": ${error instanceof Error ? error.message : String(error)}`,
        relativePath
      );
    }
    if (file?.size !== undefined && file.size !== bytes.byteLength) {
      throw new WorkspaceImportError(
        "FILE_SIZE_MISMATCH",
        `Reported size (${file.size}) does not match the read size (${bytes.byteLength}).`,
        relativePath
      );
    }
    if (bytes.byteLength > maxUncompressedBytes - totalBytes) {
      throw new WorkspaceImportError(
        "SIZE_LIMIT_EXCEEDED",
        `Workspace exceeds the ${maxUncompressedBytes}-byte uncompressed size limit.`,
        relativePath
      );
    }

    if (relativePath.toLowerCase().endsWith(".zip")) {
      const archiveInputs = extractWorkspaceZipBytes(bytes, {
        maxFiles: maxFiles - normalizedFiles.length,
        maxUncompressedBytes: maxUncompressedBytes - totalBytes,
        caseInsensitivePaths
      }, limits.onSkipped !== undefined);
      for (const archiveInput of archiveInputs) {
        const archivePath = normalizeRelativePath(archiveInput.relativePath);
        const collisionKey = pathCollisionKey(archivePath, caseInsensitivePaths);
        if (seenPaths.has(collisionKey)) {
          throw new WorkspaceImportError(
            "DUPLICATE_PATH",
            `More than one input resolves to "${archivePath}".`,
            archivePath
          );
        }
        const archiveBytes =
          archiveInput.bytes instanceof ArrayBuffer
            ? new Uint8Array(archiveInput.bytes)
            : new Uint8Array(
                archiveInput.bytes.buffer,
                archiveInput.bytes.byteOffset,
                archiveInput.bytes.byteLength
              );
        if (!isSupportedPath(archivePath)) {
          reportSkipped(limits, archivePath, archiveBytes);
          continue;
        }
        const text = decodeWorkspaceText(archivePath, archiveBytes);
        normalizedFiles.push({
          relativePath: archivePath,
          name: archivePath.slice(archivePath.lastIndexOf("/") + 1),
          text
        });
        seenPaths.add(collisionKey);
        totalBytes += archiveBytes.byteLength;
      }
      continue;
    }

    if (!isSupportedPath(relativePath) && limits.onSkipped) {
      reportSkipped(limits, relativePath, bytes);
      continue;
    }
    validateSupportedPath(relativePath);
    if (normalizedFiles.length >= maxFiles) {
      throw new WorkspaceImportError("TOO_MANY_FILES", `Workspace contains more than ${maxFiles} files.`, relativePath);
    }
    const collisionKey = pathCollisionKey(relativePath, caseInsensitivePaths);
    if (seenPaths.has(collisionKey)) {
      throw new WorkspaceImportError(
        "DUPLICATE_PATH",
        `More than one input resolves to "${relativePath}".`,
        relativePath
      );
    }

    const text = decodeWorkspaceText(relativePath, bytes);

    const name = relativePath.slice(relativePath.lastIndexOf("/") + 1);
    normalizedFiles.push({ relativePath, name, text });
    seenPaths.add(collisionKey);
    totalBytes += bytes.byteLength;
  }

  return normalizedFiles;
}

const decodeWorkspaceText = (relativePath: string, bytes: Uint8Array): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new WorkspaceImportError(
      "INVALID_UTF8",
      `File "${relativePath}" is not valid UTF-8 text.`,
      relativePath
    );
  }
};

export async function normalizeWorkspaceZip(
  archive: WorkspaceByteInput | WorkspaceFileLike,
  limits: WorkspaceImportLimits = {}
): Promise<WorkspaceFileInput[]> {
  const resolvedLimits = resolveLimits(limits);
  const rawPath = isFileLike(archive)
    ? archive.relativePath || archive.webkitRelativePath || archive.name
    : archive.relativePath;
  const relativePath = normalizeRelativePath(rawPath);
  if (!relativePath.toLowerCase().endsWith(".zip")) {
    throw new WorkspaceImportError("INVALID_INPUT", "ZIP archive input must have a .zip path.", relativePath);
  }
  if (isFileLike(archive) && archive.size !== undefined) {
    if (!Number.isSafeInteger(archive.size) || archive.size < 0) {
      throw new WorkspaceImportError("INVALID_INPUT", "Archive size must be a non-negative safe integer.", relativePath);
    }
    if (archive.size > resolvedLimits.maxUncompressedBytes) {
      throw new WorkspaceImportError(
        "SIZE_LIMIT_EXCEEDED",
        `Archive exceeds the ${resolvedLimits.maxUncompressedBytes}-byte input limit.`,
        relativePath
      );
    }
  }
  let bytes: Uint8Array;
  try {
    bytes = await getBytes(archive);
  } catch (error) {
    if (error instanceof WorkspaceImportError) throw error;
    throw new WorkspaceImportError(
      "FILE_READ_FAILED",
      `Could not read "${relativePath}": ${error instanceof Error ? error.message : String(error)}`,
      relativePath
    );
  }
  if (isFileLike(archive) && archive.size !== undefined && archive.size !== bytes.byteLength) {
    throw new WorkspaceImportError(
      "FILE_SIZE_MISMATCH",
      `Reported size (${archive.size}) does not match the read size (${bytes.byteLength}).`,
      relativePath
    );
  }
  const extracted = extractWorkspaceZipBytes(bytes, resolvedLimits, limits.onSkipped !== undefined);
  return normalizeWorkspaceInputs(extracted, resolvedLimits);
}
