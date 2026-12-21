import { describe, expect, it } from "vitest";
import { projectConceptNeighborhood, type CanonicalGraph, type CanonicalNode } from "@denotia/core";
import { buildStageIndex, projectStage, semanticTier, shortestPath } from "./stage-projection.js";
import { DEFAULT_ROUTE } from "./navigation.js";

const source = { origin: "source" as const, documentId: "doc", path: "/", relativePath: "test.yaml" };
function concept(id: string): CanonicalNode {
  return { id, label: id, kind: "concept", conceptType: "EntityType", layer: "ontological", provenance: source };
}
const graph: CanonicalGraph = { schemaVersion: "2.0.0", workspaceId: "w", ossieVersionsDetected: [], documents: [],
  diagnostics: [], nodes: [concept("A"), concept("B"), concept("C"), {
    ...concept("lens"), kind: "curated_viewpoint", definition: "Authored caption", attributes: {
      include: ["A","B","absent"], focus: "A", positions: { A: [50,70] },
      routes: { ab: { points: [[108,62]] } }
    }
  }], edges: ["ab", "bc"].map((id,i) => ({
    id, source: i ? "B" : "A", target: i ? "C" : "B", type: "EXTENDS", layer: "ontological", origin: "declared", provenance: source
  })) };
const index = buildStageIndex(graph);
const base = projectConceptNeighborhood(graph, { anchorNodeId: "A" });
describe("Stage projections", () => {
  it("[REQ-CON-007] expands a selected branch and collapses back to its original bounded focus", () => {
    expect(projectStage(index,base,DEFAULT_ROUTE,[], "medium").projection.nodes.map(n => n.id)).toEqual(["A","B"]);
    const expanded = projectStage(index,base,DEFAULT_ROUTE,["B"],"medium").projection;
    expect(expanded.nodes.map(n => n.id)).toEqual(["A","B","C"]);
    expect(expanded.tableRows.map(r => r.id)).toEqual([...expanded.nodes,...expanded.edges].map(e => e.id));
  });
  it("[REQ-VIEW-002] uses exact semantic thresholds and honest domainless counts", () => {
    expect([0.39,0.4,1.1,1.11].map(semanticTier)).toEqual(["low","medium","medium","high"]);
    const low = projectStage(index,base,DEFAULT_ROUTE,[],"low").projection;
    expect(low.nodes).toHaveLength(1);
    expect(low.tableRows[0]?.label).toMatch(/Domain not declared.*2 concepts/);
  });
  it("[REQ-VIEW-007] resolves a curated subset, caption, focus, optional pins/routes; reports unresolved members", () => {
    const stage = projectStage(index,base,{ ...DEFAULT_ROUTE, viewpoint: "lens" },["B"],"medium");
    expect(stage.projection.nodes.map(n => n.id)).toEqual(["A","B"]);
    expect(stage.projection.edges.map(e => e.id)).toEqual(["ab"]);
    const lowZoom = projectStage(index,base,{ ...DEFAULT_ROUTE, viewpoint: "lens" },[],"low").projection;
    expect(lowZoom.nodes.map(n => n.id)).toEqual(["A","B"]);
    expect(lowZoom.edges.map(e => e.id)).toEqual(["ab"]);
    const farZoom = projectStage(index,base,{ ...DEFAULT_ROUTE, viewpoint: "lens" },[],"low",true).projection;
    expect(farZoom.nodes.every(n => n.id.startsWith("cluster:"))).toBe(true);
    expect(farZoom.edges).toEqual([]);
    expect(stage.projection.anchorNodeId).toBe("A");
    expect(stage.lens?.caption).toBe("Authored caption");
    expect(stage.lens?.positions.get("A")).toEqual({ x:50,y:70 });
    expect(stage.lens?.routes.get("ab")?.points).toEqual([{ x:108,y:62 }]);
    expect(stage.projection.warnings.join(" ")).toContain("absent");
  });
  it("[REQ-CON-007] caps nodes and excludes dangling edges from canvas and table alike", () => {
    const large = { ...graph, nodes: Array.from({length: 530},(_, i) => concept(String(i))), edges: [] };
    const stage = projectStage(buildStageIndex(large),{ ...base, anchorNodeId: null, nodes: large.nodes.map(n => ({
      ...base.nodes[0]!, id: n.id })) },DEFAULT_ROUTE,[],"medium").projection;
    expect(stage.nodes).toHaveLength(500);
    expect(stage.tableRows).toHaveLength(500);
    expect(stage.truncated).toBe(true);
    expect(stage.warnings.join(" ")).toContain("530");
  });
  it("[REQ-CON-007] finds deterministic shortest paths with directed and undirected traversal", () => {
    const edges=[
      {id:"ab",source:"A",target:"B"},{id:"ac",source:"A",target:"C"},
      {id:"bd",source:"B",target:"D"},{id:"cd",source:"C",target:"D"}
    ];
    expect(shortestPath(edges,"A","D",true)).toEqual({nodes:["A","B","D"],edges:["ab","bd"]});
    expect(shortestPath(edges,"D","A",true)).toBeNull();
    expect(shortestPath(edges,"D","A",false)).toEqual({nodes:["D","B","A"],edges:["bd","ab"]});
  });
});
