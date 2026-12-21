import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectedNode } from "@denotia/core";
import { readLocalStorage, readSessionStorage, writeLocalStorage, writeSessionStorage } from "./safe-storage.js";
import { nodeCytoscapeClasses, resolveNodeVisualColor } from "./styles/cytoscape-theme.js";

afterEach(() => vi.unstubAllGlobals());

describe("safe session and local storage", () => {
  it("uses session and local storage when available", () => {
    const session = new Map<string,string>();
    const local = new Map<string,string>();
    vi.stubGlobal("window", {
      sessionStorage:{
        getItem:(key:string) => session.get(key) ?? null,
        setItem:(key:string,value:string) => session.set(key,value)
      },
      localStorage:{
        getItem:(key:string) => local.get(key) ?? null,
        setItem:(key:string,value:string) => local.set(key,value)
      }
    });
    expect(writeSessionStorage("key","value")).toBe(true);
    expect(readSessionStorage("key")).toBe("value");
    expect(writeLocalStorage("tour","1")).toBe(true);
    expect(readLocalStorage("tour")).toBe("1");
  });

  it("falls back cleanly when storage access throws", () => {
    vi.stubGlobal("window", {
      get sessionStorage() { throw new Error("blocked"); },
      get localStorage() { throw new Error("blocked"); }
    });
    expect(readSessionStorage("key")).toBeNull();
    expect(writeSessionStorage("key","value")).toBe(false);
    expect(readLocalStorage("key")).toBeNull();
    expect(writeLocalStorage("key","value")).toBe(false);
  });
});

describe("[REQ-VIEW-002] graph element color coding", () => {
  const makeNode = (overrides: Partial<ProjectedNode>): ProjectedNode => ({
    id: "concept:Flights::Flight",
    kind: "concept",
    label: "Flight",
    layer: "ontological",
    qualifiedName: "Flights::Flight",
    conceptType: "EntityType",
    definition: "A scheduled flight",
    provenanceLabel: "flights.ontology.yaml:1",
    ...overrides
  });

  it("assigns distinct colors across domain-less concepts and across element kinds", () => {
    const flight = makeNode({ id: "concept:Flights::Flight", qualifiedName: "Flights::Flight" });
    const airport = makeNode({ id: "concept:Flights::Airport", qualifiedName: "Flights::Airport" });
    const airline = makeNode({ id: "concept:Flights::Airline", qualifiedName: "Flights::Airline" });
    const domainClasses = new Set([
      nodeCytoscapeClasses(flight, { isActive: false, domainKey: null }),
      nodeCytoscapeClasses(airport, { isActive: false, domainKey: null }),
      nodeCytoscapeClasses(airline, { isActive: false, domainKey: null })
    ]);
    expect(domainClasses.size).toBeGreaterThan(1);

    // Explicit domainKey keeps concepts in the same domain grouped on the same swatch
    const leaseA = nodeCytoscapeClasses(flight, { isActive: false, domainKey: "domain:lease" });
    const leaseB = nodeCytoscapeClasses(airport, { isActive: false, domainKey: "domain:lease" });
    expect(leaseA).toBe(leaseB);

    // Distinct element kinds never collapse onto the same color
    const kindColors = new Set([
      resolveNodeVisualColor(makeNode({ kind: "ontology_relationship", conceptType: null }), null, "dark"),
      resolveNodeVisualColor(makeNode({ conceptType: "ValueType" }), null, "dark"),
      resolveNodeVisualColor(makeNode({ conceptType: "BuiltIn" }), null, "dark"),
      resolveNodeVisualColor(makeNode({ kind: "dataset", layer: "logical", conceptType: null }), null, "dark"),
      resolveNodeVisualColor(makeNode({ kind: "physical_relation", layer: "physical", conceptType: null }), null, "dark"),
      resolveNodeVisualColor(makeNode({ kind: "metric", layer: "logical", conceptType: null }), null, "dark")
    ]);
    expect(kindColors.size).toBe(6);
  });
});
