import type { CanonicalGraph } from "@denotia/core";

const qualifiedIndex = new WeakMap<CanonicalGraph, Map<string, string | null>>();

export function QualifiedText({graph, text, navigate}: {graph:CanonicalGraph; text:string; navigate?: ((id:string) => void) | undefined}) {
  if (!navigate || !text.includes(".")) return <>{text}</>;
  let names = qualifiedIndex.get(graph);
  if (!names) {
    names = new Map();
    for (const n of graph.nodes) {
      if (!(n.kind === "concept" || n.kind === "ontology_relationship") || !n.qualifiedName) continue;
      names.set(n.qualifiedName, names.has(n.qualifiedName) ? null : n.id);
    }
    qualifiedIndex.set(graph,names);
  }
  return <>{text.split(/([\p{L}\p{N}_]+(?:\.[\p{L}\p{N}_]+)+)/u).map((token,i) => {
    const id = names.get(token);
    return id ? <button className="ose-link-btn" type="button" key={i} onClick={() => navigate(id)}>{token}</button> : token;
  })}</>;
}
