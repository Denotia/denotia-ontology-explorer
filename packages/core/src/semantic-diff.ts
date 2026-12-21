import { compareText, displayName, evidence, graphIndex, isRecord, type ComparisonEvidence } from "./comparison-evidence.js";
import type { CanonicalEdge, CanonicalGraph, CanonicalNode, NodeKind } from "./types.js";

export type SemanticImpactClass = "breaking" | "additive" | "editorial";
export type SemanticDiffOperation = "added" | "removed" | "type_changed" | "multiplicity_narrowed" |
  "multiplicity_widened" | "identify_by_changed" | "definition_updated" | "mapping_changed";
export interface SemanticDiffChange {
  changeId: string; impactClass: SemanticImpactClass; operation: SemanticDiffOperation;
  targetId: string; kind: string; summary: string;
}
export interface SemanticDiffReport {
  baseWorkspaceId: string; headWorkspaceId: string; hasBreakingChanges: boolean;
  changes: SemanticDiffChange[]; impactedContracts: [];
}

type Index = ReturnType<typeof graphIndex>;
type Facet = "declaration" | "identifiers" | "mapping" | "documentation";
type Facts = Record<Facet, Record<string, unknown>>;
type Multiplicity = NonNullable<CanonicalNode["multiplicity"]> | null;
interface Subject {
  kind: NodeKind; name: string; evidence: ComparisonEvidence[]; records: Facts[]; multiplicities: Multiplicity[];
}

// Compare JSON structurally, never the source serialization, document hash, or offsets.
// Arrays retain their order unless the particular declaration is known to be a set.
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort(compareText).map(key => [key, normalized(value[key])]));
}
const json = (value: unknown) => JSON.stringify(normalized(value));
const unordered = (values: unknown[]): unknown[] => values.map(v => [json(v), v] as const)
  .sort(([a],[b]) => compareText(a,b)).map(([,v]) => v);
const nameOf = (n: CanonicalNode): string => n.qualifiedName ?? n.localName ?? n.id;

/** Match by names in their declaring scope, not import order. In particular mapping and
 * glossary ids contain sequence indices, and same-named fields can occur in two models. */
function identities(index: Index) {
  const keys = new Map<string,string>();
  const ref = (id: unknown) => typeof id === "string" ? index.nodes.get(id) : undefined;
  const owner = (node: CanonicalNode, type: CanonicalEdge["type"]) =>
    ref(index.into.get(node.id)?.find(e => e.type === type)?.source);
  function key(node: CanonicalNode): string {
    const cached = keys.get(node.id);
    if (cached) return cached;
    const a = node.attributes ?? {};
    let parts: unknown[] = [nameOf(node)];
    switch (node.kind) {
      case "concept":
        parts = [a["ontologyName"] ?? null, nameOf(node)]; break;
      case "ontology_relationship": {
        const c = ref(node.roles?.find(r => r.position === 0)?.conceptId ?? a["ownerConceptId"]);
        parts = [c?.attributes?.["ontologyName"] ?? null, nameOf(node)]; break;
      }
      case "field": case "metric": {
        const p = ref(a["ownerId"]) ?? owner(node, node.kind === "field" ? "DATASET_HAS_FIELD" : "DATASET_HAS_METRIC");
        parts = [p ? nameOf(p) : null, nameOf(node)]; break;
      }
      case "source_field_status": case "source_vocabulary_status": {
        const p = owner(node, "BINDS_CONTRACT");
        parts = [p ? nameOf(p) : null, nameOf(node)]; break;
      }
      case "glossary_term": {
        const p = ref(index.out.get(node.id)?.find(e => e.type === "DESIGNATES_TERM")?.target);
        parts = [p && (p.kind === "concept" || p.kind === "ontology_relationship") ? key(p) : nameOf(node)];
        break;
      }
      case "concept_mapping": {
        const p = ref(a["mappingId"]);
        parts = p ? [nameOf(p), a["targetConceptName"] ?? node.localName] : [nameOf(node)];
        break;
      }
      case "link_mapping_node": {
        const p = ref(a["conceptMappingId"]);
        // A link tree is part of its enclosing concept mapping declaration, not a row-indexed
        // resource. Keep its source evidence on that subject instead of diffing it twice.
        if (p?.kind === "concept_mapping") {
          const result = key(p);
          keys.set(node.id,result);
          return result;
        }
        parts = [node.localName ?? nameOf(node), a["treeDepth"] ?? a["depth"]];
        break;
      }
    }
    const result = `${node.kind}:${JSON.stringify(parts)}`;
    keys.set(node.id,result);
    return result;
  }
  for (const n of index.nodes.values()) key(n);
  return keys;
}

// The imported attributes include both declarations and cache/inspector fields (such as
// mappingPath, requiresDetails and parseStatus). Never treat that whole bag as a type.
const structural = [
  "datatype","arity","requires","derivedBy","scope","fromColumns","toColumns","namespace",
  "dependsOn","exhaustive","ruleKind","severity","onViolation","portability","status",
  "unitAndScaleRules","conditionsAndGuards","alignment","identifier","parentResolution","valuesCount",
  "countryCode","useCase","reason","blocking"
];
const mappings = [
  "source","expression","isDraftUnbacked","semanticModelName","objectMappings","linkMappings",
  "disposition","targetConcept","targetRelationship","vocabulary"
];
const editorial = [
  "aiContext","extendedMetadata","displayName","fieldLabel","glossaryDefinition","publisher",
  "focus","include","positions"
];
const mappingArrays = new Set(["objectMappings","linkMappings","object_mappings","link_mappings","referent_mappings","children"]);
function mappingDeclaration(value: unknown, key: string): unknown {
  if (Array.isArray(value)) {
    const children = value.map(v => mappingDeclaration(v, ""));
    return mappingArrays.has(key) ? unordered(children) : children;
  }
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,mappingDeclaration(v,k)]));
}

function nodeFacts(n: CanonicalNode, keys: ReadonlyMap<string,string>): Facts {
  const a = n.attributes ?? {};
  const docs: Record<string,unknown> = {label: n.label};
  const declaration: Record<string,unknown> = {layer: n.layer};
  const mapping: Record<string,unknown> = {};
  const identifiers: Record<string,unknown> = {};
  if (n.definition) {
    // A business rule's statement is its constraint, not a label or help text.
    (n.kind === "business_rule" ? declaration : docs)["definition"] = n.definition;
  }
  if (n.synonyms?.length) docs["synonyms"] = unordered(n.synonyms);
  if (n.verbalizes?.length) docs["verbalizes"] = unordered(n.verbalizes);
  if (n.annotations && Object.keys(n.annotations).length) docs["annotations"] = n.annotations;
  // Vendor state is carried without interpreting its effect on portable Ossie semantics.
  if (n.nonportableExtensions?.length) docs["nonportableExtensions"] = n.nonportableExtensions;
  if (n.extensions && Object.keys(n.extensions).length) docs["extensions"] = n.extensions;
  if (n.conceptType) declaration["conceptType"] = n.conceptType;
  if (n.iri) declaration["iri"] = n.iri.expanded ?? n.iri.raw;
  if (n.domainId) declaration["domain"] = keys.get(n.domainId) ?? n.domainId;
  if (n.roles) {
    const roles = [...n.roles].sort((a,b) => a.position - b.position);
    declaration["roles"] = roles.map(r => [r.position, keys.get(r.conceptId) ?? r.conceptId, r.roleName]);
    docs["roleAnnotations"] = roles.flatMap(r =>
      r.annotations && Object.keys(r.annotations).length ? [[r.position,r.annotations]] : []);
  }
  for (const k of structural) if (a[k] != null) {
    const v = a[k];
    if (k === "status" && n.kind === "glossary_term") docs[k] = v;
    else if (k === "status" && n.kind === "source_vocabulary_status") mapping[k] = v;
    else declaration[k] = Array.isArray(v) && ["requires","derivedBy","dependsOn"].includes(k) ? unordered(v) : v;
  }
  for (const k of ["identifyBy","primaryKey","uniqueKeys"]) if (Array.isArray(a[k])) {
    identifiers[k] = unordered(a[k]);
  }
  for (const k of ["fromDatasetId","toDatasetId"] as const) {
    const v = a[k];
    if (typeof v === "string") declaration[k] = keys.get(v) ?? v;
  }
  if (isRecord(a["dimension"])) declaration["isTime"] = a["dimension"]["effectiveIsTime"];
  for (const k of mappings) if (a[k] != null) mapping[k] = mappingDeclaration(a[k], k);
  // Same spelling of ontologyName identifies the concept's namespace, but in a mapping
  // declaration it identifies what is being mapped and can change independently of its name.
  if (n.kind === "ontology_mapping") mapping["ontology"] = a["ontologyName"];
  for (const k of editorial) if (a[k] != null) docs[k] = a[k];
  if (n.kind === "profile" && Array.isArray(a["annotations"])) {
    docs["profileAnnotations"] = unordered(a["annotations"].filter(isRecord).map(ann => ({
      concept: ann["concept"], relationship: ann["relationship"], localDefinition: ann["localDefinition"],
      labels: ann["labels"], localTerms: ann["localTerms"]
    })));
  }
  return {declaration, identifiers, mapping, documentation: docs};
}

function edgeFacet(e: CanonicalEdge, source: CanonicalNode): Facet | null {
  switch (e.type) {
    case "IDENTIFIED_BY": return "identifiers";
    case "MAPS_CONCEPT_TO_DATASET": case "MAPS_RELATIONSHIP_ROLE": case "RESOLVES_REFERENT":
    case "BACKED_BY_PHYSICAL": case "REFERENCES_FIELD": case "EVALUATES_METRIC":
    case "CORRESPONDS_SOURCE_FIELD": case "CORRESPONDS_VOCABULARY": return "mapping";
    case "EXTENDS": case "DERIVES_FROM": case "REQUIRES_REF": case "DOMAIN_DEPENDS_ON":
    case "GOVERNS_VOCABULARY": case "APPLIES_RULE": case "ALIGNS_STANDARD":
    case "RECOGNIZES_INSTANCES": case "RECORDS_GAP":
    case "DESCRIBES_DERIVATION_INPUT": case "DESCRIBES_DERIVATION_OUTPUT": return "declaration";
    case "ANNOTATES_PROFILE": case "INCLUDES_IN_VIEWPOINT": case "DESIGNATES_TERM": return "documentation";
    // Roles usually also occur as an ordered tuple; keep graph-only role declarations too.
    case "HAS_ROLE": return source.roles?.length ? null : "declaration";
    // Membership is captured by the contained declaration's subject. Adding a field or
    // vocabulary value must not produce an extra "breaking" change to its parent.
    default: return null;
  }
}

function snapshot(graph: CanonicalGraph) {
  const index = graphIndex(graph);
  const keys = identities(index);
  const subjects = new Map<string, Subject>();
  const factsByNode = new Map<string,Facts>();
  for (const n of graph.nodes) {
    const key = keys.get(n.id)!;
    if (n.kind === "link_mapping_node" && key.startsWith("concept_mapping:")) continue;
    const subject = subjects.get(key) ?? {
      name: displayName(n), kind: n.kind, evidence: [], records: [], multiplicities: []
    } satisfies Subject;
    const facts = nodeFacts(n,keys);
    subject.records.push(facts);
    // A set of glossary terms for the same target shares a subject; use the qualified
    // target name, never whichever term happened to come first, as the summary label.
    subject.evidence.push(evidence(n));
    subject.multiplicities.push(n.multiplicity ?? (n.kind === "dataset_relationship" ? "ManyToOne" : null));
    subjects.set(key,subject);
    factsByNode.set(n.id,facts);
  }
  const values = new Map<Record<string,unknown>, Map<string, Set<string>>>();
  for (const n of graph.nodes) {
    const key = keys.get(n.id)!;
    const subject = subjects.get(key)!;
    const parentId = n.attributes?.["conceptMappingId"];
    const facts = factsByNode.get(n.id) ?? (typeof parentId === "string" ? factsByNode.get(parentId) : undefined);
    if (!facts) continue;
    if (!factsByNode.has(n.id)) subject.evidence.push(evidence(n));
    for (const edge of index.out.get(n.id) ?? []) {
      const target = keys.get(edge.target);
      if (!target) continue;
      const facet = edgeFacet(edge,n);
      if (!facet) continue;
      subject.evidence.push(evidence(edge));
      const group = facts[facet];
      let byType = values.get(group);
      if (!byType) { byType = new Map(); values.set(group,byType); }
      let links = byType.get(edge.type);
      if (!links) { links = new Set(); byType.set(edge.type,links); }
      // Ignore origin offsets, index-based ids, diagnostic/cache metadata and display
      // labels, but preserve semantic attributes that belong to the edge itself.
      const meta = edge.metadata ?? {};
      links.add(json([target, meta["position"], meta["roleName"], meta["rolePosition"],
        meta["expression"], edge.type === "DESCRIBES_DERIVATION_INPUT" ? edge.label : null]));
    }
  }
  for (const [group, byType] of values) {
    for (const [type,links] of byType) group[type] = [...links].sort(compareText);
  }
  return subjects;
}

/** Kept out of the closed report schema. Look up both sides; a removal has only base evidence. */
export function createDiffEvidenceLookup(graph: CanonicalGraph): ReadonlyMap<string,ComparisonEvidence[]> {
  return new Map([...snapshot(graph)].map(([key,s]) => [key,s.evidence]));
}

// Each bit denotes one direction's uniqueness constraint. ManyToOne and OneToMany
// are incomparable; a direction flip is breaking, but is not strictly a narrowing.
const mask = (m: Multiplicity) => m === "OneToOne" ? 3 : m === "OneToMany" ? 2 : m === "ManyToOne" ? 1 : 0;
const priority: Record<SemanticImpactClass, number> = { breaking: 0, additive: 1, editorial: 2 };
const facets = ["identifiers","mapping","declaration","documentation"] as const;
const operations: Record<Facet, SemanticDiffOperation> = {
  identifiers: "identify_by_changed", mapping: "mapping_changed", declaration: "type_changed", documentation: "definition_updated"
};
function changedFields(old: Subject, next: Subject, facet: Facet): string[] {
  const fields = new Set([...old.records,...next.records].flatMap(f => Object.keys(f[facet])));
  const contents = (s: Subject, field: string) => json([...new Set(s.records.map(f => json(f[facet][field] ?? null)))].sort(compareText));
  return [...fields].filter(key => contents(old,key) !== contents(next,key)).sort(compareText);
}

// Multiple canonically indexed entries can document one semantic subject (e.g. glossary
// synonyms for one concept). Adding documentation does not add a second copy of its grain.
const facetSignature = (s: Subject, facet: Facet) =>
  json([...new Set(s.records.map(r => json(r[facet])))].sort(compareText));

export function diffWorkspaces(base: CanonicalGraph, head: CanonicalGraph): SemanticDiffReport {
  const left = snapshot(base), right = snapshot(head);
  const changes: SemanticDiffChange[] = [];
  for (const targetId of new Set([...left.keys(), ...right.keys()])) {
    const old = left.get(targetId), next = right.get(targetId), subject = (next ?? old)!;
    const add = (impactClass: SemanticImpactClass, operation: SemanticDiffOperation, summary: string, facet = "") =>
      changes.push({changeId: json([targetId,operation,facet]), impactClass, operation,
        targetId, kind: subject.kind, summary: `${subject.name}: ${summary}`});
    if (!old || !next) {
      const docsOnly = ["curated_viewpoint","glossary_term","profile"].includes(subject.kind);
      add(docsOnly ? "editorial" : old ? "breaking" : "additive", old ? "removed" : "added",
        `${subject.kind} ${old ? "removed" : "added"}`);
      continue;
    }
    if (json(unordered(old.multiplicities)) !== json(unordered(next.multiplicities)) &&
        (subject.kind === "dataset_relationship" || subject.kind === "ontology_relationship")) {
      const a = old.multiplicities[0]!, b = next.multiplicities[0]!;
      const x = mask(a), y = mask(b), summary = `multiplicity ${a ?? "unconstrained"} → ${b ?? "unconstrained"}`;
      if (x !== y && (x & y) === y) add("additive","multiplicity_widened",summary);
      else if (x !== y && (x & y) === x) add("breaking","multiplicity_narrowed",summary);
      else add("breaking","type_changed",summary,"multiplicity");
    }
    for (const facet of facets) {
      if (facetSignature(old,facet) === facetSignature(next,facet)) continue;
      const fields = changedFields(old,next,facet);
      add(facet === "documentation" ? "editorial" : "breaking", operations[facet],
        `${facet} changed${fields.length ? ` (${fields.join(", ")})` : ""}`, facet);
    }
  }
  changes.sort((a,b) => priority[a.impactClass] - priority[b.impactClass] ||
    compareText(a.targetId,b.targetId) || compareText(a.changeId,b.changeId));
  return {baseWorkspaceId: base.workspaceId, headWorkspaceId: head.workspaceId,
    hasBreakingChanges: changes.some(c => c.impactClass === "breaking"), changes, impactedContracts: []};
}
