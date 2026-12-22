import { useMemo, useState, useSyncExternalStore, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import {
  createDiffEvidenceLookup, diffWorkspaces, formatProvenanceLabel,
  type CanonicalGraph, type ComparisonEvidence, type SemanticImpactClass
} from "@denotia/core";
import { ComparisonSwimlanes } from "./comparison-swimlanes.js";
import { ViewModeToggle } from "./view-mode-toggle.js";
import type { ExplorerRoute } from "./navigation.js";
import { comparisonWorkspaceKey, ConceptComparisonTray } from "./comparison-tray.js";
import { linkedComparisonIds } from "./comparison-link.js";
import "./comparison-panel.css";

export { ConceptComparisonTray };
export interface ComparisonPanelProps {
  /** Active workspace, always vA. Never replaced by an import in this panel. */
  readonly graph: CanonicalGraph;
  /** Import the independently selected files/folder/ZIP in a separate local worker. */
  readonly onImportComparison: (files: File[]) => Promise<CanonicalGraph>;
  readonly externalHeadGraph?: CanonicalGraph | null | undefined;
  readonly externalHeadLabel?: string | undefined;
  readonly extraControls?: ReactNode;
}

type HeadState = { state: "empty" | "loading" } | { state: "error"; message: string } |
  { state: "ready"; graph: CanonicalGraph };
const impacts = { breaking: "Breaking", additive: "Additive", editorial: "Editorial" } as const;
const pageSize = 50;

function evidenceIndex(graph: CanonicalGraph) {
  return {
    subjects: createDiffEvidenceLookup(graph),
    nodes: new Map(graph.nodes.map(n => [n.id, n])),
    edges: new Map(graph.edges.map(e => [e.id, e]))
  };
}
function SideEvidence({ index, target, side }: {
  index: ReturnType<typeof evidenceIndex>; target: string; side: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const entries = index.subjects.get(target) ?? [];
  const first = entries[0];
  if (!first) return <>Not present in {side}</>;
  const ir = (entry: ComparisonEvidence) => (entry.itemType === "node" ? index.nodes : index.edges).get(entry.id);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{side} · {formatProvenanceLabel(first.provenance)}</summary>
    {open && <ul>{entries.map(e => <li key={`${e.itemType}:${e.id}`}>
      <code>{formatProvenanceLabel(e.provenance)}</code>
      {e.provenance.origin === "source" && <> · <code>{e.provenance.path}</code></>}
      <details>
        <summary>Canonical IR · {e.id}</summary>
        <pre>{JSON.stringify(ir(e), null, 2)}</pre>
      </details>
    </li>)}</ul>}
  </details>;
}

function Changes({ base, head }: { base: CanonicalGraph; head: CanonicalGraph }): ReactElement {
  const report = useMemo(() => diffWorkspaces(base, head), [base, head]);
  const baseEvidence = useMemo(() => evidenceIndex(base), [base]);
  const headEvidence = useMemo(() => evidenceIndex(head), [head]);
  const [filter, setFilter] = useState<"all" | SemanticImpactClass>("all");
  const [page, setPage] = useState(0);
  const changes = filter === "all" ? report.changes : report.changes.filter(c => c.impactClass === filter);
  const totals = { breaking: 0, additive: 0, editorial: 0 };
  for (const change of report.changes) totals[change.impactClass]++;
  return <>
    <p>vA: <code>{report.baseWorkspaceId}</code> → vB: <code>{report.headWorkspaceId}</code></p>
    <p role="status">{totals.breaking} breaking · {totals.additive} additive · {totals.editorial} editorial</p>
    {report.changes.length === 0 ? <p>No semantic changes detected.</p> : <>
      <label>Change class <select value={filter} onChange={event => {
        const value = event.target.value;
        if (value === "all" || value === "breaking" || value === "additive" || value === "editorial") {
          setFilter(value); setPage(0);
        }
      }}>
        <option value="all">All changes</option>
        {Object.entries(impacts).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      {changes.length ? <div className="ose-compare-scroll" role="region" aria-label="Workspace changes table" tabIndex={0}>
        <table><caption>Semantic changes from vA to vB</caption>
          <thead><tr>{["Class", "Change", "Declaration", "Base evidence (vA)", "Comparison evidence (vB)"].map(t =>
            <th key={t} scope="col">{t}</th>)}</tr></thead>
          <tbody>{changes.slice(page * pageSize, (page + 1) * pageSize).map(c => <tr key={c.changeId}>
            <td>{impacts[c.impactClass]}</td>
            <td>{c.operation.replaceAll("_", " ")} · {c.kind}</td><th scope="row">{c.summary}</th>
            <td><SideEvidence index={baseEvidence} target={c.targetId} side="vA" /></td>
            <td><SideEvidence index={headEvidence} target={c.targetId} side="vB" /></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No changes in this class.</p>}
      {changes.length > pageSize && <div className="ose-compare-controls">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous changes</button>
        <span>Page {page + 1} of {Math.ceil(changes.length / pageSize)}</span>
        <button type="button" disabled={(page + 1) * pageSize >= changes.length} onClick={() => setPage(page + 1)}>Next changes</button>
      </div>}
    </>}
  </>;
}

function WorkspaceDiff({
  graph,
  onImportComparison,
  externalHeadGraph,
  externalHeadLabel,
  extraControls
}: ComparisonPanelProps): ReactElement {
  const [head, setHead] = useState<HeadState>({ state: "empty" });
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    setHead({ state: "loading" });
    try { setHead({ state: "ready", graph: await onImportComparison(files) }); }
    catch (error) { setHead({ state: "error", message: error instanceof Error ? error.message : String(error) }); }
  };
  const usingLocal = head.state !== "empty";
  const ready = usingLocal ? (head.state === "ready" ? head.graph : null) : (externalHeadGraph ?? null);
  const fatal = (g: CanonicalGraph) => g.diagnostics.some(d => d.severity === "fatal");
  const partial = (g: CanonicalGraph) => g.diagnostics.some(d => d.severity === "error");
  return <section aria-label="Semantic workspace diff">
    <h3>Semantic workspace diff (vA → vB)</h3>
    <p>Base workspace (vA): <code>{graph.workspaceId}</code>. Import another local snapshot as vB. Neither workspace is modified.</p>
    {extraControls}
    <fieldset disabled={head.state === "loading"} className="ose-compare-import">
      <legend>Import comparison workspace</legend>
      <label>Comparison files or ZIP (vB) <input type="file" multiple accept=".yaml,.yml,.json,.zip" onChange={choose} /></label>
      <label>Comparison folder (vB) <input type="file" multiple {...{ webkitdirectory: "" }} onChange={choose} /></label>
    </fieldset>
    {!usingLocal && ready && externalHeadLabel && <p role="note">Comparison target (vB): {externalHeadLabel}</p>}
    {head.state === "loading" && <p role="status">Importing comparison workspace locally…</p>}
    {head.state === "error" && <p role="alert">Comparison import failed: {head.message}</p>}
    {ready && (fatal(graph) || fatal(ready) ? <p role="alert">Comparison unavailable: a snapshot has fatal import diagnostics.</p> : <>
      {(partial(graph) || partial(ready)) && <p role="note">A snapshot has import errors. Changes below compare only its available canonical declarations.</p>}
      <Changes base={graph} head={ready} />
    </>)}
    {head.state === "ready" && <button type="button" onClick={() => setHead({ state: "empty" })}>Clear comparison workspace</button>}
  </section>;
}

const screens = ["Swimlanes", "Concept tray", "Workspace diff"] as const;
function Panel(props: ComparisonPanelProps & { href: string; initialIds: string[] | null }): ReactElement {
  const [screen, setScreen] = useState<typeof screens[number]>(
    props.initialIds ? "Concept tray" : props.externalHeadGraph ? "Workspace diff" : "Swimlanes"
  );
  const [mode, setMode] = useState<ExplorerRoute["view"]>("graph");
  const [trayMounted, setTrayMounted] = useState(!!props.initialIds);
  const [diffMounted, setDiffMounted] = useState(!!props.externalHeadGraph);
  const [prevExternalHead, setPrevExternalHead] = useState(props.externalHeadGraph);
  if (props.externalHeadGraph !== prevExternalHead) {
    setPrevExternalHead(props.externalHeadGraph);
    if (props.externalHeadGraph) {
      setDiffMounted(true);
      setScreen("Workspace diff");
    }
  }
  return <section className="ose-comparison" aria-label="Workspace comparison">
    <div className="ose-compare-controls">
      <div role="group" aria-label="Comparison views">
        {screens.map(s => <button key={s} type="button" aria-pressed={screen === s} onClick={() => {
          if (s === "Workspace diff") setDiffMounted(true);
          if (s === "Concept tray") setTrayMounted(true);
          setScreen(s);
        }}>{s}</button>)}
      </div>
      {screen === "Swimlanes" && <ViewModeToggle view={mode} onChange={setMode}/>}
    </div>
    {screen === "Swimlanes" && <ComparisonSwimlanes graph={props.graph} mode={mode}/>}
    {trayMounted && <div hidden={screen !== "Concept tray"}>
      <ConceptComparisonTray graph={props.graph} initialIds={props.initialIds} href={props.href} />
    </div>}
    {diffMounted && <div hidden={screen !== "Workspace diff"}><WorkspaceDiff {...props} /></div>}
  </section>;
}

function subscribeToLocation(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener("hashchange", notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("hashchange", notify);
  };
}
export function ComparisonPanel(props: ComparisonPanelProps): ReactElement {
  // Reset transient vB and its pending request when vA changes; old completions
  // belong to the unmounted panel, even if a different local import reused its name.
  const key = useMemo(() => comparisonWorkspaceKey(props.graph), [props.graph]);
  const href = useSyncExternalStore(subscribeToLocation, () => window.location.href, () => "");
  const ids = useMemo(() => linkedComparisonIds(href), [href]);
  return <Panel key={JSON.stringify([key, ids])} {...props} href={href} initialIds={ids} />;
}
