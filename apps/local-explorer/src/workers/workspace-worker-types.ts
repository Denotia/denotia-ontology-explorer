import type {
  CanonicalGraph,
  CompanionEnrichment,
  ProjectionResult,
  SearchResultItem,
  WorkspaceImportInput,
  WorkspaceSkippedFile
} from "@denotia/core";

export interface WireFacets {
  domains?: string[];
  layers?: string[];
  kinds?: string[];
  profiles?: string[];
  profileId?: string | null;
  documentIds?: string[];
  statuses?: string[];
}

export type WorkspaceWorkerRequest =
  | {
      requestId: string;
      type: "IMPORT_WORKSPACE";
      files: WorkspaceImportInput[];
      workspaceName?: string;
    }
  | {
      requestId: string;
      type: "SEARCH_WORKSPACE";
      query: string;
      limit?: number;
      facets?: WireFacets;
    }
  | {
      requestId: string;
      type: "COMPUTE_PROJECTION";
      viewType: "concept_overview" | "concept_neighborhood" | "domain_map" | "three_layer_mapping" | "derivation_lineage";
      anchorNodeIds?: string[];
      hops?: number;
      includeValueTypeNodes?: boolean;
      direction?: "upstream" | "downstream" | "end_to_end";
    }
  | {
      requestId: string;
      type: "GET_SOURCE_EXCERPT";
      documentId: string;
      path?: string;
      startLine?: number;
      endLine?: number;
      contextLines?: number;
    };

export type WorkspaceWorkerResponse =
  | { requestId: string; type: "WORKSPACE_IMPORTED"; graph: CanonicalGraph; evidence: CompanionEnrichment; skipped: WorkspaceSkippedFile[] }
  | { requestId: string; type: "SEARCH_RESULTS"; results: SearchResultItem[] }
  | { requestId: string; type: "PROJECTION_READY"; projection: ProjectionResult }
  | {
      requestId: string;
      type: "SOURCE_EXCERPT";
      documentId: string;
      relativePath: string;
      startLine: number;
      endLine: number;
      text: string;
      startColumn: number;
      endColumn: number | null;
      highlightStart: number;
      highlightEnd: number;
    }
  | { requestId: string; type: "WORKER_ERROR"; message: string };

export type WorkspaceWorkerMessage = WorkspaceWorkerResponse | {
  requestId: string; type:"GRAPH_CHUNK"; nodes:CanonicalGraph["nodes"]; edges:CanonicalGraph["edges"];
};
