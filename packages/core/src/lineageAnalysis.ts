import type { CanonicalEdge, CanonicalNode } from "./types.js";

export function getLineageFlowEndpoints(
  edge: CanonicalEdge,
  nodeById: ReadonlyMap<string, CanonicalNode>
): { source: string; target: string } | null {
  if (
    edge.type === "DERIVES_FROM" ||
    edge.type === "REFERENCES_FIELD" ||
    edge.type === "EVALUATES_METRIC"
  ) {
    if (edge.type === "REFERENCES_FIELD") {
      const source = nodeById.get(edge.source);
      if (source?.kind !== "field" && source?.kind !== "metric") return null;
    }
    return { source: edge.target, target: edge.source };
  }
  if (
    edge.type === "DESCRIBES_DERIVATION_INPUT" ||
    edge.type === "DESCRIBES_DERIVATION_OUTPUT"
  ) {
    return { source: edge.source, target: edge.target };
  }
  return null;
}

/**
 * Marks deterministic cycle membership on explicitly directed derivation dependencies.
 * The iterative DFS avoids recursion depth limits on large imported workspaces.
 */
export function annotateLineageCycles(
  nodes: CanonicalNode[],
  edges: CanonicalEdge[]
): void {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const adjacency = new Map<string, Array<{ target: string; edgeIndex: number }>>();
  const cycleNodeIds = new Set<string>();
  const cycleEdgeIndexes = new Set<number>();
  const recursiveEdgeIndexes = new Set<number>();

  edges.forEach((edge, edgeIndex) => {
    const flow = getLineageFlowEndpoints(edge, nodeById);
    if (!flow || !nodeById.has(flow.source) || !nodeById.has(flow.target)) return;
    if (flow.source === flow.target) {
      recursiveEdgeIndexes.add(edgeIndex);
      cycleEdgeIndexes.add(edgeIndex);
      cycleNodeIds.add(flow.source);
    }
    const outgoing = adjacency.get(flow.source) ?? [];
    outgoing.push({ target: flow.target, edgeIndex });
    adjacency.set(flow.source, outgoing);
  });

  for (const outgoing of adjacency.values()) {
    outgoing.sort((left, right) => {
      if (left.target !== right.target) return left.target < right.target ? -1 : 1;
      return left.edgeIndex - right.edgeIndex;
    });
  }

  const color = new Map<string, 0 | 1 | 2>();
  const stack: Array<{ id: string; nextIndex: number; parentEdgeIndex: number | null }> = [];
  const stackPosition = new Map<string, number>();
  const nodeIds = [...adjacency.keys()].sort();
  for (const startId of nodeIds) {
    if (color.get(startId) === 2) continue;
    color.set(startId, 1);
    stackPosition.set(startId, 0);
    stack.push({ id: startId, nextIndex: 0, parentEdgeIndex: null });
    while (stack.length > 0) {
      const current = stack[stack.length - 1]!;
      const outgoing = adjacency.get(current.id) ?? [];
      const next = outgoing[current.nextIndex];
      if (!next) {
        color.set(current.id, 2);
        stackPosition.delete(current.id);
        stack.pop();
        continue;
      }
      current.nextIndex++;
      const nextColor = color.get(next.target) ?? 0;
      if (nextColor === 0) {
        color.set(next.target, 1);
        stackPosition.set(next.target, stack.length);
        stack.push({
          id: next.target,
          nextIndex: 0,
          parentEdgeIndex: next.edgeIndex
        });
        continue;
      }
      if (nextColor !== 1) continue;
      const cycleStart = stackPosition.get(next.target);
      if (cycleStart === undefined) continue;
      cycleNodeIds.add(next.target);
      cycleEdgeIndexes.add(next.edgeIndex);
      for (let stackIndex = cycleStart + 1; stackIndex < stack.length; stackIndex++) {
        const cycleNode = stack[stackIndex];
        if (cycleNode) {
          cycleNodeIds.add(cycleNode.id);
          if (cycleNode.parentEdgeIndex !== null) {
            cycleEdgeIndexes.add(cycleNode.parentEdgeIndex);
          }
        }
      }
    }
  }

  for (const edgeIndex of cycleEdgeIndexes) {
    const edge = edges[edgeIndex];
    if (!edge) continue;
    edge.metadata = {
      ...edge.metadata,
      isRecursive: recursiveEdgeIndexes.has(edgeIndex) || edge.metadata?.["isRecursive"] === true,
      isCycleEdge: true
    };
  }
  for (const nodeId of cycleNodeIds) {
    const node = nodeById.get(nodeId);
    if (!node) continue;
    node.attributes = {
      ...node.attributes,
      derivationCycle: true,
      derivationCycleNodeIds: [...cycleNodeIds].sort()
    };
  }
}
