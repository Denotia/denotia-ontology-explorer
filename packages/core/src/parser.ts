import {
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  type Node as YamlNode
} from "yaml";
import type { Diagnostic, SourceLocation } from "./types.js";

export interface ParsedSourceDocument {
  documentId: string;
  relativePath: string;
  name: string;
  mediaType: "application/yaml" | "application/json";
  text: string;
  value: unknown;
  diagnostics: Diagnostic[];
  locatePointer: (jsonPointer: string) => SourceLocation;
}

const escapePointerSegment = (segment: string): string =>
  segment.includes("~") || segment.includes("/")
    ? segment.replaceAll("~", "~0").replaceAll("/", "~1")
    : segment;

const ISO_DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function locator(documentId: string, relativePath: string, lineCounter: LineCounter) {
  return (
    pointer: string,
    range: readonly [number, number, number] | readonly [number, number] | null | undefined
  ): SourceLocation => {
    const normPtr = pointer || "/";
    if (!range) {
      return {
        origin: "source",
        documentId,
        relativePath,
        path: normPtr,
        startLine: 1,
        startColumn: 1,
        endLine: 1,
        endColumn: 1,
        startOffset: 0,
        endOffset: 0
      };
    }
    const startOffset = range[0];
    const endOffset = Math.max(startOffset, range[1]);
    const startPos = lineCounter.linePos(startOffset);
    const endPos =
      endOffset === startOffset ? startPos : lineCounter.linePos(endOffset);
    return {
      origin: "source",
      documentId,
      relativePath,
      path: normPtr,
      startLine: startPos.line,
      startColumn: startPos.col,
      endLine: endPos.line,
      endColumn: endPos.col,
      startOffset,
      endOffset
    };
  };
}

export interface ParsedDocumentData extends Omit<ParsedSourceDocument, "locatePointer"> {
  ranges: Map<string, readonly [number, number]>;
  lineStarts: number[];
}

export function parseDocumentData(documentId:string, relativePath:string, name:string, text:string): ParsedDocumentData {
  const mediaType = relativePath.toLowerCase().endsWith(".json") ? "application/json" : "application/yaml";
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, {lineCounter, uniqueKeys:false, strict:false, prettyErrors:false});
  const rangeMap = new Map<string, readonly [number, number]>();
  const diagnostics: Diagnostic[] = [];
  const rangeToLocation = locator(documentId,relativePath,lineCounter);
  for (const err of doc.errors) {
    const loc = rangeToLocation("/", err.pos);
    diagnostics.push({
      severity: "fatal",
      stage: "syntax",
      ruleId: "SYN_PARSE_ERROR",
      message: err.message.split("\n")[0] ?? "YAML/JSON syntax error",
      remediation: "Fix the syntax error at the highlighted line and column.",
      location: loc
    });
  }
  if (mediaType === "application/json" && !doc.errors.length) {
    try {
      JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid JSON";
      const offset = Number(message.match(/position (\d+)/)?.[1] ?? 0);
      diagnostics.push({
        severity: "fatal", stage: "syntax", ruleId: "SYN_PARSE_ERROR", message,
        remediation: "Use strict JSON syntax, or use a .yaml extension for a YAML document.",
        location: rangeToLocation("/", [offset, Math.min(offset + 1, text.length)])
      });
    }
  }

  let sawAlias = false;

  const walkAst = (node: unknown, pointer: string, inExtensionData: boolean): unknown => {
    if (!node || typeof node !== "object") return node ?? null;
    const yamlNode = node as YamlNode;
    if (yamlNode.range) {
      rangeMap.set(pointer || "/", [yamlNode.range[0], yamlNode.range[1]]);
    }

    if (isAlias(yamlNode)) {
      sawAlias = true;
      return null;
    }

    if (isMap(yamlNode)) {
      const outObj: Record<string, unknown> = Object.create(null);
      const seenKeys = new Map<string, readonly [number, number] | null>();
      for (const item of yamlNode.items) {
        if (!isPair(item)) continue;
        const keyScalar = item.key;
        const keyStr =
          isScalar(keyScalar) && keyScalar.value !== null && keyScalar.value !== undefined
            ? String(keyScalar.value)
            : String(keyScalar);
        const childPointer = `${pointer}/${escapePointerSegment(keyStr)}`;
        const keyNode = keyScalar as YamlNode | null;
        const keyRange: readonly [number, number] | null = keyNode?.range
          ? [keyNode.range[0], keyNode.range[1]]
          : yamlNode.range
            ? [yamlNode.range[0], yamlNode.range[1]]
            : null;

        if (seenKeys.has(keyStr)) {
          const prevRange = seenKeys.get(keyStr);
          const prevLine = prevRange ? lineCounter.linePos(prevRange[0]).line : 1;
          diagnostics.push({
            severity: "error",
            stage: "syntax",
            ruleId: "SYN_DUPLICATE_KEY",
            message: `Duplicate mapping key "${keyStr}" (previously defined on line ${prevLine})`,
            remediation: `Remove or rename the duplicate "${keyStr}" key so each mapping key appears once.`,
            location: rangeToLocation(childPointer, keyRange)
          });
        } else {
          seenKeys.set(keyStr, keyRange);
        }

        const nextInExtData =
          inExtensionData ||
          (keyStr === "data" && pointer.includes("/nonportable_extensions/"));
        if (item.value !== null && item.value !== undefined) {
          outObj[keyStr] = walkAst(item.value, childPointer, nextInExtData);
        } else {
          if (keyRange) rangeMap.set(childPointer, keyRange);
          outObj[keyStr] = null;
        }
      }
      return outObj;
    }

    if (isSeq(yamlNode)) {
      const outArr: unknown[] = new Array(yamlNode.items.length);
      for (let index = 0; index < yamlNode.items.length; index++) {
        const child = yamlNode.items[index];
        outArr[index] = walkAst(child, `${pointer}/${index}`, inExtensionData);
      }
      return outArr;
    }

    if (isScalar(yamlNode)) {
      if (inExtensionData) {
        const raw = yamlNode.range ? text.slice(yamlNode.range[0], yamlNode.range[1]) : "";
        const val = yamlNode.value;
        const isUnquotedIsoDate =
          yamlNode.type === "PLAIN" && ISO_DATE_ONLY_RE.test(raw.trim());
        const isNonFiniteNumber = typeof val === "number" && !Number.isFinite(val);
        if (val instanceof Date || isUnquotedIsoDate || isNonFiniteNumber) {
          diagnostics.push({
            severity: "error",
            stage: "syntax",
            ruleId: "SYN_NON_JSON_EXTENSION_VALUE",
            message: `Non-JSON scalar value "${raw}" inside nonportable_extensions.data`,
            remediation:
              "Quote dates/timestamps as JSON strings and avoid NaN/Infinity inside nonportable_extensions[].data.",
            location: rangeToLocation(pointer, yamlNode.range)
          });
        }
      }
      return yamlNode.value ?? null;
    }

    return null;
  };

  let jsValue: unknown = null;
  if (doc.contents) {
    const built = walkAst(doc.contents, "", false);
    if (!diagnostics.some((d) => d.severity === "fatal")) {
      if (sawAlias) {
        try {
          const value: unknown = doc.toJS({ maxAliasCount: 100 });
          // Recursive aliases have no representation in our JSON-safe IR.
          JSON.stringify(value);
          jsValue = value;
        } catch (error) {
          diagnostics.push({
            severity: "fatal",
            stage: "syntax",
            ruleId: "SYN_PARSE_ERROR",
            message: error instanceof Error ? error.message : String(error),
            remediation: "Ensure YAML aliases and scalars are valid.",
            location: rangeToLocation("/", [0, 0])
          });
        }
      } else {
        jsValue = built;
      }
    }
  }

  return {documentId,relativePath,name,text,mediaType,value:jsValue,diagnostics,ranges:rangeMap,lineStarts:lineCounter.lineStarts};
}

export function restoreParsedDocument(data: ParsedDocumentData): ParsedSourceDocument {
  const {ranges:rangeMap,lineStarts,...document} = data;
  const lineCounter = new LineCounter();
  lineCounter.lineStarts = lineStarts;
  const rangeToLocation = locator(document.documentId,document.relativePath,lineCounter);
  const resolvedLocationCache = new Map<string, SourceLocation>();
  const locatePointer = (jsonPointer: string): SourceLocation => {
    const normalized = !jsonPointer || jsonPointer === "" ? "/" : jsonPointer;
    const cached = resolvedLocationCache.get(normalized);
    if (cached) return cached;
    const exactRange = rangeMap.get(normalized);
    if (exactRange) {
      const loc = rangeToLocation(normalized, exactRange);
      resolvedLocationCache.set(normalized, loc);
      return loc;
    }
    const segments = normalized.split("/").filter(Boolean);
    while (segments.length > 0) {
      segments.pop();
      const candidate = segments.length === 0 ? "/" : `/${segments.join("/")}`;
      const foundRange = rangeMap.get(candidate);
      if (foundRange) {
        const loc = { ...rangeToLocation(candidate, foundRange), path: normalized };
        resolvedLocationCache.set(normalized, loc);
        return loc;
      }
    }
    return rangeToLocation(normalized, [0, 0]);
  };

  return {...document,locatePointer};
}

export function parseWorkspaceDocument(documentId:string, relativePath:string, name:string, text:string): ParsedSourceDocument {
  return restoreParsedDocument(parseDocumentData(documentId,relativePath,name,text));
}
