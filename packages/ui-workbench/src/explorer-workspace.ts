import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CanonicalGraph,
  CompanionEnrichment,
  DerivationLineageDirection,
  ProjectionResult,
  SearchFacets,
  SearchResultItem,
  WorkspaceImportInput,
  WorkspaceSkippedFile
} from "@denotia/core";
import type { ExplorerNavigation } from "./navigation.js";
import type { SourceExcerptRequest } from "./source-disclosure.js";
import type { SourceSpan } from "./description-evidence.js";

export interface ExplorerWorkspaceClient {
  close(): void;
  importWorkspace(files: WorkspaceImportInput[], workspaceName?: string): Promise<{
    graph: CanonicalGraph;
    evidence: CompanionEnrichment;
    skipped: WorkspaceSkippedFile[];
  }>;
  getSourceExcerpt(documentId: string, startLine: number, endLine: number, contextLines?: number, path?: string): Promise<SourceSpan>;
  search(query: string, limit: number, facets?: SearchFacets): Promise<SearchResultItem[]>;
  project(options: {
    viewType?: "concept_overview" | "concept_neighborhood" | "domain_map" | "three_layer_mapping" | "derivation_lineage";
    anchorNodeId?: string | null;
    hops?: number;
    includeValueTypes?: boolean;
    direction?: DerivationLineageDirection;
  }): Promise<ProjectionResult>;
}

export interface ActiveExplorerWorkspace {
  readonly key: string;
  readonly client: ExplorerWorkspaceClient;
  readonly graph: CanonicalGraph;
  readonly evidence: CompanionEnrichment;
  readonly skipped: readonly WorkspaceSkippedFile[];
}

export function useExplorerWorkspace(
  navigation: ExplorerNavigation,
  samples: readonly {id:string; files:readonly WorkspaceImportInput[]}[],
  createClient: () => ExplorerWorkspaceClient,
  unavailableWorkspaceMessage: string
) {
  const target = navigation.route.workspace ?? samples[0]!.id;
  const [active, setActive] = useState<ActiveExplorerWorkspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = useRef<ExplorerWorkspaceClient | null>(null);
  const pending = useRef<ExplorerWorkspaceClient | null>(null);
  const localFiles = useRef(new Map<string, WorkspaceImportInput[]>());
  const latestNavigation = useRef(navigation);
  latestNavigation.current = navigation;

  const load = useCallback(async (files: WorkspaceImportInput[], key: string | null) => {
    pending.current?.close();
    const client = createClient();
    pending.current = client;
    setBusy(true);
    setError(null);
    try {
      const {graph, evidence, skipped} = await client.importWorkspace(files, key ?? undefined);
      if (pending.current !== client) return;
      const digest = key ?? graph.workspaceId.slice("workspace:".length);
      if (key === null) localFiles.current.set(digest, files);
      if (localFiles.current.size > 8) {
        const oldest = localFiles.current.keys().next().value;
        if (oldest !== undefined) localFiles.current.delete(oldest);
      }
      const previous = current.current;
      current.current = client;
      setActive({key:digest, graph, evidence, skipped, client});
      previous?.close();
      const nav = latestNavigation.current;
      if (digest !== nav.route.workspace) nav.updateRoute(
        key === null ? {workspace:digest, screen:"concept", nodeId:null, query:"", viewpoint:null, profile:null, facets:{}} : {workspace:digest},
        key !== null
      );
    } catch (reason) {
      if (pending.current === client) setError(reason instanceof Error ? reason.message : String(reason));
      client.close();
    } finally {
      if (pending.current === client) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, [createClient]);

  useEffect(() => {
    if (active?.key === target) return;
    const files = samples.find(sample => sample.id === target)?.files ?? localFiles.current.get(target);
    if (files) void load([...files], target);
    else setError(unavailableWorkspaceMessage);
    return () => {
      pending.current?.close();
      pending.current = null;
    };
  }, [target, active?.key, load, samples, unavailableWorkspaceMessage]);

  useEffect(() => () => {
    current.current?.close();
    pending.current?.close();
  }, []);

  const client = active?.client;
  const read = useCallback(async (request: SourceExcerptRequest) => {
    if (!client) throw new Error("Open a workspace before reading its source.");
    return (await client.getSourceExcerpt(request.documentId, request.startLine ?? 1, request.endLine ?? 1, 0, request.path)).text;
  }, [client]);
  const search = useCallback((query: string, limit: number, facets?: SearchFacets) => {
    if (!client) throw new Error("Open a workspace before searching.");
    return client.search(query, limit, facets);
  }, [client]);
  const readSpan = useCallback((documentId: string, path: string) => {
    if (!client) throw new Error("Open a workspace before reading its source.");
    return client.getSourceExcerpt(documentId, 1, 1, 1, path);
  }, [client]);
  const project = useCallback((options: Parameters<ExplorerWorkspaceClient["project"]>[0]) => {
    if (!client) throw new Error("Open a workspace before exploring.");
    return client.project(options);
  }, [client]);
  const compare = useCallback(async (files: File[]) => {
    const snapshot = createClient();
    try {
      return (await snapshot.importWorkspace(files.map(file => ({
        file,
        relativePath: file.webkitRelativePath || file.name
      })))).graph;
    } finally {
      snapshot.close();
    }
  }, [createClient]);

  return {target, active, error, busy, localFiles:localFiles.current, load, read, search, readSpan, project, compare};
}
