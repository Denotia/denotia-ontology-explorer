import { describe, expect, it } from "vitest";
import { parseExplorerRoute, explorerPath, DEFAULT_ROUTE } from "./navigation.js";

describe("Explorer deep links", () => {
  it("[REQ-CON-001] encodes canonical IDs exactly once, including reserved and Unicode characters", () => {
    for (const id of ["concept:property.lease.lease", "other/namespace:%2F #?Ä", "relation:a→b"]) {
      const path = explorerPath({ ...DEFAULT_ROUTE, nodeId: id });
      expect(path).toContain(`/concept/${encodeURIComponent(id)}?`);
      expect(parseExplorerRoute(path).nodeId).toBe(id);
    }
    expect(parseExplorerRoute("/concept/%E0%A4%A").nodeId).toBeNull();
  });
  it("[REQ-VIEW-004] round trips view, hops, layers, profile, tab, query, repeated facets and viewpoint", () => {
    const route = {
      ...DEFAULT_ROUTE, screen: "business-lineage" as const, nodeId: "domain:lease", view: "split" as const,
      hops: 3 as const, layers: ["companion" as const, "logical" as const], profile: "PL", tab: "ir",
      query: "czynsz + ränt", facets: { domain: ["a,b", "c"], status: ["not ready"] },
      viewpoint: "viewpoint:resource", workspace: "property-lease", extra: [["detail","business"]] as [string,string][]
    };
    expect(parseExplorerRoute(explorerPath(route))).toEqual(route);
    expect(parseExplorerRoute("/concepts?hops=8&view=invalid").hops).toBe(1);
    expect(parseExplorerRoute(explorerPath({ ...DEFAULT_ROUTE, layers: [] })).layers).toEqual([]);
  });
});
