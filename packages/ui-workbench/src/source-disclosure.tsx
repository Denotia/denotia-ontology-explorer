import { useMemo, useRef, useState, type ReactElement } from "react";
import { formatProvenanceLabel, type CanonicalGraph, type CanonicalNode, type Provenance } from "@denotia/core";

export interface SourceExcerptRequest {
  readonly documentId: string;
  readonly relativePath: string;
  readonly path: string;
  readonly startLine: number | null;
  readonly endLine: number | null;
}

type ReadExcerpt = (request: SourceExcerptRequest) => Promise<string | null>;

const documentsByGraph = new WeakMap<CanonicalGraph, Map<string, CanonicalGraph["documents"][number]>>();

function documentFor(graph: CanonicalGraph, documentId: string) {
  let documents = documentsByGraph.get(graph);
  if (!documents) {
    documents = new Map(graph.documents.map((document) => [document.id, document]));
    documentsByGraph.set(graph, documents);
  }
  return documents.get(documentId);
}

export function sourceDisclosureKey(graph: CanonicalGraph, node: CanonicalNode): string {
  const documentId = node.provenance.origin === "source" ? node.provenance.documentId : null;
  const document = documentId ? documentFor(graph, documentId) : undefined;
  return `${graph.workspaceId}:${node.id}:${document?.sha256 ?? node.provenance.origin}`;
}

export function SourceDisclosure({
  graph,
  provenance,
  label = "Source provenance",
  onRequestSourceExcerpt
}: {
  readonly graph: CanonicalGraph;
  readonly provenance: Provenance;
  readonly label?: string;
  readonly onRequestSourceExcerpt?: ReadExcerpt | undefined;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [loadedExcerpt, setLoadedExcerpt] = useState<string | null>(null);
  const [requestState, setRequestState] = useState<"idle" | "loading" | "loaded" | "error">("idle");
  const requestStarted = useRef(false);
  const document = provenance.origin === "source" ? documentFor(graph, provenance.documentId) : undefined;
  const sourceLines = useMemo(
    () => isOpen && document?.exactText !== undefined ? document.exactText.split(/\r?\n/) : [],
    [document, isOpen]
  );
  const start = provenance.origin === "source" ? provenance.startLine ?? null : null;
  const end = provenance.origin === "source" ? provenance.endLine ?? start : null;
  const request: SourceExcerptRequest | null = provenance.origin === "source" ? {
    documentId: provenance.documentId,
    relativePath: provenance.relativePath,
    path: provenance.path,
    startLine: start,
    endLine: end
  } : null;
  const excerpt: { number: number; text: string }[] = [];
  if (start !== null) {
    for (let number = start; number <= Math.min(end ?? start, start + 7, sourceLines.length); number++) {
      const text = sourceLines[number - 1];
      if (text !== undefined) excerpt.push({ number, text });
    }
  }
  const handleToggle = (open: boolean): void => {
    setIsOpen(open);
    if (!open || document?.exactText !== undefined || !request || !onRequestSourceExcerpt || requestStarted.current) return;
    requestStarted.current = true;
    setRequestState("loading");
    void Promise.resolve().then(() => onRequestSourceExcerpt(request)).then(
      (text) => {
        setLoadedExcerpt(text);
        setRequestState("loaded");
      },
      () => {
        requestStarted.current = false;
        setRequestState("error");
      }
    );
  };

  if (provenance.origin === "builtin") {
    return <details><summary>{label} · builtin ({provenance.specRef})</summary><p>Declared by the referenced Ossie specification.</p></details>;
  }

  return (
    <details className="ose-source-disclosure" onToggle={(event) => handleToggle(event.currentTarget.open)}>
      <summary>{label} · {formatProvenanceLabel(provenance)}</summary>
      <p>
        <strong>Document:</strong> {document?.name ?? provenance.relativePath}
        <br/><strong>Relative path:</strong> <code>{provenance.relativePath}</code>
        <br/><strong>YAML/JSON path:</strong> <code>{provenance.path}</code>
        {start !== null && <><br/><strong>Line/column:</strong> {start}:{provenance.startColumn ?? 1}
          {end !== null && end !== start ? `–${end}:${provenance.endColumn ?? 1}` : ""}</>}
      </p>
      {excerpt.length > 0 ? (
        <pre className="ose-source-excerpt"><code>{excerpt.map((line) => (
          <span key={line.number} data-source-line={line.number}>{line.number}: {line.text}{"\n"}</span>
        ))}</code></pre>
      ) : requestState === "loading" ? (
        <p>Loading source excerpt…</p>
      ) : requestState === "error" ? (
        <p>The source excerpt could not be loaded.</p>
      ) : requestState === "loaded" && loadedExcerpt ? (
        <pre className="ose-source-excerpt"><code>{loadedExcerpt}</code></pre>
      ) : requestState === "loaded" ? (
        <p>No source excerpt was returned.</p>
      ) : document?.exactText !== undefined ? (
        <p>Exact document text is available, but this declaration has no source line excerpt.</p>
      ) : onRequestSourceExcerpt ? (
        <p>Open this disclosure to request a read-only source excerpt.</p>
      ) : (
        <p>Exact source text is not retained in this graph document.</p>
      )}
    </details>
  );
}
