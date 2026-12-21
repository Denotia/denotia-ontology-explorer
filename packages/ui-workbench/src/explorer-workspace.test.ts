// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanonicalGraph, CompanionEnrichment, WorkspaceImportInput } from "@denotia/core";
import type { ExplorerNavigation } from "./navigation.js";
import { useExplorerWorkspace, type ExplorerWorkspaceClient } from "./explorer-workspace.js";

const files: WorkspaceImportInput[] = [{relativePath:"sample.yaml",name:"sample.yaml",text:"ontology: []"}];
const samples = [{id:"sample",files}];
const importedGraph = {
  schemaVersion:"2.0.0",workspaceId:"workspace:sample",ossieVersionsDetected:[],documents:[],nodes:[],edges:[],diagnostics:[]
} as CanonicalGraph;
const evidence = {records:[],unknownFields:[],unavailableDocumentIds:[]} as CompanionEnrichment;

function Harness({navigation,createClient}:{
  navigation:ExplorerNavigation;
  createClient:()=>ExplorerWorkspaceClient;
}) {
  const {active,busy} = useExplorerWorkspace(navigation,samples,createClient,"Unavailable workspace");
  return createElement("p",{role:"status"},busy ? "busy" : active?.key ?? "idle");
}

afterEach(cleanup);

describe("shared explorer workspace host", () => {
  it.each(["local explorer","cloud playground"])("%s loads its sample and closes its worker on unmount", async () => {
    const navigation = {
      route:{workspace:"sample"},
      updateRoute:vi.fn()
    } as unknown as ExplorerNavigation;
    const client:ExplorerWorkspaceClient = {
      close:vi.fn(),
      importWorkspace:vi.fn().mockResolvedValue({graph:importedGraph,evidence,skipped:[]}),
      getSourceExcerpt:vi.fn().mockResolvedValue({text:"excerpt"}),
      search:vi.fn().mockResolvedValue([]),
      project:vi.fn().mockResolvedValue({})
    };
    const createClient = vi.fn(()=>client);
    const view = render(createElement(Harness,{navigation,createClient}));
    await waitFor(()=>expect(screen.getByRole("status").textContent).toBe("sample"));
    expect(createClient).toHaveBeenCalledOnce();
    expect(client.importWorkspace).toHaveBeenCalledWith(files,"sample");
    view.unmount();
    expect(client.close).toHaveBeenCalled();
  });
});
