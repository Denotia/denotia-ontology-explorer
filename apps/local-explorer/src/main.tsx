import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { ExplorerWorkbenchShell, useExplorerNavigation, useExplorerWorkspace } from "@denotia/ui-workbench";
import { BUNDLED_SAMPLE_WORKSPACES as samples } from "./generated-samples.js";
import { WorkspaceImportControls } from "./workspace-import-controls.js";
import { ImportSummaryPanel } from "./import-summary-panel.js";
import { summarizeImport } from "./import-summary.js";
import { WorkspaceWorkerClient } from "./workers/workspace-worker-client.js";
import "./styles.css";

export function sanitizeBrandHomeUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  if (!parsed.hostname) return null;
  return parsed.toString();
}

function LocalExplorerApp() {
  const nav = useExplorerNavigation();
  const {target, active, error, busy, localFiles, load, read, search, readSpan, project, compare} =
    useExplorerWorkspace(nav, samples, WorkspaceWorkerClient.create,
      "This link refers to local files. Import the same workspace to restore the saved view.");
  const summary = useMemo(() => active ? summarizeImport(active.graph, active.skipped) : null, [active]);
  const brandHomeUrl = sanitizeBrandHomeUrl(import.meta.env.VITE_BRAND_HOME_URL);
  const brandHomeLabel = (import.meta.env.VITE_BRAND_HOME_LABEL ?? "").trim() || "← Back";

  const sidebarActions = <>
    <WorkspaceImportControls busy={busy} error={error} onImport={files => void load(files, null)}/>
    <ImportSummaryPanel summary={summary} importId={active?.key ?? null}/>
  </>;

  return active && active.key === target ? <ExplorerWorkbenchShell key={active.key} samples={samples} canonicalGraph={active.graph} companionEvidence={active.evidence}
      activeSampleId={active.key} {...(localFiles.has(active.key) ? {externalWorkspaceLabel:"Imported workspace"} : {})}
      onSelectSample={workspace => nav.updateRoute({workspace, screen:"concept", nodeId:null, profile:null, query:"", facets:{}, viewpoint:null})}
      onRequestSourceExcerpt={read} onReadSourceSpan={readSpan} onSearch={search} onRequestProjection={project} onImportComparison={compare} workspaceBusy={busy}
      backLink={brandHomeUrl ? {href:brandHomeUrl, label:brandHomeLabel} : null}
      sidebarActions={sidebarActions}/>
    : <div className="ose-start-screen"><main className="ose-start">
      {brandHomeUrl !== null && (
        <a className="ose-back-link" href={brandHomeUrl} rel="noopener noreferrer">{brandHomeLabel}</a>
      )}
      <h1>Denotia Ontology Explorer</h1>
      <p role="status" className="ose-caption">{busy ? "Opening local workspace…" : "Open a bundled sample for the fastest start, or import your own workspace."}</p>
      {samples.length > 0 && (
        <section className="ose-start-samples" aria-label="Bundled workspace choices">
          <h2>Start with a bundled example</h2>
          <div className="ose-start-sample-list">
            {samples.slice(0, 3).map((sample, index) => (
              <button
                type="button"
                className="ose-start-sample"
                data-recommended={index === 0 ? "true" : undefined}
                key={sample.id}
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => nav.updateRoute({workspace:sample.id,nodeId:null,screen:"concept"})}
              >
                {index === 0 && <span className="ose-start-sample-recommended">Recommended</span>}
                <strong>{sample.title}</strong>
                <span>{sample.summary}</span>
                <span className="ose-start-sample-action">{busy ? "Opening…" : "Open workspace"}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="ose-start-actions">
        <div className="ose-start-import">{sidebarActions}</div>
      </div>
    </main></div>;
}

if (typeof document !== "undefined") {
  const root = document.getElementById("root");
  if (root) {
    createRoot(root).render(<StrictMode><LocalExplorerApp/></StrictMode>);
  }
}
