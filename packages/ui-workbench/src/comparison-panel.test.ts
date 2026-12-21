// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectSwimlanes, type CanonicalGraph, type CanonicalNode } from "@denotia/core";
import { ComparisonPanel } from "./comparison-panel.js";
import { comparisonPermalink, linkedComparisonIds } from "./comparison-link.js";

const loc = { origin: "source", relativePath: "base.yaml", documentId: "base", path: "/ontology/0", startLine: 3 } as const;
const node = (id: string, kind: CanonicalNode["kind"] = "concept"): CanonicalNode => ({
  id, kind, layer: kind === "dataset" ? "logical" : "ontological", label: id, provenance: loc
});
const base: CanonicalGraph = {
  schemaVersion: "2.0.0", workspaceId: "sample-A", documents: [], diagnostics: [], ossieVersionsDetected: [],
  nodes: [...["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map(id => node(id)), node("Ledger", "dataset")],
  edges: [{ id: "ext", type: "EXTENDS", source: "Alpha", target: "Beta", origin: "declared", layer: "ontological", provenance: loc }]
};
const head: CanonicalGraph = { ...base, workspaceId: "sample-B", nodes: [
  ...base.nodes.filter(n => n.id !== "Delta").map(n => n.id === "Alpha" ? {
    ...n, definition: "<img src=x onerror=alert(1)>", provenance: { ...loc, relativePath: "head.yaml" }
  } : n), node("NewMember")
] };
const mount = (onImportComparison = vi.fn(async (_files: File[]) => head)) =>
  render(createElement(ComparisonPanel, { graph: base, onImportComparison }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  history.replaceState(null, "", "/");
});

describe("comparison panel", () => {
  it("[REQ-VIEW-010] [REQ-VIEW-005] renders all five strata and exact node AND edge parity in Graph, Table and Split", () => {
    const app = mount();
    const { lanes, projection } = projectSwimlanes(base);
    for (const lane of lanes) expect(screen.getByRole("heading", { name: lane.title })).toBeTruthy();
    const ids = (attr: string) => [...app.container.querySelectorAll(`[${attr}]`)].map(n => n.getAttribute(attr)).sort();
    const nodes = ids("data-projected-node-id"), edges = ids("data-projected-edge-id");
    expect(nodes).toEqual(projection.nodes.map(n => n.id).sort());
    expect(edges).toEqual(projection.edges.map(e => e.id).sort());
    fireEvent.click(screen.getByRole("button", { name: "Alpha" }));
    expect(screen.getByRole("status").textContent).toContain("1 declared connection");
    expect(app.container.querySelector('[data-projected-edge-id="ext"]')?.getAttribute("data-highlighted")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(ids("data-projected-node-id")).toEqual([]);
    expect(ids("data-table-node-id")).toEqual(nodes);
    expect(ids("data-table-edge-id")).toEqual(edges);
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(ids("data-projected-node-id")).toEqual(ids("data-table-node-id"));
    expect(ids("data-projected-edge-id")).toEqual(ids("data-table-edge-id"));
  });

  it("[REQ-CON-008] persists four ordered pins, seven side-by-side aspects and per-fact provenance, scoped to vA", () => {
    const app = mount();
    const tray = () => fireEvent.click(screen.getByRole("button", { name: "Concept tray" }));
    const pin = (id: string) => {
      fireEvent.change(screen.getByLabelText("Concept to pin"), { target: { value: id } });
      fireEvent.click(screen.getByRole("button", { name: "Pin concept" }));
    };
    tray();
    ["Beta", "Alpha", "Delta", "Gamma"].forEach(pin);
    expect((screen.getByRole("button", { name: "Pin concept" }) as HTMLButtonElement).disabled).toBe(true);
    const table = () => screen.getByRole("table", { name: "Pinned concepts side by side" });
    expect(within(table()).getAllByRole("columnheader").map(n => n.textContent)).toEqual(["Aspect", "Beta", "Alpha", "Delta", "Gamma"]);
    expect(within(table()).getAllByRole("rowheader").map(n => n.textContent)).toEqual(
      ["Definitions", "Supertypes", "Identifiers", "Relationships", "Constraints", "Profiles", "Mappings"]);
    expect(table().textContent).toContain("No definition declared");
    expect(table().textContent).toContain("base.yaml");
    app.unmount();
    const again = mount();
    tray();
    expect(within(table()).getAllByRole("columnheader")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: "Unpin Beta" }));
    pin("Epsilon");
    expect(within(table()).queryByRole("columnheader", { name: "Beta" })).toBeNull();
    again.rerender(createElement(ComparisonPanel, { graph: head, onImportComparison: async () => base }));
    tray();
    expect(screen.queryByRole("table", { name: "Pinned concepts side by side" })).toBeNull();
  });

  it("[REQ-VIEW-010] imports only vB via the callback, distinguishes snapshots and never leaves stale results after failure", async () => {
    const importer = vi.fn(async (_files: File[]) => head);
    mount(importer);
    fireEvent.click(screen.getByRole("button", { name: "Workspace diff" }));
    const file = new File(["test"], "head.yaml");
    fireEvent.change(screen.getByLabelText("Comparison files or ZIP (vB)"), { target: { files: [file] } });
    await screen.findByRole("table", { name: "Semantic changes from vA to vB" });
    expect(importer).toHaveBeenCalledWith([file]);
    for (const category of ["Breaking", "Additive", "Editorial"]) expect(screen.getAllByText(category).length).toBeGreaterThan(0);
    const row = screen.getByText(/Alpha: documentation changed/).closest("tr")!;
    expect(within(row).getByText(/base.yaml/)).toBeTruthy();
    expect(within(row).getByText(/head.yaml/)).toBeTruthy();
    const side = within(row).getByText(/head.yaml/).closest("details")!;
    side.open = true;
    fireEvent(side, new Event("toggle"));
    expect(side.querySelector("pre")?.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(side.querySelector("img")).toBeNull();
    importer.mockRejectedValueOnce(new Error("Bad archive"));
    fireEvent.change(screen.getByLabelText("Comparison files or ZIP (vB)"), { target: { files: [file] } });
    expect((await screen.findByRole("alert")).textContent).toContain("Bad archive");
    expect(screen.queryByRole("table", { name: "Semantic changes from vA to vB" })).toBeNull();
    importer.mockResolvedValueOnce(base);
    fireEvent.change(screen.getByLabelText("Comparison files or ZIP (vB)"), { target: { files: [file] } });
    await screen.findByText("No semantic changes detected.");
  });

  it("[REQ-CON-008] opens valid linked pins in order without losing workspace, special characters or edits on tab switches", () => {
    for (const url of ["https://local.test/explorer/compare?workspace=test", "https://local.test/explorer/#/compare?workspace=test"]) {
      const link = comparisonPermalink(url, ["a,b", "c%20/d"])!;
      expect(link).toContain("workspace=test");
      expect(linkedComparisonIds(link)).toEqual(["a,b", "c%20/d"]);
    }
    history.replaceState(null, "", "/#/compare?workspace=test&ids=Beta,Alpha,Unknown");
    mount();
    expect(screen.getAllByRole("columnheader").map(n => n.textContent)).toEqual(["Aspect", "Beta", "Alpha"]);
    fireEvent.click(screen.getByRole("button", { name: "Unpin Beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Workspace diff" }));
    fireEvent.click(screen.getByRole("button", { name: "Concept tray" }));
    expect(screen.getByRole("status").textContent).toBe("1 of 4 pinned");
  });

  it("[REQ-VIEW-010] a late vB response cannot attach to a different base workspace", async () => {
    let resolve!: (graph: CanonicalGraph) => void;
    const importer = vi.fn((_files: File[]) => new Promise<CanonicalGraph>(done => { resolve = done; }));
    const app = mount(importer);
    fireEvent.click(screen.getByRole("button", { name: "Workspace diff" }));
    const picker = screen.getByLabelText("Comparison folder (vB)");
    fireEvent.change(picker, { target: { files: [new File(["x"], "input.yaml")] } });
    expect(screen.getByRole("status").textContent).toContain("Importing");
    app.rerender(createElement(ComparisonPanel, { graph: head, onImportComparison: importer }));
    fireEvent.click(screen.getByRole("button", { name: "Workspace diff" }));
    await act(async () => { resolve(base); });
    expect(screen.queryByRole("table", { name: "Semantic changes from vA to vB" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear comparison workspace" })).toBeNull();
  });

  it("[REQ-CLD-002] renders vA -> vB Changes immediately when externalHeadGraph is supplied", async () => {
    const importer = vi.fn(async (_files: File[]) => base);
    render(createElement(ComparisonPanel, {
      graph: base,
      onImportComparison: importer,
      externalHeadGraph: head,
      externalHeadLabel: "GitHub ref main",
      extraControls: createElement("div", null, "GitHub ref controls")
    }));
    expect(importer).not.toHaveBeenCalled();
    expect(screen.getByText("GitHub ref controls")).toBeTruthy();
    expect(screen.getByText("Comparison target (vB): GitHub ref main")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Semantic changes from vA to vB" })).toBeTruthy();
    expect(screen.getByText(/Alpha: documentation changed/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Comparison files or ZIP (vB)"), {
      target: { files: [new File(["x"], "local.yaml")] }
    });
    await screen.findByText("No semantic changes detected.");
    expect(screen.queryByText("Comparison target (vB): GitHub ref main")).toBeNull();
  });
});
