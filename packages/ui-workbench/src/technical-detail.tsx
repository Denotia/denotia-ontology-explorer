import { GraphLookup, type CanonicalGraph, type CanonicalNode } from "@denotia/core";

export function TechnicalDetail({ graph, node, navigate }: {
  graph: CanonicalGraph; node: CanonicalNode; navigate: (id:string) => void;
}) {
  const {nodes:index, adjacent} = GraphLookup.for(graph);
  const edges = adjacent.get(node.id) ?? [];
  const attrs = node.attributes ?? {};
  const link = (id: string) => <button type="button" onClick={() => navigate(id)}>{index.get(id)?.qualifiedName ?? index.get(id)?.label ?? id}</button>;
  return <section aria-label="Declaration evidence">
    {attrs["isDraftUnbacked"] === true && <p><strong>Draft mapping · no deployed semantic model declared</strong></p>}
    {attrs["parseStatus"] === "opaque" && <p><strong>Opaque Expression</strong> · No verified column lineage.</p>}
    {node.kind === "descriptive_derivation" && <p><strong>Descriptive / Non-Executable</strong></p>}
    {Object.keys(attrs).length > 0 && <details open={node.layer !== "ontological"}>
      <summary>Declared metadata and bindings</summary>
      <dl>{Object.entries(attrs).map(([k,v]) => <div key={k}><dt>{k}</dt><dd><pre>{typeof v === "string" ? v : JSON.stringify(v,null,2)}</pre></dd></div>)}</dl>
    </details>}
    {edges.length > 0 && <details open={node.layer !== "ontological"}>
      <summary>Connected declarations ({edges.length})</summary><ul>{edges.map((e,i) => <li key={`${e.id}:${i}`}>
        {e.type} · {e.label} · {e.source === node.id ? "to " : "from "}{link(e.source === node.id ? e.target : e.source)}
        {e.provenance.origin === "source" && <small> · {e.provenance.relativePath}:{e.provenance.startLine} {e.provenance.path}</small>}
      </li>)}</ul>
    </details>}
  </section>;
}
