import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import {
  buildCanonicalGraph,
  DEFAULT_MAX_UNCOMPRESSED_BYTES,
  normalizeWorkspaceInputs,
  normalizeWorkspaceZip,
  type WorkspaceFileLike,
  type WorkspaceImportError
} from "@denotia/core";

const importError = async (
  operation: Promise<unknown>,
  code: WorkspaceImportError["code"]
): Promise<void> => {
  await expect(operation).rejects.toMatchObject({ name: "WorkspaceImportError", code });
};

describe("Phase 1 local workspace ingestion", () => {
  it("[REQ-IMP-002] validates unique_keys independently of primary_key", () => {
    const withoutPrimaryKey = buildCanonicalGraph([{
      relativePath: "model.yaml",
      name: "model.yaml",
      text: [
        'version: "0.3.0.dev0"',
        "name: M",
        "datasets:",
        "  - name: D",
        "    source: TABLE_D",
        "    unique_keys:",
        "      - [missing_col]",
        "    fields:",
        "      - name: id",
        "        expression:",
        "          sql: id"
      ].join("\n")
    }]);
    expect(withoutPrimaryKey.diagnostics.filter((d) =>
      d.ruleId === "SM_UNRESOLVED_KEY_COLUMN"
    )).toHaveLength(1);

    const withCompositePrimaryKey = buildCanonicalGraph([{
      relativePath: "model.yaml",
      name: "model.yaml",
      text: [
        'version: "0.3.0.dev0"',
        "name: M",
        "datasets:",
        "  - name: D",
        "    source: TABLE_D",
        "    primary_key: [id, id2]",
        "    unique_keys:",
        "      - [missing_col]",
        "    fields:",
        "      - name: id",
        "        expression:",
        "          sql: id",
        "      - name: id2",
        "        expression:",
        "          sql: id2"
      ].join("\n")
    }]);
    expect(withCompositePrimaryKey.diagnostics.filter((d) =>
      d.ruleId === "SM_UNRESOLVED_KEY_COLUMN"
    )).toHaveLength(1);
  });

  it("[REQ-IMP-001] normalizes file and folder paths while preserving strict UTF-8 content text", async () => {
    const file: WorkspaceFileLike = {
      name: "ontology.yaml",
      size: new TextEncoder().encode("name: café\n").byteLength,
      webkitRelativePath: "workspace\\semantic-model\\ontology.yaml",
      arrayBuffer: async () => new TextEncoder().encode("name: café\n").buffer
    };
    const result = await normalizeWorkspaceInputs([
      file,
      {
        relativePath: "workspace/./mapping.json",
        bytes: new TextEncoder().encode('{"ok": true}\n')
      },
      {
        relativePath: "workspace/notes.yml",
        name: "notes.yml",
        text: "title: imported text\n"
      }
    ]);

    expect(result).toEqual([
      {
        relativePath: "workspace/semantic-model/ontology.yaml",
        name: "ontology.yaml",
        text: "name: café\n"
      },
      {
        relativePath: "workspace/mapping.json",
        name: "mapping.json",
        text: '{"ok": true}\n'
      },
      {
        relativePath: "workspace/notes.yml",
        name: "notes.yml",
        text: "title: imported text\n"
      }
    ]);
  });

  it("[REQ-IMP-001] rejects traversal, absolute paths, duplicate paths, and unsupported extensions explicitly", async () => {
    await importError(
      normalizeWorkspaceInputs([{ relativePath: "../escape.yaml", bytes: new Uint8Array() }]),
      "INVALID_PATH"
    );
    await importError(
      normalizeWorkspaceInputs([{ relativePath: "C:\\outside\\file.json", bytes: new Uint8Array() }]),
      "INVALID_PATH"
    );
    await importError(
      normalizeWorkspaceInputs([
        { relativePath: "same.yaml", bytes: new Uint8Array() },
        { relativePath: "same.yaml", bytes: new Uint8Array() }
      ]),
      "DUPLICATE_PATH"
    );
    await importError(
      normalizeWorkspaceInputs([{ relativePath: "notes.txt", bytes: new Uint8Array() }]),
      "UNSUPPORTED_FILE_TYPE"
    );
    const skipped: string[] = [];
    const kept = await normalizeWorkspaceInputs(
      [
        { relativePath: "semantic-model/README.md", bytes: strToU8("# Hi") },
        { relativePath: "semantic-model/a.yaml", bytes: strToU8("name: A\n") }
      ],
      { onSkipped: (file) => skipped.push(`${file.relativePath}:${file.markdownText}`) }
    );
    expect(kept.map((file) => file.relativePath)).toEqual(["semantic-model/a.yaml"]);
    expect(skipped).toEqual(["semantic-model/README.md:# Hi"]);
  });

  it("[REQ-IMP-001] enforces file-count and aggregate uncompressed-byte limits without dropping entries", async () => {
    await importError(
      normalizeWorkspaceInputs(
        [
          { relativePath: "one.yaml", bytes: new Uint8Array([1]) },
          { relativePath: "two.json", bytes: new Uint8Array([2]) }
        ],
        { maxFiles: 1 }
      ),
      "TOO_MANY_FILES"
    );
    await importError(
      normalizeWorkspaceInputs(
        [
          { relativePath: "one.yaml", bytes: new Uint8Array([1, 2]) },
          { relativePath: "two.json", bytes: new Uint8Array([3]) }
        ],
        { maxUncompressedBytes: 2 }
      ),
      "SIZE_LIMIT_EXCEEDED"
    );
    expect(DEFAULT_MAX_UNCOMPRESSED_BYTES).toBe(100 * 1024 * 1024);
  });

  it("[REQ-IMP-001] rejects invalid UTF-8 and safely extracts a bounded ZIP workspace", async () => {
    await importError(
      normalizeWorkspaceInputs([{ relativePath: "broken.yaml", bytes: new Uint8Array([0xff]) }]),
      "INVALID_UTF8"
    );

    const archive = zipSync({
      "nested/ontology.yaml": strToU8("name: Flights\n"),
      "mapping.json": strToU8('{"ontology_ref":{"name":"Flights"}}\n')
    });
    const archiveFiles = await normalizeWorkspaceZip({
      relativePath: "workspace.zip",
      bytes: archive
    });
    expect(archiveFiles.map((file) => file.relativePath)).toEqual([
      "nested/ontology.yaml",
      "mapping.json"
    ]);
    expect(archiveFiles[0]?.text).toBe("name: Flights\n");
    const caseCollidingArchive = zipSync({
      "A.yaml": strToU8("name: Upper\n"),
      "a.yaml": strToU8("name: Lower\n")
    });
    await importError(
      normalizeWorkspaceZip(
        { relativePath: "case-collision.zip", bytes: caseCollidingArchive },
        { caseInsensitivePaths: true }
      ),
      "DUPLICATE_PATH"
    );
    expect(
      await normalizeWorkspaceZip(
        { relativePath: "case-sensitive.zip", bytes: caseCollidingArchive },
        { caseInsensitivePaths: false }
      )
    ).toHaveLength(2);
    const explicitDirectory = zipSync({ "bundle": { "nested.json": strToU8("{}") } });
    expect(await normalizeWorkspaceZip({relativePath:"dir.zip",bytes:explicitDirectory})).toMatchObject([{relativePath:"bundle/nested.json"}]);
    await importError(normalizeWorkspaceInputs([
      {relativePath:"two.zip", bytes:archive}, {relativePath:"third.yaml",text:"",name:"third.yaml"}
    ], {maxFiles:2}), "TOO_MANY_FILES");

    const mixedFiles = await normalizeWorkspaceInputs([
      { relativePath: "loose.yaml", bytes: strToU8("name: Loose\n") },
      { relativePath: "workspace.zip", bytes: archive }
    ]);
    expect(mixedFiles.map((file) => file.relativePath)).toEqual([
      "loose.yaml",
      "nested/ontology.yaml",
      "mapping.json"
    ]);

    await importError(
      normalizeWorkspaceZip(
        {
          relativePath: "large.zip",
          bytes: zipSync({ "large.yaml": strToU8("x".repeat(1024)) })
        },
        { maxUncompressedBytes: 100 }
      ),
      "SIZE_LIMIT_EXCEEDED"
    );
    await importError(
      normalizeWorkspaceZip(
        {
          relativePath: "too-many.zip",
          bytes: archive
        },
        { maxFiles: 1 }
      ),
      "TOO_MANY_FILES"
    );
    await importError(
      normalizeWorkspaceZip(
        {
          relativePath: "unsafe.zip",
          bytes: zipSync({ "../outside.yaml": strToU8("name: unsafe\n") })
        }
      ),
      "INVALID_PATH"
    );
    await importError(
      normalizeWorkspaceZip({ relativePath: "malformed.zip", bytes: new Uint8Array([0, 1, 2]) }),
      "INVALID_ARCHIVE"
    );
    await importError(
      normalizeWorkspaceInputs([
        { relativePath: "nested/ontology.yaml", bytes: strToU8("name: Duplicate\n") },
        { relativePath: "workspace.zip", bytes: archive }
      ]),
      "DUPLICATE_PATH"
    );
  });
});
