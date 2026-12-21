import type { CanonicalEdge, CanonicalGraph, CanonicalNode, RoleBinding } from "./types.js";

function append<T>(map: Map<string, T[]>, key: string, value: T): void {
  const entries = map.get(key);
  if (entries) entries.push(value);
  else map.set(key, [value]);
}

/** Lookups are scoped to one immutable graph, never to a workspace name or node ID alone. */
export class GraphLookup {
  private static readonly cache = new WeakMap<CanonicalGraph, GraphLookup>();
  readonly nodes = new Map<string, CanonicalNode>();
  readonly edges = new Map<string, CanonicalEdge>();
  readonly adjacent = new Map<string, CanonicalEdge[]>();
  readonly owned = new Map<string, CanonicalNode[]>();
  readonly incomingRoles = new Map<string, {relationship: CanonicalNode; role: RoleBinding}[]>();
  readonly kinds = new Map<string, CanonicalNode[]>();

  add({nodes, edges}: Pick<CanonicalGraph, "nodes" | "edges">): void {
    for (const n of nodes) {
      this.nodes.set(n.id, n);
      append(this.kinds, n.kind, n);
      if (n.kind !== "ontology_relationship") continue;
      const owner = n.attributes?.["ownerConceptId"];
      if (typeof owner === "string") append(this.owned, owner, n);
      for (const role of n.roles ?? []) {
        if (role.position > 0) append(this.incomingRoles, role.conceptId, {relationship:n, role});
      }
    }
    for (const e of edges) {
      this.edges.set(e.id, e);
      append(this.adjacent, e.source, e);
      if (e.source !== e.target) append(this.adjacent, e.target, e);
    }
  }

  attach(graph: CanonicalGraph): void { GraphLookup.cache.set(graph, this); }

  static for(graph: CanonicalGraph): GraphLookup {
    const cached = this.cache.get(graph);
    if (cached) return cached;
    const index = new GraphLookup();
    index.add(graph);
    index.attach(graph);
    return index;
  }
}
