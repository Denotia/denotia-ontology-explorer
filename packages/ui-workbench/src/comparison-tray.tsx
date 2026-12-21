import { useMemo, useState, type ReactElement } from "react";
import {
  compareConcepts, formatProvenanceLabel,
  type CanonicalGraph, type ComparisonEvidence
} from "@denotia/core";
import { comparisonPermalink } from "./comparison-link.js";

/** Snapshot identity also distinguishes two unrelated local imports both named workspace:local. */
export function comparisonWorkspaceKey(graph: CanonicalGraph): string {
  return JSON.stringify([graph.workspaceId, graph.documents.map(d => d.sha256).sort()]);
}

function readPins(key: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? [...new Set(stored.filter((id): id is string => typeof id === "string"))].slice(0, 4) : [];
  } catch {
    // Missing storage (including SSR), malformed JSON, or storage disabled in private mode.
    return [];
  }
}

export function ComparisonSources({ evidence, label = "Sources" }: {
  evidence: readonly ComparisonEvidence[];
  label?: string;
}): ReactElement {
  return <details>
    <summary>{label} ({evidence.length})</summary>
    <ul>{evidence.map(({ id, provenance, itemType }) =>
      <li key={`${itemType}:${id}`}>
        <code>{formatProvenanceLabel(provenance)}</code>
        {provenance.origin === "source" && <> · <code>{provenance.path}</code></>}
        {" · "}{itemType} <code>{id}</code>
      </li>)}</ul>
  </details>;
}

interface TrayProps {
  graph: CanonicalGraph;
  initialIds?: string[] | null;
  href?: string;
}

function Tray({ graph, storageKey, initialIds, href }: TrayProps & { storageKey: string }): ReactElement {
  const [ids, setIds] = useState(() => initialIds ?? readPins(storageKey));
  const [candidate, setCandidate] = useState("");
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const concepts = useMemo(() => graph.nodes.filter(n => n.kind === "concept")
    .sort((a, b) => (a.qualifiedName ?? a.label).localeCompare(b.qualifiedName ?? b.label) || a.id.localeCompare(b.id)), [graph]);
  const comparison = useMemo(() => compareConcepts(graph, ids), [graph, ids]);
  const selected = comparison.concepts.map(c => c.id);
  const options = concepts.filter(c => !selected.includes(c.id));
  const value = options.some(n => n.id === candidate) ? candidate : options[0]?.id ?? "";
  const link = comparisonPermalink(href ?? "", selected);
  const save = (next: string[]) => {
    setIds(next);
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
      setStorageUnavailable(false);
    } catch { setStorageUnavailable(true); }
  };
  return <section aria-label="Four-concept comparison tray">
    <h3>Pinned concepts</h3>
    <p>Pin up to four concepts from vA. Only their IDs are saved in this browser.</p>
    <div className="ose-compare-controls">
      <label>Concept to pin <select value={value} onChange={event => setCandidate(event.target.value)} disabled={selected.length >= 4 || !options.length}>
        {!options.length && <option value="">No more concepts available</option>}
        {options.map(n => <option key={n.id} value={n.id}>{n.qualifiedName ?? n.label}</option>)}
      </select></label>
      <button type="button" disabled={!value || selected.length >= 4} onClick={() => save([...selected, value])}>Pin concept</button>
      <span role="status">{selected.length} of 4 pinned</span>
    </div>
    {storageUnavailable && <p role="status">Browser storage is unavailable. These pins will not survive a reload.</p>}
    {comparison.concepts.length > 0 && <>
      {link && <p><a href={link}>Open a link to these pinned concepts</a></p>}
      <ul className="ose-compare-pins">{comparison.concepts.map(n =>
        <li key={n.id}><button type="button" onClick={() => save(selected.filter(id => id !== n.id))}>
          Unpin {n.qualifiedName ?? n.label}
        </button><div>{n.layer} · {n.conceptType ?? "Concept type not declared"}
          {n.domainId && <> · {n.domainId}</>}
          {typeof n.attributes?.["ontologyName"] === "string" && <> · {n.attributes["ontologyName"]}</>}
        </div></li>)}</ul>
      <div className="ose-compare-scroll" role="region" aria-label="Concept comparison table" tabIndex={0}>
        <table>
          <caption>Pinned concepts side by side</caption>
          <thead><tr><th scope="col">Aspect</th>{comparison.concepts.map(c =>
            <th key={c.id} scope="col">{c.qualifiedName ?? c.label}</th>)}</tr></thead>
          <tbody>{comparison.rows.map(row => {
            const comparable = row.aspect === "identifiers" || row.aspect === "constraints";
            const differs = comparable && new Set(row.cells.map(cell => JSON.stringify(cell.entries.map(e => e.text)))).size > 1;
            // Compare actual parent IDs, not matching labels or localized definitions.
            const parents = row.aspect === "supertypes" && row.cells.length > 1
              ? row.cells.map(cell => new Set(cell.entries.flatMap(e => e.evidence.filter(p => p.itemType === "node").map(p => p.id)))) : [];
            return <tr key={row.aspect}>
            <th scope="row">{row.title}{differs && <small className="ose-compare-note">Different declarations</small>}</th>
            {row.cells.map(cell => <td key={cell.conceptId}>
              {cell.entries.length ? cell.entries.map(entry => <div key={entry.text} className="ose-compare-entry">
                {entry.text}
                {parents.length > 0 && entry.evidence.some(p => p.itemType === "node" && parents.every(set => set.has(p.id))) &&
                  <small className="ose-compare-note">Shared supertype</small>}
                <ComparisonSources evidence={entry.evidence} />
              </div>) : "Not declared"}
            </td>)}
          </tr>; })}</tbody>
        </table>
      </div>
    </>}
  </section>;
}

/** May also be mounted independently by a shell. Pins are scoped to this workspace snapshot. */
export function ConceptComparisonTray({ graph, ...rest }: TrayProps): ReactElement {
  const key = useMemo(() => `ossie:comparison-pins:v1:${comparisonWorkspaceKey(graph)}`, [graph]);
  return <Tray key={key} graph={graph} storageKey={key} {...rest} />;
}
