import type { CanonicalNode, CanonicalEdge, CanonicalGraph, Provenance } from "./types.js";

export interface ComparisonEvidence { id: string; itemType: "node" | "edge"; provenance: Provenance }
export function evidence(item: CanonicalNode | CanonicalEdge): ComparisonEvidence {
  return { id: item.id, itemType: "kind" in item ? "node" : "edge", provenance: item.provenance };
}
export const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
export const isRecord = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);
export const displayName = (node: CanonicalNode): string => node.qualifiedName ?? node.localName ?? node.label;

export function graphIndex(graph: CanonicalGraph) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const out = new Map<string, CanonicalEdge[]>(), into = new Map<string, CanonicalEdge[]>();
  function append(index: Map<string, CanonicalEdge[]>, id: string, edge: CanonicalEdge) {
    const bucket = index.get(id);
    if (bucket) bucket.push(edge);
    else index.set(id, [edge]);
  }
  for (const edge of graph.edges) {
    append(out, edge.source, edge);
    append(into, edge.target, edge);
  }
  return { nodes, out, into };
}
