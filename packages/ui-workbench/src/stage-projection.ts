import { formatProvenanceLabel, GraphLookup, type CanonicalEdge, type CanonicalGraph, type CanonicalNode,
  type LayerKind, type ProjectedEdge, type ProjectedNode, type ProjectionResult,
  type ProjectionTableRow } from "@denotia/core";
import type { ExplorerRoute, Point } from "./navigation.js";
import { MAX_NODES, MAX_EDGES } from "./graph-limits.js";
export type ZoomTier = "low" | "medium" | "high";
export const attributeGroupId = (id:string) => `@attribute-group:${id}`;
export const semanticTier = (zoom: number): ZoomTier => zoom < .4 ? "low" : zoom > 1.1 ? "high" : "medium";
export function shortestPath(edges:readonly Pick<ProjectedEdge,"id"|"source"|"target">[],from:string,to:string,directed:boolean) {
  const queue=[from], previous=new Map<string,{node:string;edge:string}|null>([[from,null]]);
  while(queue.length) {
    const current=queue.shift()!;
    if(current===to)break;
    for(const edge of edges) {
      const next=edge.source===current ? edge.target : !directed && edge.target===current ? edge.source : null;
      if(next && !previous.has(next)){previous.set(next,{node:current,edge:edge.id});queue.push(next);}
    }
  }
  if(!previous.has(to))return null;
  const nodes=[to],pathEdges:string[]=[];
  let at=to;
  while(at!==from) {
    const step=previous.get(at);
    if(!step)return null;
    pathEdges.push(step.edge);at=step.node;nodes.push(at);
  }
  return {nodes:nodes.reverse(),edges:pathEdges.reverse()};
}
export interface AuthoredRoute { points: Point[]; label?: Point }
interface Lens {
  id: string; label: string; caption: string; source: string; focus: string | null; members: Set<string>;
  positions: Map<string,Point>; routes: Map<string,AuthoredRoute>; warnings: string[];
}
function record(v: unknown): v is Record<string,unknown> { return typeof v === "object" && !!v && !Array.isArray(v); }
function point(v: unknown): Point | null {
  return Array.isArray(v) && v.length === 2 && v.every(n => typeof n === "number" && Number.isFinite(n)) ?
    {x: v[0] as number, y:v[1] as number} : null;
}
export function buildStageIndex(graph: CanonicalGraph) {
  const {nodes,edges,adjacent,kinds} = GraphLookup.for(graph);
  const domainCounts = new Map<string,number>();
  const aliases = new Map<string,string|null>();
  const viewpoints = kinds.get("curated_viewpoint") ?? [];
  for (const n of graph.nodes) {
    if(n.kind==="concept" && n.domainId) domainCounts.set(n.domainId,(domainCounts.get(n.domainId) ?? 0)+1);
    if (!viewpoints.length || (n.kind !== "concept" && n.kind !== "ontology_relationship")) continue;
    for (const name of [n.qualifiedName,n.localName]) if (name)
      aliases.set(name, !aliases.has(name) || aliases.get(name) === n.id ? n.id : null);
  }
  const resolve = (v: unknown) => typeof v === "string" ? (nodes.has(v) ? v : aliases.get(v) ?? null) : null;
  const lenses = new Map<string,Lens>();
  for (const n of viewpoints) {
    const a = n.attributes ?? {}, members = new Set<string>(), warnings: string[] = [];
    const focus = resolve(a["focus"] ?? a["focusConceptId"]);
    if (focus) members.add(focus);
    else if (a["focus"] || a["focusConceptId"]) warnings.push(`Unresolved viewpoint focus: ${a["focus"] ?? a["focusConceptId"]}`);
    const include = a["include"] ?? a["includedNodeIds"];
    if (Array.isArray(include)) for (const ref of include) {
      const id = resolve(ref);
      if (id) members.add(id);
      else if (typeof ref === "string") warnings.push(`Unresolved or ambiguous viewpoint member: ${ref}`);
    }
    for (const e of adjacent.get(n.id) ?? []) if (e.type === "INCLUDES_IN_VIEWPOINT" && nodes.has(e.target))
      members.add(e.target);
    const positions = new Map<string,Point>(), routes = new Map<string,AuthoredRoute>();
    if (record(a["positions"])) for (const [ref,coords] of Object.entries(a["positions"])) {
      const id = resolve(ref), p = point(coords); if (id && p) positions.set(id,p);
      else warnings.push(`Ignored invalid viewpoint position: ${ref}`);
    }
    if (record(a["routes"])) for (const [ref,r] of Object.entries(a["routes"])) {
      if (!record(r) || !Array.isArray(r["points"])) { warnings.push(`Ignored invalid route: ${ref}`); continue; }
      const points = r["points"].map(point), label = point(r["label"]);
      if (points.every((p): p is Point => !!p))
        routes.set(resolve(ref) ?? ref, {points, ...(label ? {label} : {})});
      else warnings.push(`Ignored invalid route: ${ref}`);
    }
    lenses.set(n.id, {id:n.id,label:n.label,caption:n.definition ?? "No caption declared",source:formatProvenanceLabel(n.provenance),
      focus,members,warnings,positions,routes});
  }
  return {nodes,edges,adjacent,lenses,domainCounts};
}
export type StageIndex = ReturnType<typeof buildStageIndex>;
export interface Attribute { id:string; label:string; source:string; flag:boolean }
export interface StageModel {
  projection: ProjectionResult;
  lens: Lens | null;
  attributes: Map<string,Attribute[]>;
  domainIds: Map<string,string|null>;
  clusters: Set<string>;
  tier: ZoomTier;
}
const isValue = (n: CanonicalNode | undefined) => n?.conceptType === "ValueType" || n?.conceptType === "BuiltIn";
const asNode = (n: CanonicalNode): ProjectedNode => ({
  id:n.id,kind:n.kind,label:n.label,layer:n.layer,qualifiedName:n.qualifiedName ?? null,conceptType:n.conceptType ?? null,
  definition:n.definition?.trim() || "No definition declared", provenanceLabel:formatProvenanceLabel(n.provenance)
});
const asEdge = (e: CanonicalEdge): ProjectedEdge => ({
  id:e.id,type:e.type,layer:e.layer,source:e.source,target:e.target,label:e.label ?? e.type
});

/** Pure stage projector; React, Cytoscape, the accessible list, table and exporters never traverse the domain graph. */
export type StageOptions = Pick<ExplorerRoute,"screen"|"layers"|"showValues"|"viewpoint">;
export function projectStage(index: StageIndex, base: ProjectionResult, route: StageOptions, expanded: readonly string[], tier: ZoomTier,
  clusterLowZoom = false): StageModel {
  const lens = route.viewpoint && route.screen === "concept" ? index.lenses.get(route.viewpoint) ?? null : null;
  const focused = !!lens || base.viewType === "concept_neighborhood";
  const anchor = lens?.focus ?? base.anchorNodeId;
  const ids = new Set(lens ? lens.members : base.nodes.map(n => n.id));
  const warnings = [...(lens ? lens.warnings : base.warnings)];
  const details = new Map<string, Attribute[]>(), compact = new Map<string,ProjectedEdge>();
  const edges = new Map<string,ProjectedEdge>((lens ? [] : base.edges).map(e => [e.id,e]));
  const allowed = new Set(route.layers);
  const visited = new Set<string>();
  function incident(id:string) {
    if (visited.has(id)) return;
    visited.add(id);
    for (const e of index.adjacent.get(id) ?? []) edges.set(e.id, asEdge(e));
  }
  if (lens) {
    // Include a relationship implicitly only if all its role players are authored members
    // and no explicit relationship subset was supplied. Never introduce out-of-lens concepts.
    const explicit = [...ids].some(id => index.nodes.get(id)?.kind === "ontology_relationship");
    for (const id of [...ids]) {
      if (!explicit) for (const e of index.adjacent.get(id) ?? []) {
        const n = index.nodes.get(e.target);
        if (e.type === "DECLARES_RELATIONSHIP" && n?.roles?.length && n.roles.every(r => ids.has(r.conceptId))) ids.add(n.id);
      }
    }
    for (const id of ids) incident(id);
  } else if (focused) {
    // Each expansion adds exactly one step. Disconnected/stale expansion IDs cannot widen a new focus.
    for (const id of expanded) if (ids.has(id)) {
      for (const e of index.adjacent.get(id) ?? []) {
        if (e.type === "INCLUDES_IN_VIEWPOINT") continue;
        const other = id === e.source ? e.target : e.source;
        ids.add(other); incident(other);
        for (const role of index.nodes.get(other)?.roles ?? []) { ids.add(role.conceptId); incident(role.conceptId); }
      }
    }
  }
  const hidden = new Set<string>(), revealedValues = new Set<string>();
  if (focused) for (const id of [...ids]) {
    const n = index.nodes.get(id);
    if (!n || !allowed.has(n.layer)) continue;
    if (isValue(n) && !route.showValues && id !== anchor) hidden.add(id);
    const roles = n.roles ?? [];
    if (n.kind !== "ontology_relationship" || !roles.length || id === anchor) continue;
    const owner = roles[0]!.conceptId, target = roles[1]?.conceptId;
    const revealGroup = expanded.includes(attributeGroupId(owner));
    const allRoles = route.showValues || revealGroup || roles.length > 2;
    if (allRoles && !lens) for (const r of roles) { ids.add(r.conceptId); incident(r.conceptId); }
    if (revealGroup && target) revealedValues.add(target);
    const key = index.adjacent.get(n.id)?.some(e => e.target === n.id && e.type === "IDENTIFIED_BY") ? "Key · " : "";
    const targetNode = target ? index.nodes.get(target) : null;
    if (roles.length === 1 || (targetNode && roles.length === 2 && isValue(targetNode) && !allRoles && target !== anchor)) {
      const attrs = details.get(owner) ?? [];
      attrs.push({ id:n.id, label:`${key}${n.label}${targetNode ? `: ${targetNode.label}` : " (flag)"}`,
        source:formatProvenanceLabel(n.provenance), flag:roles.length === 1 });
      details.set(owner,attrs); hidden.add(id);
    } else if (roles.length === 2 && target && ids.has(owner) && ids.has(target)) {
      const detail = tier === "high" ? ` · ${n.multiplicity ?? "unconstrained"}${n.verbalizes?.[0] ? ` · ${n.verbalizes[0]}` : ""}` : "";
      compact.set(id, {id, source:owner,target,type:"HAS_ROLE",layer:n.layer,label:`${tier === "high" ? key : ""}${n.label}${detail}`});
      hidden.add(id);
    } else if (roles.length > 2) {
      // Repeated role players stay distinct (two labelled edges to the same concept).
      for (const r of roles) hidden.delete(r.conceptId);
    }
  }
  // N-ary connectors always retain their value role players even at medium zoom.
  if (focused) for (const id of ids) {
    const roles = index.nodes.get(id)?.roles;
    if (roles && roles.length > 2) for (const r of roles) hidden.delete(r.conceptId);
  }
  for (const id of revealedValues) hidden.delete(id);
  const supplied = new Map(base.nodes.map(n => [n.id,n]));
  const candidateNodes = [...ids].flatMap(id => {
    // Screens such as lineage can supply a narrative/placeholder node that does not
    // exist in the canonical graph. Do not lose or re-label it at the UI boundary.
    const raw = index.nodes.get(id);
    const n = supplied.get(id) ?? (raw ? asNode(raw) : null);
    return n && allowed.has(n.layer) && !hidden.has(id) ? [n] : [];
  });
  let nodes = candidateNodes, projectedEdges: ProjectedEdge[] = [];
  const clusters = new Set<string>();
  if(tier === "low" && base.viewType === "domain_map") {
    nodes = nodes.map(n => {const count = index.domainCounts.get(n.id) ?? 0;
      return {...n,label:`${n.label} · ${count} concept${count===1 ? "" : "s"}`};
    });
  } else if (tier === "low" && base.viewType !== "concept_overview" && (!lens || clusterLowZoom)) {
    const groups = new Map<string,ProjectedNode[]>();
    for (const n of nodes) {
      const domain = index.nodes.get(n.id)?.domainId ?? "";
      const list = groups.get(domain) ?? []; list.push(n); groups.set(domain,list);
    }
    nodes = [...groups].map(([domain,members]) => {
      const id = `cluster:${domain.length}:${domain}`;
      const count = members.filter(n => n.kind === "concept").length;
      const label = `${index.nodes.get(domain)?.label ?? (domain || "Domain not declared")} · ${count} concept${count === 1 ? "" : "s"}`;
      clusters.add(id);
      return {id,label,kind:"domain",layer:"ontological" as LayerKind,qualifiedName:domain || null,
        conceptType:null,definition:`${members.length} projected items. Zoom in for details.`,
        provenanceLabel:domain && index.nodes.get(domain) ? formatProvenanceLabel(index.nodes.get(domain)!.provenance) : "Current projection"};
    });
  }
  const total = nodes.length;
  // Retain the focus even when it occurs after the truncation boundary.
  if (nodes.length > MAX_NODES && anchor) nodes = nodes.sort((a,b) => Number(b.id === anchor)-Number(a.id === anchor));
  nodes = nodes.slice(0,MAX_NODES);
  const visible = new Set(nodes.map(n => n.id));
  if (!clusters.size) projectedEdges = [...edges.values(),...compact.values()].filter(e =>
    visible.has(e.source) && visible.has(e.target) && allowed.has(e.layer));
  if (total > MAX_NODES) warnings.push(`Showing ${MAX_NODES} of ${total} projected nodes; narrow the focus to see other items.`);
  const edgeCount = projectedEdges.length;
  if (edgeCount > MAX_EDGES) {
    warnings.push(`Showing ${MAX_EDGES} of ${edgeCount} projected edges; narrow the focus to see other relationships.`);
    projectedEdges = projectedEdges.slice(0,MAX_EDGES);
  }
  const original = new Map(base.tableRows.map(r => [r.id,r]));
  const tableRows: ProjectionTableRow[] = [
    ...nodes.map(n => {
      const attrs = details.get(n.id);
      const summary = original.get(n.id)?.summary ?? n.definition;
      return {id:n.id,itemType:"node" as const,kind:n.conceptType ?? n.kind,layer:n.layer,label:n.label,
        qualifiedName:n.qualifiedName ?? n.id, summary:attrs?.length ? `${summary} · ${attrs.map(a=>a.label).join("; ")}` : summary,
        provenanceLabel:n.provenanceLabel};
    }),
    ...projectedEdges.map(e => {
      const canonical = index.edges.get(e.id) ?? index.nodes.get(e.id);
      return {id:e.id, itemType:"edge" as const,kind:compact.has(e.id) ? "Binary relationship" : e.type,layer:e.layer,label:e.label,
        qualifiedName:`${e.source} → ${e.target}`,summary:compact.has(e.id) ? e.label : original.get(e.id)?.summary ?? e.type,
        provenanceLabel:canonical ? formatProvenanceLabel(canonical.provenance) : original.get(e.id)?.provenanceLabel ?? "Current projection"};
    })
  ];
  return {projection:{viewType:lens ? "curated_viewpoint" : base.viewType,anchorNodeId:anchor,nodes,edges:projectedEdges,
    tableRows,truncated:(!lens && base.truncated) || total > MAX_NODES || edgeCount > MAX_EDGES,
    totalMatchingNodes:!lens && base.truncated ? Math.max(total,base.totalMatchingNodes) : total,warnings},
    lens,attributes:details,domainIds:new Map(nodes.map(node=>[node.id,index.nodes.get(node.id)?.domainId ?? null])),clusters,tier};
}
