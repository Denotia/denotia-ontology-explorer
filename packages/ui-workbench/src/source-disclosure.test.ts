// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanonicalGraph, Provenance } from "@denotia/core";
import { SourceDisclosure } from "./source-disclosure.js";

const provenance: Provenance = {
  origin:"source", documentId:"doc", relativePath:"ontology.yaml", path:"/ontology/0",
  startLine:2, startColumn:3, endLine:20, endColumn:10
};
function graph(exactText?: string): CanonicalGraph {
  return {
    schemaVersion:"2.0.0", workspaceId:"source-test", ossieVersionsDetected:[],
    documents:[{
      id:"doc",name:"ontology.yaml",relativePath:"ontology.yaml",mediaType:"application/yaml",
      detectedKind:"ossie_ontology",schemaVersion:null,sha256:"hash",byteLength:exactText?.length ?? 0,
      ...(exactText !== undefined ? {exactText} : {})
    }],
    nodes:[],edges:[],diagnostics:[]
  };
}

afterEach(cleanup);

describe("shared source disclosure", () => {
  it("prepares retained source lines only after opening and preserves their line numbers", async () => {
    const text = Array.from({length:10_000},(_,index)=>`source line ${index + 1}`).join("\n");
    render(createElement(SourceDisclosure,{graph:graph(text),provenance}));
    expect(screen.queryByText("2: source line 2")).toBeNull();
    fireEvent.click(screen.getByText(/Source provenance/));
    await waitFor(() => expect(screen.getByText("2: source line 2")).toBeTruthy());
    expect(screen.getByText("9: source line 9")).toBeTruthy();
    expect(screen.queryByText("10: source line 10")).toBeNull();
  });

  it("requests source text lazily and keeps the host error state visible", async () => {
    const read = vi.fn().mockRejectedValue(new Error("worker unavailable"));
    render(createElement(SourceDisclosure,{graph:graph(),provenance,onRequestSourceExcerpt:read}));
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(/Source provenance/));
    await waitFor(() => expect(screen.getByText("The source excerpt could not be loaded.")).toBeTruthy());
    expect(read).toHaveBeenCalledWith({
      documentId:"doc", relativePath:"ontology.yaml", path:"/ontology/0", startLine:2, endLine:20
    });
  });

  it("renders a host-provided excerpt after an on-demand request", async () => {
    const read = vi.fn().mockResolvedValue("line from worker excerpt");
    render(createElement(SourceDisclosure,{graph:graph(),provenance,onRequestSourceExcerpt:read}));
    fireEvent.click(screen.getByText(/Source provenance/));
    await waitFor(() => expect(screen.getByText("line from worker excerpt")).toBeTruthy());
  });
});
