import type {
  DerivationLineageDirection,
  CanonicalGraph,
  ProjectionResult,
  SearchFacets,
  SearchResultItem
} from "@denotia/core";
import type { WorkspaceImportInput } from "@denotia/core";
import { GraphLookup } from "@denotia/core";
import type { WireFacets, WorkspaceWorkerMessage, WorkspaceWorkerRequest, WorkspaceWorkerResponse } from "./workspace-worker-types.js";

interface PendingRequest {
  chunks?: Pick<CanonicalGraph,"nodes"|"edges"> & {lookup: GraphLookup};
  resolve: (response: WorkspaceWorkerResponse) => void;
  reject: (error: Error) => void;
}

export class WorkspaceWorkerClient {
  private readonly pending = new Map<string, PendingRequest>();
  private nextRequestId = 0;
  private closed = false;

  constructor(private readonly worker: Worker) {
    worker.addEventListener("message", this.handleMessage);
    worker.addEventListener("error", this.handleError);
  }

  static create(): WorkspaceWorkerClient {
    return new WorkspaceWorkerClient(
      new Worker(new URL("./workspace.worker.ts", import.meta.url), { type: "module" })
    );
  }

  importWorkspace(files: WorkspaceImportInput[], workspaceName?: string) {
    const request: WorkspaceWorkerRequest = {
      requestId: this.createRequestId(),
      type: "IMPORT_WORKSPACE",
      files,
      ...(workspaceName ? { workspaceName } : {})
    };
    return this.send(request).then((response) => {
      if (response.type !== "WORKSPACE_IMPORTED") {
        throw new Error(`Unexpected worker response "${response.type}" for workspace import.`);
      }
      return {graph:response.graph, evidence:response.evidence, skipped:response.skipped};
    });
  }

  search(query: string, limit = 50, facets?: SearchFacets): Promise<SearchResultItem[]> {
    const wire: WireFacets = {};
    for (const [k,v] of [["domain","domains"],["layer","layers"],["kind","kinds"],["profile","profiles"],["documentId","documentIds"],["status","statuses"]] as const) {
      const value = facets?.[k];
      if (value !== undefined) wire[v] = typeof value === "string" ? [value] : [...value];
    }
    const request: WorkspaceWorkerRequest = {
      requestId: this.createRequestId(),
      type: "SEARCH_WORKSPACE",
      query,
      limit, ...(facets ? {facets:wire} : {})
    };
    return this.send(request).then((response) => {
      if (response.type !== "SEARCH_RESULTS") {
        throw new Error(`Unexpected worker response "${response.type}" for search.`);
      }
      return response.results;
    });
  }

  project(options: {
    viewType?: "concept_overview" | "concept_neighborhood" | "domain_map" | "three_layer_mapping" | "derivation_lineage";
    anchorNodeId?: string | null;
    hops?: number;
    includeValueTypes?: boolean;
    direction?: DerivationLineageDirection;
  } = {}): Promise<ProjectionResult> {
    const request: WorkspaceWorkerRequest = {
      requestId: this.createRequestId(),
      type: "COMPUTE_PROJECTION",
      viewType:options.viewType ?? "concept_neighborhood",
      ...(options.anchorNodeId ? {anchorNodeIds:[options.anchorNodeId]} : {}),
      ...(options.hops !== undefined ? {hops:options.hops} : {}),
      ...(options.direction ? {direction:options.direction === "both" ? "end_to_end" : options.direction} : {}),
      ...(options.includeValueTypes !== undefined ? {includeValueTypeNodes:options.includeValueTypes} : {})
    };
    return this.send(request).then((response) => {
      if (response.type !== "PROJECTION_READY") {
        throw new Error(`Unexpected worker response "${response.type}" for projection.`);
      }
      return response.projection;
    });
  }

  getSourceExcerpt(
    documentId: string,
    startLine: number,
    endLine: number,
    contextLines = 5,
    path?: string
  ): Promise<Extract<WorkspaceWorkerResponse, { type: "SOURCE_EXCERPT" }>> {
    const request: WorkspaceWorkerRequest = {
      requestId: this.createRequestId(),
      type: "GET_SOURCE_EXCERPT",
      documentId,
      startLine,
      endLine,
      contextLines, ...(path !== undefined ? {path} : {})
    };
    return this.send(request).then((response) => {
      if (response.type !== "SOURCE_EXCERPT") {
        throw new Error(`Unexpected worker response "${response.type}" for source excerpt.`);
      }
      return response;
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.worker.removeEventListener("message", this.handleMessage);
    this.worker.removeEventListener("error", this.handleError);
    this.worker.terminate();
    for (const pending of this.pending.values()) {
      pending.reject(new Error("Workspace worker was closed before the request completed."));
    }
    this.pending.clear();
  }

  private readonly handleMessage = (event: MessageEvent<WorkspaceWorkerMessage>): void => {
    const data = event.data;
    const pending = this.pending.get(data.requestId);
    if (!pending) return;
    if (data.type === "GRAPH_CHUNK") {
      pending.chunks ??= {nodes:[],edges:[],lookup:new GraphLookup()};
      pending.chunks.nodes.push(...data.nodes);
      pending.chunks.edges.push(...data.edges);
      pending.chunks.lookup.add(data);
      return;
    }
    this.pending.delete(data.requestId);
    if (data.type === "WORKER_ERROR") {
      pending.reject(new Error(data.message));
      return;
    }
    if (data.type === "WORKSPACE_IMPORTED" && pending.chunks) {
      const {nodes,edges,lookup} = pending.chunks;
      Object.assign(data.graph, {nodes,edges});
      lookup.attach(data.graph);
    }
    pending.resolve(data);
  };

  private readonly handleError = (event: ErrorEvent): void => {
    const error = new Error(event.message || "Workspace worker failed.");
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  };

  private createRequestId(): string {
    this.nextRequestId += 1;
    return `workspace-request-${this.nextRequestId}`;
  }

  private send(request: WorkspaceWorkerRequest): Promise<WorkspaceWorkerResponse> {
    if (this.closed) return Promise.reject(new Error("Workspace worker is closed."));
    return new Promise((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(request.requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}
