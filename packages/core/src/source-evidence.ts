import type { ParsedSourceDocument } from "./parser.js";
import type { CanonicalNode, Diagnostic, SourceLocation } from "./types.js";

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function valueAtPointer(root: unknown, path: string): unknown {
  if (!path || path === "/") return root;
  let value = root;
  for (const part of path.slice(1).split("/")) {
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(value)) value = value[Number(key)];
    else if (record(value) && Object.hasOwn(value, key)) value = value[key];
    else return undefined;
  }
  return value;
}

export function retainSourceEvidence(nodes: CanonicalNode[], docs: ParsedSourceDocument[], diagnostics: Diagnostic[]): void {
  const documents = new Map(docs.map(doc => [doc.documentId, doc]));
  const owners = new Map<string, CanonicalNode>();
  const key = (loc: SourceLocation, path: string) => `${loc.documentId}\0${path}`;
  for (const node of nodes) {
    if (node.provenance.origin !== "source") continue;
    const loc = node.provenance;
    owners.set(key(loc, loc.path), node);
    const raw = valueAtPointer(documents.get(loc.documentId)?.value, loc.path);
    if (!record(raw)) continue;
    if (record(raw["annotations"])) node.annotations = raw["annotations"];
    if (Array.isArray(raw["nonportable_extensions"])) {
      node.nonportableExtensions = raw["nonportable_extensions"].filter(record);
    }
    if (raw["extended_metadata"] !== undefined || raw["ai_context"] !== undefined) {
      node.attributes = { ...node.attributes,
        ...(raw["extended_metadata"] !== undefined ? {extendedMetadata: raw["extended_metadata"]} : {}),
        ...(raw["ai_context"] !== undefined ? {aiContext: raw["ai_context"]} : {})
      };
    }
  }
  for (const {location, ruleId} of diagnostics) {
    if (ruleId !== "SCH_UNKNOWN_EXTENSION_FIELD") continue;
    let path = location.path;
    while (path !== "/") {
      path = path.slice(0, path.lastIndexOf("/")) || "/";
      const owner = owners.get(key(location, path));
      if (!owner) continue;
      const name = location.path.slice(path === "/" ? 1 : path.length + 1).replaceAll("~1", "/").replaceAll("~0", "~");
      owner.extensions = {...owner.extensions, [name]: valueAtPointer(documents.get(location.documentId)?.value, location.path)};
      break;
    }
  }
}
