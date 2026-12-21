import { createProjectionResult } from "./projections.js";
import type { CanonicalGraph, CanonicalNode, NodeKind, ProjectionResult } from "./types.js";

const laneTitles = {
  source: "Source Contract", ontology: "Ontology", governance: "Governance & Rules",
  logical: "Logical Ossie SQL", physical: "Physical & Downstream Consumers"
} as const;
export type SwimlaneId = keyof typeof laneTitles;
export interface Swimlane { id: SwimlaneId; title: string; memberIds: string[] }
export interface SwimlaneProjection { projection: ProjectionResult; lanes: Swimlane[] }
export interface SwimlaneOptions { anchorNodeId?: string | null }

// Strata are a display grouping, not new canonical layers or claims about a business system.
const laneForKind: Record<NodeKind, SwimlaneId> = {
  source_field_status: "source", source_vocabulary_status: "source", use_case_contract: "source",
  ontology: "ontology", domain: "ontology", concept: "ontology", ontology_relationship: "ontology",
  glossary_term: "governance", vocabulary: "governance", vocabulary_value: "governance",
  profile: "governance", descriptive_derivation: "governance", business_rule: "governance",
  external_standard: "governance", reference_data_list: "governance", semantic_gap: "governance",
  curated_viewpoint: "governance", ontology_mapping: "logical", concept_mapping: "logical",
  link_mapping_node: "logical", semantic_model: "logical", dataset: "logical", field: "logical",
  dataset_relationship: "logical", metric: "logical", physical_relation: "physical", external_system: "physical"
};
const byId = (a: {id:string}, b: {id:string}) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function projectSwimlanes(graph: CanonicalGraph, options: SwimlaneOptions = {}): SwimlaneProjection {
  const ids = Object.keys(laneTitles) as SwimlaneId[];
  const buckets = new Map(ids.map(id => [id, [] as CanonicalNode[]]));
  const anchor = graph.nodes.find(n => n.id === options.anchorNodeId);
  for (const n of graph.nodes) buckets.get(laneForKind[n.kind])!.push(n);
  for (const bucket of buckets.values()) bucket.sort(byId);
  // Interleave strata before applying the shared cap: a large ontology must not hide all downstream evidence.
  const candidates = new Map<string, CanonicalNode>();
  if (anchor) candidates.set(anchor.id, anchor);
  const depth = Math.max(...Array.from(buckets.values(), b => b.length));
  for (let i = 0; i < depth; i++) for (const bucket of buckets.values()) {
    const n = bucket[i];
    if (n) candidates.set(n.id, n);
  }
  const declared = graph.edges.filter(e => e.origin === "declared").sort(byId);
  const projection = createProjectionResult("three_layer_mapping", anchor?.id ?? null,
    [...candidates.values()], [...new Map(declared.map(e => [e.id, e])).values()]);
  const lanes = ids.map(id => ({
    id, title: laneTitles[id], memberIds: projection.nodes.filter(n => laneForKind[n.kind] === id).map(n => n.id)
  }));
  return { projection, lanes };
}

/** One incident hop, never the transitive component. Every highlighted edge has its own table row. */
export function selectSwimlaneThread(result: SwimlaneProjection, nodeId: string): {nodeIds:string[]; edgeIds:string[]} {
  if (!result.projection.nodes.some(n => n.id === nodeId)) return { nodeIds: [], edgeIds: [] };
  const edges = result.projection.edges.filter(e => e.source === nodeId || e.target === nodeId);
  return {
    nodeIds: [...new Set([nodeId, ...edges.flatMap(e => [e.source, e.target])])],
    edgeIds: edges.map(e => e.id)
  };
}
