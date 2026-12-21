import { useId, useMemo, useState, type ReactElement } from "react";
import { projectSwimlanes, selectSwimlaneThread, type CanonicalGraph, type SwimlaneProjection } from "@denotia/core";
import type { ExplorerRoute } from "./navigation.js";

const column = 230, header = 64, row = 56;
type Point = { x: number; y: number };

// Coordinates express lane and display order only. The canonical edge supplies both endpoints.
function connector(from: Point, to: Point): string {
  if (from.x !== to.x) {
    const sign = Math.sign(to.x - from.x);
    const start = from.x + sign * .38 * column, end = to.x - sign * .38 * column;
    return `M${start},${from.y} C${(start + end) / 2},${from.y} ${(start + end) / 2},${to.y} ${end},${to.y}`;
  }
  const end = from.x + .38 * column, bend = from.x + .49 * column;
  return `M${end},${from.y - 7} C${bend},${from.y - 7} ${bend},${to.y + 7} ${end},${to.y + 7}`;
}

function Diagram({ result, selected, highlighted, highlightedEdges, onSelect, onHover }: {
  result: SwimlaneProjection;
  selected: string | null;
  highlighted: ReadonlySet<string>;
  highlightedEdges: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}): ReactElement {
  const marker = useId();
  const { projection, lanes } = result;
  const names = useMemo(() => new Map(projection.nodes.map(n => [n.id, n.qualifiedName ?? n.label])), [projection]);
  const paths = useMemo(() => {
    const positions = new Map<string, Point>();
    lanes.forEach((lane, i) => lane.memberIds.forEach((id, j) =>
      positions.set(id, { x: (i + .5) * column, y: header + (j + .5) * row })));
    return projection.edges.map(e => ({ id: e.id, d: connector(positions.get(e.source)!, positions.get(e.target)!) }));
  }, [lanes, projection]);
  const height = header + Math.max(1, ...lanes.map(lane => lane.memberIds.length)) * row;
  return <div className="ose-compare-scroll ose-lanes-scroll" tabIndex={0} role="region" aria-label="Five-strata diagram">
    <div className="ose-lanes" style={{ height }}>
      <svg viewBox={`0 0 ${column * lanes.length} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><marker id={marker} viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L8 4L0 8Z" fill="context-stroke" />
        </marker></defs>
        {paths.map(path => <path key={path.id} d={path.d} data-projected-edge-id={path.id}
          data-highlighted={highlightedEdges.has(path.id)} markerEnd={`url(#${marker})`} />)}
      </svg>
      {lanes.map(lane => <section key={lane.id} className="ose-lane">
        <h4 style={{ height: header }}>{lane.title}</h4>
        {lane.memberIds.length === 0 && <p>No visible declarations</p>}
        {lane.memberIds.map(id => <div key={id} style={{ height: row }} className="ose-lane-slot">
          <button type="button" data-projected-node-id={id} aria-pressed={selected === id} title={names.get(id)}
            data-highlighted={highlighted.has(id)} onClick={() => onSelect(id)}
            onMouseEnter={() => onHover(id)} onMouseLeave={() => onHover(null)}>
            {names.get(id)}
          </button>
        </div>)}
      </section>)}
    </div>
  </div>;
}

export function ComparisonSwimlanes({ graph, mode }: { graph: CanonicalGraph; mode: ExplorerRoute["view"] }): ReactElement {
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const result = useMemo(() => projectSwimlanes(graph), [graph]);
  const { projection } = result;
  const active = mode === "table" ? selected : hover ?? selected;
  const thread = useMemo(() => selectSwimlaneThread(result, active ?? ""), [result, active]);
  const nodes = useMemo(() => new Set(thread.nodeIds), [thread]);
  const edges = useMemo(() => new Set(thread.edgeIds), [thread]);
  const selectedEvidence = useMemo(() => {
    if (!selected) return [];
    const connectionIds = new Set(selectSwimlaneThread(result, selected).edgeIds);
    return projection.tableRows.filter(r => r.itemType === "node" ? r.id === selected : connectionIds.has(r.id));
  }, [selected, result, projection]);
  const names = useMemo(() => new Map(projection.nodes.map(n => [n.id, n.qualifiedName ?? n.label])), [projection]);
  const select = (id: string) => setSelected(old => old === id ? null : id);
  return <section aria-label="Five-strata swimlane">
    {projection.warnings.map(w => <p key={w}>{w}</p>)}
    <div className="ose-compare-controls">
      <span role="status">{active
        ? `${names.get(active)} · ${edges.size} declared connection${edges.size === 1 ? "" : "s"}`
        : `${projection.nodes.length} declarations · ${projection.edges.length} declared connections`}</span>
      {selected && <button type="button" onClick={() => { setSelected(null); setHover(null); }}>Clear selection</button>}
      {!graph.nodes.some(n => n.kind === "external_system") && <small>Source system not declared</small>}
      <details><summary>Reading the swimlanes</summary>
        Select or hover over a declaration to highlight direct connections. Arrows show declared edges, not inferred paths.
      </details>
    </div>
    {mode !== "table" && <Diagram result={result} selected={selected} highlighted={nodes} highlightedEdges={edges}
      onSelect={select} onHover={setHover} />}
    {mode !== "graph" && <div className="ose-compare-scroll" tabIndex={0} role="region" aria-label="Swimlane projection table">
      <table><caption>Swimlane declarations and connections</caption>
        <thead><tr>{["Declaration or connection", "Kind", "Details", "Source"].map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>{projection.tableRows.map(r => <tr key={`${r.itemType}:${r.id}`}
          data-table-node-id={r.itemType === "node" ? r.id : undefined}
          data-table-edge-id={r.itemType === "edge" ? r.id : undefined}
          data-highlighted={(r.itemType === "node" ? nodes : edges).has(r.id)}>
          <th scope="row">{r.itemType === "node" ? <button type="button" aria-pressed={selected === r.id}
            onClick={() => select(r.id)}>{names.get(r.id)}</button> : r.qualifiedName}</th>
          <td>{r.kind}</td><td>{r.summary}</td><td><code>{r.provenanceLabel}</code></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {selected && <details className="ose-lane-evidence" open key={selected}>
      <summary>Selected declaration and its connections</summary>
      <ul>{selectedEvidence.map(r =>
        <li key={`${r.itemType}:${r.id}`}>{r.qualifiedName} · {r.kind} · {r.summary} · <code>{r.provenanceLabel}</code></li>)}</ul>
    </details>}
  </section>;
}
