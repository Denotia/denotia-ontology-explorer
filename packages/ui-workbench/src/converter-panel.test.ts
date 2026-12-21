// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CanonicalGraph, CanonicalNode } from "@denotia/core";
import { ConverterPanel } from "./converter-panel.js";

const concept: CanonicalNode = {
  id: "concept:Lease",
  kind: "concept",
  layer: "ontological",
  label: "Lease",
  qualifiedName: "example.Lease",
  localName: "Lease",
  conceptType: "EntityType",
  definition: "A contract to use an asset.",
  provenance: {
    origin: "source",
    documentId: "doc:ontology",
    relativePath: "ontology.yaml",
    path: "/ontology/0",
    startLine: 1
  }
};

const graph: CanonicalGraph = {
  schemaVersion: "2.0.0",
  workspaceId: "converter-panel-test",
  ossieVersionsDetected: [],
  documents: [],
  nodes: [concept],
  edges: [],
  diagnostics: []
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:test")
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn()
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
});

describe("ConverterPanel", () => {
  it("[REQ-CNV-002] renders local graph scope, formats, report losses, preview, and download", async () => {
    const createObjectURL = vi.fn(() => "blob:local-preview");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    const anchorClick = vi.mocked(HTMLAnchorElement.prototype.click);
    render(createElement(ConverterPanel, { graph }));

    expect(screen.getByLabelText("Canonical graph scope").getAttribute("disabled")).not.toBeNull();
    const format = screen.getByLabelText("Export format") as HTMLSelectElement;
    expect(Array.from(format.options).map((option) => option.textContent)).toContain("Turtle (OWL/SKOS subset)");
    expect(Array.from(format.options).map((option) => option.textContent)).toContain("Open Data Contract Standard (ODCS v3.1.0)");
    fireEvent.change(format, { target: { value: "mermaid" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview conversion" }));

    expect(await screen.findByRole("heading", { name: "Conversion report" })).toBeTruthy();
    expect(screen.getByText("Unconvertible items (1)")).toBeTruthy();
    expect(screen.getByText(/Concept definition is not emitted in the Mermaid class diagram/)).toBeTruthy();
    expect(screen.getByText(/does not imply semantic completeness or round-trip equivalence/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download ontology.mmd" }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(anchorClick).toHaveBeenCalledOnce();

    const additionalFormats = [
      ["dbml", "dbml"],
      ["json-schema", "json-schema-draft-2020-12"],
      ["odcs", "odcs-v3.1.0"],
      ["ossie-sql-2026", "ossie-sql-2026-ddl"],
      ["turtle", "turtle"],
      ["jsonld", "jsonld"]
    ] as const;
    for (const [formatName, targetName] of additionalFormats) {
      fireEvent.change(format, { target: { value: formatName } });
      fireEvent.click(screen.getByRole("button", { name: "Preview conversion" }));
      expect(await screen.findByText(`ossie-canonical-graph → ${targetName}`)).toBeTruthy();
    }

    fireEvent.change(format, { target: { value: "turtle" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview conversion" }));
    expect(await screen.findByText("ossie-canonical-graph → turtle")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download ontology.ttl" }));
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(anchorClick).toHaveBeenCalledTimes(2);
  });

  it("[REQ-CNV-003] edits and imports local RDF text with a selected format and visible report", async () => {
    render(createElement(ConverterPanel, { graph }));
    fireEvent.change(screen.getByLabelText("Conversion"), { target: { value: "rdf-import" } });
    fireEvent.change(screen.getByLabelText("RDF input format"), { target: { value: "turtle" } });
    fireEvent.change(screen.getByLabelText("RDF source text"), {
      target: {
        value: '@prefix ex: <https://example.test/> .\nex:Lease a <http://www.w3.org/2002/07/owl#Class> ; <http://www.w3.org/2000/01/rdf-schema#label> "Lease" .'
      }
    });
    fireEvent.change(screen.getByLabelText("Source file name"), { target: { value: "lease.ttl" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview conversion" }));

    expect(await screen.findByRole("heading", { name: "Conversion report" })).toBeTruthy();
    expect(screen.getByText("turtle → ossie-0.3.0.dev0")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Output artifacts (1)" })).toBeTruthy();
    expect(screen.getByLabelText("Preview of lease.ontology.yaml").textContent).toContain("concept: Lease");
  });

  it("[REQ-CNV-003] reads a selected source file locally into the editable import buffer", async () => {
    render(createElement(ConverterPanel, { graph }));
    fireEvent.change(screen.getByLabelText("Conversion"), { target: { value: "rdf-import" } });
    const localRdfFile = new File(
      ['@prefix ex: <https://example.test/> . ex:Asset a <http://www.w3.org/2002/07/owl#Class> .'],
      "asset.ttl",
      { type: "text/turtle" }
    );
    fireEvent.change(screen.getByLabelText("Open a local source file"), {
      target: { files: [localRdfFile] }
    });

    await waitFor(() => {
      expect((screen.getByLabelText("RDF source text") as HTMLTextAreaElement).value).toContain("ex:Asset");
      expect((screen.getByLabelText("Source file name") as HTMLInputElement).value).toBe("asset.ttl");
    });
  });

  it("[REQ-CNV-004] upgrades edited 0.2 YAML and makes the output artifact downloadable", async () => {
    const createObjectURL = vi.fn(() => "blob:upgrade");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    render(createElement(ConverterPanel, { graph }));
    fireEvent.change(screen.getByLabelText("Conversion"), { target: { value: "upgrade" } });
    fireEvent.change(screen.getByLabelText("Source file name"), { target: { value: "ontology.yaml" } });
    fireEvent.change(screen.getByLabelText("Ossie YAML source text"), {
      target: { value: "version: 0.2.0.dev0\nname: Example\n" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview conversion" }));

    expect(await screen.findByText(/version: 0.3.0.dev0/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Output artifacts (1)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download ontology.yaml" }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());
  });

  it("[REQ-CLD-001] renders extraSection when supplied while keeping local converters intact", async () => {
    const app = render(createElement(ConverterPanel, {
      graph,
      extraSection: createElement("section", { "aria-label": "Cloud converter extension" }, "Cloud opt-in converter")
    }));
    expect(screen.getByRole("heading", { name: "Local converters" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Cloud converter extension" }).textContent).toBe("Cloud opt-in converter");
    fireEvent.click(screen.getByRole("button", { name: "Preview conversion" }));
    expect(await screen.findByRole("heading", { name: "Conversion report" })).toBeTruthy();
    const panel = app.container.querySelector(".ose-converter-panel")!;
    expect(panel.lastElementChild?.getAttribute("aria-label")).toBe("Cloud converter extension");
  });
});
