import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildCanonicalGraph,
  createSearchIndex,
  getOfflineSchemaRegistry,
  projectConceptNeighborhood
} from "@denotia/core";
import { generateSyntheticScaleWorkspace } from "../scripts/generate-scale-fixture.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const budgets = JSON.parse(
  readFileSync(resolve(root, "contracts/performance-budgets.json"), "utf8")
) as {
  fixture: { nodes: number; edges: number; documents: number };
  budgets: {
    workerCanonicalizeMs: number;
    workerIndexBuildMs: number;
    searchP95Ms: number;
    focusedGraphInteractionP95Ms: number;
    maxVisibleGraphNodes: number;
  };
};

describe("Synthetic 10k-Node / 50k-Edge Scale & Performance Budget Gate", () => {
  it("[REQ-SRH-007] [REQ-CON-007] meets canonicalization, search, and <=500 node projection budgets", () => {
    const files = generateSyntheticScaleWorkspace({
      targetNodes: budgets.fixture.nodes,
      targetEdges: budgets.fixture.edges,
      domainCount: budgets.fixture.documents
    });

    // Warm up one-time Ajv schema compilation outside the per-workspace canonicalize budget
    getOfflineSchemaRegistry();

    const tCanonStart = performance.now();
    const graph = buildCanonicalGraph(files, { workspaceId: "workspace:synthetic-10k" });
    const canonMs = performance.now() - tCanonStart;

    expect(graph.nodes.length).toBeGreaterThanOrEqual(budgets.fixture.nodes);
    expect(graph.edges.length).toBeGreaterThanOrEqual(budgets.fixture.edges);
    expect(canonMs).toBeLessThanOrEqual(budgets.budgets.workerCanonicalizeMs * 2);

    const tIndexStart = performance.now();
    const searchIndex = createSearchIndex(graph);
    const indexBuildMs = performance.now() - tIndexStart;
    expect(indexBuildMs).toBeLessThanOrEqual(budgets.budgets.workerIndexBuildMs);

    const searches:number[] = [], projections:number[] = [];
    for (let i=0;i<20;i++) {
      const q = ["code","next peer","weighted_peer","dated peer"][i] ?? `dom${String(i+1).padStart(2,"0")}_Entity_42`;
      const start = performance.now();
      const [hit] = searchIndex.query(q,20);
      searches.push(performance.now()-start);
      expect(hit).toBeDefined();
      if (i >= 4) expect(hit!.label).toBe(q);
      const focus = performance.now();
      const projection = projectConceptNeighborhood(graph,{anchorNodeId:hit!.nodeId,hops:1+i%3});
      projections.push(performance.now()-focus);
      expect(projection.nodes.length).toBeLessThanOrEqual(budgets.budgets.maxVisibleGraphNodes);
    }
    const p95 = (values:number[]) => values.sort((a,b) => a-b)[Math.ceil(values.length*.95)-1]!;
    expect(p95(searches)).toBeLessThanOrEqual(budgets.budgets.searchP95Ms);
    expect(p95(projections)).toBeLessThanOrEqual(budgets.budgets.focusedGraphInteractionP95Ms);
  });
});
