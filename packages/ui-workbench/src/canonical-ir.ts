import type { CanonicalNode, GraphLookup } from "@denotia/core";

export function serializeCanonicalNodeIR(lookup: GraphLookup, node: CanonicalNode): string {
  const adjacent = lookup.adjacent.get(node.id) ?? [];
  return JSON.stringify({
    node,
    incomingEdges: adjacent.filter(edge => edge.target === node.id),
    outgoingEdges: adjacent.filter(edge => edge.source === node.id)
  }, null, 2);
}
