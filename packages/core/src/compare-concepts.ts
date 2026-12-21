import { compareText, displayName, evidence, graphIndex, isRecord, type ComparisonEvidence } from "./comparison-evidence.js";
import type { CanonicalEdge, CanonicalGraph, CanonicalNode } from "./types.js";

const aspects = {
  definitions: "Definitions", supertypes: "Supertypes", identifiers: "Identifiers",
  relationships: "Relationships", constraints: "Constraints", profiles: "Profiles", mappings: "Mappings"
} as const;
export type ComparisonAspect = keyof typeof aspects;
export interface ComparisonEntry { text: string; evidence: ComparisonEvidence[] }
export interface ComparisonCell { conceptId: string; entries: ComparisonEntry[] }
export interface ComparisonRow { aspect: ComparisonAspect; title: string; cells: ComparisonCell[] }
export interface ConceptComparison { concepts: CanonicalNode[]; rows: ComparisonRow[] }
type Proof = CanonicalNode | CanonicalEdge;
type Index = ReturnType<typeof graphIndex>;
type Add = (aspect: ComparisonAspect, text: string, ...proof: Proof[]) => void;
const strings = (x: unknown) => Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : [];

function supertypes(index: Index, concept: CanonicalNode, add: Add) {
  const seen = new Set([concept.id]);
  const queue = [{ id: concept.id, path: [] as CanonicalEdge[] }];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    for (const edge of index.out.get(current.id) ?? []) {
      if (edge.type !== "EXTENDS" || seen.has(edge.target)) continue;
      const parent = index.nodes.get(edge.target);
      if (!parent) continue;
      seen.add(edge.target);
      const path = [...current.path, edge];
      add("supertypes", `${displayName(parent)}${edge.origin === "implicit_builtin" ? " (implicit built-in)" : ""}` +
        (current.path.length ? ` via ${displayName(index.nodes.get(current.id)!)}` : ""), ...path, parent);
      queue.push({id: edge.target, path});
    }
  }
}

function profileEntries(index: Index, profile: CanonicalNode, edge: CanonicalEdge, target: CanonicalNode, add: Add) {
  const annotations = profile.attributes?.["annotations"];
  const matching = Array.isArray(annotations) ? annotations.filter(isRecord)
    .filter(a => a["targetNodeId"] === target.id) : [];
  const prefix = `${displayName(profile)} · ${displayName(target)}`;
  // Normalized annotations preserve source order. Never cite a sibling annotation as
  // evidence for localized text, even when both annotate the same concept.
  const edges = (index.out.get(profile.id) ?? []).filter(e => e.target === target.id && e.type === "ANNOTATES_PROFILE")
    .sort((a,b) => (a.provenance.origin === "source" ? a.provenance.startOffset ?? 0 : 0) -
      (b.provenance.origin === "source" ? b.provenance.startOffset ?? 0 : 0));
  const a = matching.length === edges.length ? matching[edges.indexOf(edge)] : undefined;
  if (!a) add("profiles", prefix, edge, profile);
  else {
    if (typeof a["localDefinition"] === "string") add("profiles", `${prefix}: ${a["localDefinition"]}`, edge, profile);
    for (const field of ["labels", "localTerms"] as const) {
      const localized = a[field];
      if (isRecord(localized)) for (const [language, value] of Object.entries(localized)) {
        const words = typeof value === "string" ? [value] : strings(value);
        if (words.length) add("profiles", `${prefix} · ${field} [${language}]: ${words.join(", ")}`, edge, profile);
      }
    }
  }
}

function mappingEntries(index: Index, mapping: CanonicalNode, edge: CanonicalEdge, target: CanonicalNode, add: Add) {
  const prefix = `${displayName(mapping)} · ${displayName(target)}`;
  add("mappings", prefix, edge, mapping);
  // Follow only this mapping's references and field ownership. A shared physical table is not
  // evidence for mapping another field on that table, or for the name of a source application.
  for (const ref of index.out.get(mapping.id) ?? []) {
    if (ref.type !== "REFERENCES_FIELD") continue;
    // A concept mapping may resolve many referents. Sharing the mapping node does not
    // establish that an expression belongs to this particular identifying relationship.
    if (edge.type === "RESOLVES_REFERENT" && !(edge.provenance.origin === "source" &&
        ref.provenance.origin === "source" && ref.provenance.documentId === edge.provenance.documentId &&
        (ref.provenance.path === edge.provenance.path || ref.provenance.path === `${edge.provenance.path}/expression`))) continue;
    const field = index.nodes.get(ref.target);
    if (!field) continue;
    const path = [edge, mapping, ref, field];
    add("mappings", `${prefix} → ${displayName(field)}`, ...path);
    for (const owns of index.into.get(field.id) ?? []) {
      if (owns.type !== "DATASET_HAS_FIELD") continue;
      const dataset = index.nodes.get(owns.source);
      if (!dataset) continue;
      for (const backed of index.out.get(dataset.id) ?? []) {
        const physical = index.nodes.get(backed.target);
        if (backed.type === "BACKED_BY_PHYSICAL" && physical) {
          add("mappings", `${prefix} → ${displayName(field)} → ${displayName(dataset)} → ${displayName(physical)}`,
            ...path, owns, dataset, backed, physical);
        }
      }
    }
  }
}

function entriesFor(concept: CanonicalNode, index: Index): Map<ComparisonAspect, ComparisonEntry[]> {
  const entries = new Map<ComparisonAspect, Map<string, ComparisonEntry>>();
  const add: Add = (aspect, text, ...proof) => {
    let cells = entries.get(aspect);
    if (!cells) { cells = new Map(); entries.set(aspect, cells); }
    const entry = cells.get(text) ?? { text, evidence: [] };
    for (const p of proof) {
      const e = evidence(p);
      if (!entry.evidence.some(old => old.id === e.id && old.provenance === e.provenance)) entry.evidence.push(e);
    }
    cells.set(text, entry);
  };
  add("definitions", concept.definition?.trim() ? `Base: ${concept.definition}` : "No definition declared", concept);
  supertypes(index, concept, add);
  const identified = new Set<string>();
  const targets = [concept];
  for (const e of index.out.get(concept.id) ?? []) {
    const node = index.nodes.get(e.target);
    if (!node) continue;
    if (e.type === "IDENTIFIED_BY") {
      add("identifiers", displayName(node), e, node);
      if (node.localName) identified.add(node.localName);
      identified.add(displayName(node));
    }
    if (e.type === "DECLARES_RELATIONSHIP") {
      targets.push(node);
      const roles = [...(node.roles ?? [])].sort((a,b) => a.position - b.position).map(role => {
        const player = index.nodes.get(role.conceptId);
        return `${role.position}: ${player ? displayName(player) : role.conceptId}${role.roleName ? ` (${role.roleName})` : ""}`;
      });
      add("relationships", `${displayName(node)} [${roles.join("; ")}] · ${node.multiplicity ?? "unconstrained"}`, e, node,
        ...(index.out.get(node.id) ?? []).filter(role => role.type === "HAS_ROLE"));
    }
  }
  for (const key of strings(concept.attributes?.["identifyBy"])) {
    if (!identified.has(key)) add("identifiers", key, concept);
  }
  for (const target of targets) {
    for (const req of strings(target.attributes?.["requires"])) add("constraints", `${displayName(target)} requires: ${req}`, target);
    for (const e of index.into.get(target.id) ?? []) {
      const src = index.nodes.get(e.source);
      if (!src) continue;
      switch (e.type) {
        case "DESIGNATES_TERM":
          if (target === concept) add("definitions", `Glossary · ${src.label}: ${src.definition || "No definition declared"}`, e, src);
          break;
        case "ANNOTATES_PROFILE": profileEntries(index, src, e, target, add); break;
        case "APPLIES_RULE":
          add("constraints", `${displayName(target)} · ${displayName(src)}: ${src.definition || "No definition declared"}`, e, src);
          break;
        case "GOVERNS_VOCABULARY": add("constraints", `${displayName(target)} · vocabulary: ${displayName(src)}`, e, src); break;
        case "MAPS_CONCEPT_TO_DATASET": case "MAPS_RELATIONSHIP_ROLE": case "RESOLVES_REFERENT":
          mappingEntries(index, src, e, target, add); break;
      }
    }
  }
  // Base definition first. Other cells sort independently of the import/edge iteration order.
  return new Map([...entries].map(([key, cell]) => [key, [...cell.values()].sort((a,b) =>
    key === "definitions" && a.text.startsWith("Glossary") !== b.text.startsWith("Glossary")
      ? Number(a.text.startsWith("Glossary")) - Number(b.text.startsWith("Glossary"))
      : compareText(a.text,b.text))]));
}

/** Invalid and duplicate pins do not consume a slot. No profile text overwrites the base definition. */
export function compareConcepts(graph: CanonicalGraph, ids: readonly string[]): ConceptComparison {
  const index = graphIndex(graph);
  const concepts: CanonicalNode[] = [];
  for (const id of new Set(ids)) {
    const node = index.nodes.get(id);
    if (node?.kind === "concept") concepts.push(node);
    if (concepts.length === 4) break;
  }
  const comparison = concepts.map(n => entriesFor(n, index));
  const rows = (Object.keys(aspects) as ComparisonAspect[]).map(aspect => ({
    aspect, title: aspects[aspect], cells: concepts.map((c,i) => ({
      conceptId: c.id, entries: comparison[i]!.get(aspect) ?? []
    }))
  }));
  return {concepts, rows};
}
