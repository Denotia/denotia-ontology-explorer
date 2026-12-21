import {
  buildCanonicalGraph,
  canonicalizeParsedDocuments,
  createSearchIndex,
  orderedDocumentInputs,
  restoreParsedDocument,
  enrichCompanionEvidence,
  normalizeWorkspaceInputs,
  projectConceptNeighborhood,
  projectConceptOverview,
  projectDerivationLineage,
  projectDomainMap,
  projectThreeLayerMapping,
  searchCanonicalGraph,
  type BuildCanonicalGraphOptions, type CanonicalGraph, type ParsedDocumentData, type ParsedSourceDocument, type WorkspaceFileInput, type WorkspaceSkippedFile
} from "@denotia/core";
import type {
  WorkspaceWorkerRequest,
  WorkspaceWorkerResponse
} from "./workspace-worker-types.js";

let activeGraph: CanonicalGraph | null = null;
let sourceTextByDocumentId = new Map<string, ParsedSourceDocument>();

async function buildWorkspace(files:WorkspaceFileInput[], options:BuildCanonicalGraphOptions) {
  const count = Math.min(4, navigator.hardwareConcurrency || 1, files.length);
  if (count < 2 || files.reduce((n,f) => n + f.text.length,0) < 1024*1024) return buildCanonicalGraph(files,options);
  const inputs = orderedDocumentInputs(files);
  const lanes = Array.from({length:count}, () => ({bytes:0, jobs:[] as typeof inputs}));
  for (const f of [...inputs].sort((a,b) => b.text.length - a.text.length)) {
    const lane = lanes.reduce((a,b) => a.bytes <= b.bytes ? a : b);
    lane.bytes += f.text.length;
    lane.jobs.push(f);
  }
  const workers: Worker[] = [];
  try {
    const batches = await Promise.all(lanes.map(lane => new Promise<ParsedDocumentData[]>((resolve,reject) => {
      const parser = new Worker(new URL("./document-parser.worker.ts",import.meta.url), {type:"module"});
      workers.push(parser);
      parser.onmessage = (e:MessageEvent<ParsedDocumentData[]>) => resolve(e.data);
      parser.onerror = event => reject(new Error(event.message || "Document parser failed."));
      parser.onmessageerror = () => reject(new Error("Cannot read document parser result."));
      parser.postMessage(lane.jobs);
    })));
    const parsed = new Map(batches.flat().map(d => [d.documentId,restoreParsedDocument(d)]));
    return canonicalizeParsedDocuments(inputs.map(f => parsed.get(f.documentId)!), options);
  } finally { workers.forEach(worker => worker.terminate()); }
}

async function handleRequest(request: WorkspaceWorkerRequest): Promise<WorkspaceWorkerResponse> {
  switch (request.type) {
    case "IMPORT_WORKSPACE": {
      if (request.files.length === 0) {
        throw new Error("Choose at least one YAML or JSON workspace file.");
      }

      const skipped: WorkspaceSkippedFile[] = [];
      const files = await normalizeWorkspaceInputs(request.files, {
        caseInsensitivePaths: navigator.platform.toLowerCase().startsWith("win"),
        onSkipped: file => skipped.push(file)
      });
      if (files.length === 0) {
        throw new Error(`No YAML or JSON files found to import (${skipped.length} unsupported file(s) skipped).`);
      }
      const nextSourceTextByDocumentId = new Map<string, ParsedSourceDocument>();
      const start = performance.now();
      const graph = await buildWorkspace(files, {
        ...(request.workspaceName ? { workspaceId: `workspace:${request.workspaceName}` } : {}),
        retainParsedDocument: doc => nextSourceTextByDocumentId.set(doc.documentId, doc)
      });
      if (!request.workspaceName) {
        const identity = JSON.stringify(graph.documents.map(d => [d.relativePath, d.sha256]));
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity)));
        graph.workspaceId = `workspace:local-${Array.from(hash, b => b.toString(16).padStart(2, "0")).join("")}`;
      }
      performance.measure("workspace:canonicalize", {start});
      const indexStart = performance.now();
      createSearchIndex(graph);
      performance.measure("workspace:index", {start:indexStart});
      activeGraph = graph;
      sourceTextByDocumentId = nextSourceTextByDocumentId;
      return { requestId: request.requestId, type: "WORKSPACE_IMPORTED", graph, evidence: enrichCompanionEvidence(graph, nextSourceTextByDocumentId), skipped };
    }
    case "SEARCH_WORKSPACE": {
      if (!activeGraph) throw new Error("Import a workspace before searching.");
      const f = request.facets;
      const facets = f && {
        ...(f.domains && {domain:f.domains}), ...(f.layers && {layer:f.layers}), ...(f.kinds && {kind:f.kinds}),
        ...(f.documentIds && {documentId:f.documentIds}), ...(f.statuses && {status:f.statuses}),
        ...(f.profiles || f.profileId ? {profile:f.profiles ?? [f.profileId!]} : {})
      };
      return {
        requestId: request.requestId,
        type: "SEARCH_RESULTS",
        results: searchCanonicalGraph(activeGraph, request.query, request.limit ?? 50, facets)
      };
    }
    case "COMPUTE_PROJECTION": {
      if (!activeGraph) throw new Error("Import a workspace before requesting a projection.");
      const projection =
        request.viewType === "concept_overview" ? projectConceptOverview(activeGraph) : request.viewType === "domain_map"
          ? projectDomainMap(activeGraph)
          : request.viewType === "three_layer_mapping"
            ? projectThreeLayerMapping(activeGraph)
            : request.viewType === "derivation_lineage"
              ? projectDerivationLineage(activeGraph, {
                  ...(request.direction ? {direction:request.direction === "end_to_end" ? "both" : request.direction} : {}),
                  ...(request.hops ? {maxHops:request.hops} : {}),
                  anchorNodeId:request.anchorNodeIds?.[0] ?? null
                })
              : projectConceptNeighborhood(activeGraph, {
                  anchorNodeId:request.anchorNodeIds?.[0] ?? null,
                  ...(request.hops !== undefined ? { hops: request.hops } : {}),
                  ...(request.includeValueTypeNodes !== undefined
                    ? { includeValueTypes: request.includeValueTypeNodes }
                    : {})
                });
      return {
        requestId: request.requestId,
        type: "PROJECTION_READY",
        projection
      };
    }
    case "GET_SOURCE_EXCERPT": {
      const source = sourceTextByDocumentId.get(request.documentId);
      if (!source) throw new Error(`No imported source document "${request.documentId}" exists.`);
      const lines = source.text.split(/\r\n|\n|\r/);
      const loc = request.path !== undefined ? source.locatePointer(request.path) : undefined;
      if (request.path === "/") {
        return {requestId:request.requestId, type:"SOURCE_EXCERPT", relativePath:source.relativePath, documentId:source.documentId,
          startLine:1, endLine:lines.length, startColumn:1, endColumn:null, highlightStart:1, highlightEnd:lines.length, text:source.text};
      }
      const contextLines = Math.max(0, Math.min(request.contextLines ?? 0, 100));
      const requestedStart = Math.min(lines.length, Math.max(1, loc?.startLine ?? request.startLine ?? 1));
      const requestedEnd = Math.max(requestedStart, loc?.endLine ?? request.endLine ?? requestedStart);
      const startLine = Math.max(1, requestedStart - contextLines);
      const endLine = Math.min(lines.length, requestedEnd + contextLines);
      return {
        requestId: request.requestId,
        type: "SOURCE_EXCERPT",
        documentId: request.documentId,
        relativePath: source.relativePath,
        startLine,
        endLine,
        startColumn: loc?.startColumn ?? 1,
        endColumn: loc?.endColumn ?? null,
        highlightStart: requestedStart,
        highlightEnd: Math.min(requestedEnd, lines.length),
        text: lines.slice(startLine - 1, endLine).join("\n")
      };
    }
  }
}

self.addEventListener("message", (event: MessageEvent<WorkspaceWorkerRequest>) => {
  void handleRequest(event.data)
    .then((response) => {
      if (response.type !== "WORKSPACE_IMPORTED" || response.graph.edges.length + response.graph.nodes.length < 4000) {
        self.postMessage(response);
        return;
      }
      const {nodes,edges,...header} = response.graph;
      for (let i=0;i<Math.max(nodes.length,edges.length);i+=512) {
        self.postMessage({type:"GRAPH_CHUNK",requestId:response.requestId,nodes:nodes.slice(i,i+512),edges:edges.slice(i,i+512)});
      }
      self.postMessage({...response,graph:{...header,nodes:[],edges:[]}});
    })
    .catch((error: unknown) => {
      self.postMessage({
        requestId: event.data.requestId,
        type: "WORKER_ERROR",
        message: error instanceof Error ? error.message : String(error)
      } satisfies WorkspaceWorkerResponse);
    });
});
