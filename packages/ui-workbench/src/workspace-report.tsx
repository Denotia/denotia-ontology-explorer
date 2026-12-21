import { useEffect, useState, type ReactElement } from "react";
import type { CanonicalGraph, Diagnostic, SourceLocation } from "@denotia/core";
import { Icon } from "./icons.js";

export function downloadArtifact(name: string, content: string, mime = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([content], {type: `${mime};charset=utf-8`}));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportRows<T extends object>(name: string, rows: readonly T[], columns: readonly (keyof T & string)[], format: "csv" | "json"): void {
  const cell = (value: unknown) => {
    let text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  if (format === "json") downloadArtifact(`${name}.json`, JSON.stringify(rows, null, 2), "application/json");
  else downloadArtifact(`${name}.csv`, [columns.map(cell).join(","), ...rows.map(row => columns.map(c => cell(row[c])).join(","))].join("\r\n"), "text/csv");
}

export type RequestText = (location: {documentId: string; relativePath: string; path: string; startLine: number | null; endLine: number | null}) => Promise<string | null>;

function SourceText({ location, read }: {location: SourceLocation; read: RequestText}): ReactElement {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  return <details onToggle={event => {
    if (event.currentTarget.open && text === null) {
      void read({...location, startLine:location.startLine ?? null, endLine:location.endLine ?? null})
        .then(value => {setText(value ?? "No source text available."); setError("");}, (e: unknown) => setError(String(e)));
    }
  }}>
    <summary>{location.relativePath}:{location.startLine ?? 1}:{location.startColumn ?? 1} · {location.path}</summary>
    {error ? <p role="alert">{error}</p> : <pre>{text ?? "Loading local source…"}</pre>}
  </details>;
}

export function WorkspaceReport({ graph, read }: {graph: CanonicalGraph; read: RequestText}): ReactElement {
  const [severity, setSeverity] = useState("all");
  const [showReport, setShowReport] = useState(false);
  const rows = showReport ? graph.diagnostics.filter(d => severity === "all" || d.severity === severity) : [];
  const columns = ["severity","stage","ruleId","message","remediation","location"] as const satisfies readonly (keyof Diagnostic)[];

  useEffect(() => {
    if (!showReport) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowReport(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showReport]);

  return <>
    <button
      type="button"
      className="ose-rail-btn ose-report-trigger"
      aria-haspopup="dialog"
      aria-expanded={showReport}
      onClick={() => setShowReport(true)}
    >
      <Icon name="diagnostics" />
      <span className="ose-rail-label">Diagnostics &amp; Portability</span>
      <span className="ose-rail-badge" data-testid="diagnostics-count">{graph.diagnostics.length}</span>
    </button>
    {showReport && (
      <div
        className="ose-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Diagnostics & Portability"
        onClick={e => { if (e.target === e.currentTarget) setShowReport(false); }}
      >
        <div className="ose-modal-card ose-report">
          <div className="ose-modal-header">
            <div className="ose-modal-title-group">
              <span className="ose-modal-icon"><Icon name="diagnostics" size={18} /></span>
              <div>
                <h2>Diagnostics &amp; Portability</h2>
                <p className="ose-modal-subtitle">
                  {graph.diagnostics.length} findings · {graph.documents.length} workspace documents
                </p>
              </div>
            </div>
            <button type="button" className="ose-modal-close" aria-label="Close diagnostics" autoFocus onClick={() => setShowReport(false)}>
              <Icon name="close" size={16} />
            </button>
          </div>
          <div className="ose-modal-body">
            <p className="ose-caption">{graph.nodes.filter(n => n.kind === "semantic_gap").length} declared semantic gaps · {graph.diagnostics.filter(d => d.ruleId === "SM_OPAQUE_EXPRESSION").length} opaque expression diagnostics · {graph.nodes.filter(n => n.nonportableExtensions?.length).length} declarations with nonportable extensions · {graph.diagnostics.filter(d => d.ruleId === "SCH_DEPRECATED_EMBEDDED_MAPPING").length} deprecated embedded mapping diagnostics.</p>
            <div className="ose-modal-toolbar">
              <label className="ose-label">Severity{" "}
                <select value={severity} onChange={event => setSeverity(event.currentTarget.value)}>
                  {["all","fatal","error","warning","info"].map(s => <option key={s}>{s}</option>)}
                </select>
              </label>
              <div className="ose-modal-toolbar-actions">
                <button type="button" className="ose-btn-secondary" onClick={() => exportRows("diagnostics", rows, columns, "csv")}>Export diagnostics CSV</button>
                <button type="button" className="ose-btn-secondary" onClick={() => exportRows("diagnostics", rows, columns, "json")}>Export diagnostics JSON</button>
              </div>
            </div>
            {rows.length ? <ul className="ose-report-list">{rows.map((d,i) => <li key={`${d.ruleId}:${i}`}>
              <strong>{d.severity} · {d.ruleId}</strong>: {d.message} {d.remediation && <p>{d.remediation}</p>}
              <SourceText location={d.location} read={read}/>
            </li>)}</ul> : <p>No diagnostics match this filter.</p>}
            <h3>Imported documents and original source</h3>
            <ul className="ose-report-list">{graph.documents.map(doc => <li key={doc.id}><strong>{doc.detectedKind}</strong> · {doc.byteLength} bytes · SHA-256 <code>{doc.sha256}</code>
              <SourceText read={read} location={{origin:"source",documentId:doc.id,relativePath:doc.relativePath,path:"/"}}/>
            </li>)}</ul>
          </div>
        </div>
      </div>
    )}
  </>;
}
