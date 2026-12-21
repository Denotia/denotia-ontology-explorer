import type {
  CanonicalGraph,
  CanonicalNode,
  ProjectedEdge,
  ProjectedNode,
  ProjectionResult,
  ProjectionTableRow,
  Provenance
} from "./types.js";
import { getLineageFlowEndpoints } from "./lineageAnalysis.js";

const MAX_VISIBLE_GRAPH_NODES = 500;

export function formatProvenanceLabel(prov: Provenance): string {
  if (prov.origin === "builtin") {
    return `builtin (${prov.specRef})`;
  }
  return prov.startLine !== undefined
    ? `${prov.relativePath}:${prov.startLine}:${prov.startColumn ?? 1}`
    : prov.relativePath;
}

function toProjectedNode(node: CanonicalNode): ProjectedNode {
  return {
    id: node.id,
    kind: node.kind,
    layer: node.layer,
    label: node.label,
    qualifiedName: node.qualifiedName ?? null,
    conceptType: node.conceptType ?? null,
    // Non-hallucination rule (REQ-DEF-004): missing definitions explicitly state "No definition declared"
    definition:
      node.definition && node.definition.trim().length > 0
        ? node.definition
        : "No definition declared",
    provenanceLabel: formatProvenanceLabel(node.provenance),
    ...(node.attributes ? { attributes: node.attributes } : {}),
    ...(node.roles ? { roles: node.roles } : {}),
    ...(node.multiplicity !== undefined ? { multiplicity: node.multiplicity } : {}),
    ...(node.verbalizes ? { verbalizes: node.verbalizes } : {}),
    ...(node.iri !== undefined ? { iri: node.iri } : {})
  };
}

function compareIds(left: { id: string }, right: { id: string }): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function toProjectedEdge(edge: CanonicalGraph["edges"][number]): ProjectedEdge {
  return {
    id: edge.id,
    type: edge.type,
    layer: edge.layer,
    source: edge.source,
    target: edge.target,
    label: edge.label ?? edge.type,
    ...(edge.metadata ? { metadata: edge.metadata } : {}),
    provenanceLabel: formatProvenanceLabel(edge.provenance)
  };
}

export function createProjectionResult(
  viewType: ProjectionResult["viewType"],
  anchorNodeId: string | null,
  candidateNodes: CanonicalNode[],
  candidateEdges: CanonicalGraph["edges"],
  summaryForNode: (node: CanonicalNode) => string = (node) => toProjectedNode(node).definition
): ProjectionResult {
  const totalMatchingNodes = candidateNodes.length;
  const truncated = totalMatchingNodes > MAX_VISIBLE_GRAPH_NODES;
  const visibleNodes = candidateNodes.slice(0, MAX_VISIBLE_GRAPH_NODES);
  const visibleIds = new Set(visibleNodes.map((node) => node.id));
  const nodes = visibleNodes.map(toProjectedNode);
  const visibleEdges = candidateEdges.filter(
    (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target)
  );
  const edges = visibleEdges.map(toProjectedEdge);
  const nodeById = new Map(visibleNodes.map((node) => [node.id, node]));
  const tableRows: ProjectionTableRow[] = [
    ...nodes.map((node) => {
      const sourceNode = nodeById.get(node.id);
      return {
        id: node.id,
        itemType: "node" as const,
        kind: node.conceptType ?? node.kind,
        layer: node.layer,
        label: node.label,
        qualifiedName: node.qualifiedName ?? node.id,
        summary: sourceNode ? summaryForNode(sourceNode) : node.definition,
        provenanceLabel: node.provenanceLabel
      };
    }),
    ...visibleEdges.map((sourceEdge) => ({
      id: sourceEdge.id,
      itemType: "edge" as const,
      kind: sourceEdge.type,
      layer: sourceEdge.layer,
      label: sourceEdge.label ?? sourceEdge.type,
      qualifiedName: `${sourceEdge.source} → ${sourceEdge.target}`,
      summary: `${sourceEdge.type} (${sourceEdge.layer})`,
      provenanceLabel: formatProvenanceLabel(sourceEdge.provenance)
    }))
  ];
  const warnings = truncated
    ? [
        `Graph projection capped at ${MAX_VISIBLE_GRAPH_NODES} of ${totalMatchingNodes} matching nodes per performance budget.`
      ]
    : [];
  return {
    viewType,
    anchorNodeId,
    nodes,
    edges,
    tableRows,
    truncated,
    totalMatchingNodes,
    warnings
  };
}

/**
 * Projects declared domain dependencies only. Domains without dependencies remain visible;
 * no ontology or domain relationship is inferred from names or other graph edges.
 */
export function projectDomainMap(graph: CanonicalGraph): ProjectionResult {
  const nodes = graph.nodes
    .filter((node) => node.kind === "domain")
    .sort(compareIds);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = graph.edges
    .filter(
      (edge) =>
        edge.type === "DOMAIN_DEPENDS_ON" &&
        nodeIds.has(edge.source) &&
        nodeIds.has(edge.target)
    )
    .sort(compareIds);
  return createProjectionResult("domain_map", null, nodes, edges);
}

const THREE_LAYER_EDGE_TYPES = new Set([
  "MAPS_CONCEPT_TO_DATASET",
  "MAPS_RELATIONSHIP_ROLE",
  "RESOLVES_REFERENT",
  "REFERENCES_FIELD",
  "DATASET_HAS_FIELD",
  "BACKED_BY_PHYSICAL",
  "BINDS_CONTRACT",
  "CORRESPONDS_SOURCE_FIELD"
]);

/**
 * Projects explicit mapping evidence and declared ontology/logical/physical coverage.
 * The projector does not synthesize concept-to-dataset or source-system edges: every
 * projected edge is copied from the canonical graph.
 */
export function projectThreeLayerMapping(graph: CanonicalGraph): ProjectionResult {
  const eligibleKinds = new Set<CanonicalNode["kind"]>([
    "concept",
    "ontology_relationship",
    "ontology_mapping",
    "concept_mapping",
    "link_mapping_node",
    "dataset",
    "field",
    "physical_relation",
    "source_field_status",
    "use_case_contract"
  ]);
  const candidateNodes = graph.nodes
    .filter((node) => eligibleKinds.has(node.kind))
    .sort(compareIds);
  const candidateIds = new Set(candidateNodes.map((node) => node.id));
  const candidateEdges = graph.edges
    .filter(
      (edge) =>
        THREE_LAYER_EDGE_TYPES.has(edge.type) &&
        candidateIds.has(edge.source) &&
        candidateIds.has(edge.target)
    )
    .sort(compareIds);

  const mappedConcepts = new Set<string>();
  const mappedRelationships = new Set<string>();
  const mappedFields = new Set<string>();
  const draftConcepts = new Set<string>();
  const draftRelationships = new Set<string>();
  const draftFields = new Set<string>();
  const ledgerDispositionsByTarget = new Map<string, Set<string>>();
  const candidateNodeById = new Map(candidateNodes.map((node) => [node.id, node]));
  for (const edge of candidateEdges) {
    const source = candidateNodeById.get(edge.source);
    if (edge.type === "CORRESPONDS_SOURCE_FIELD" && source?.kind === "source_field_status") {
      const disposition =
        typeof source.attributes?.["disposition"] === "string"
          ? source.attributes["disposition"]
          : "UNSPECIFIED";
      const dispositions = ledgerDispositionsByTarget.get(edge.target) ?? new Set<string>();
      dispositions.add(disposition);
      ledgerDispositionsByTarget.set(edge.target, dispositions);
      if (disposition === "MAPPED") {
        const target = candidateNodeById.get(edge.target);
        if (target?.kind === "ontology_relationship") mappedRelationships.add(edge.target);
        else if (target?.kind === "concept") mappedConcepts.add(edge.target);
      }
    }
    if (edge.type === "MAPS_CONCEPT_TO_DATASET") {
      if (edge.metadata?.["isDraftUnbacked"] === true) draftConcepts.add(edge.target);
      else mappedConcepts.add(edge.target);
    } else if (
      edge.type === "MAPS_RELATIONSHIP_ROLE" ||
      edge.type === "RESOLVES_REFERENT"
    ) {
      if (edge.metadata?.["isDraftUnbacked"] === true) draftRelationships.add(edge.target);
      else mappedRelationships.add(edge.target);
    } else if (
      edge.type === "REFERENCES_FIELD" &&
      (source?.kind === "concept_mapping" || source?.kind === "link_mapping_node")
    ) {
      if (edge.metadata?.["isDraftUnbacked"] === true) draftFields.add(edge.target);
      else mappedFields.add(edge.target);
    }
  }

  const mappedDatasets = new Set<string>();
  const draftDatasets = new Set<string>();
  for (const edge of candidateEdges) {
    if (edge.type === "DATASET_HAS_FIELD" && mappedFields.has(edge.target)) {
      mappedDatasets.add(edge.source);
    } else if (edge.type === "DATASET_HAS_FIELD" && draftFields.has(edge.target)) {
      draftDatasets.add(edge.source);
    }
  }
  const mappedPhysicalRelations = new Set<string>();
  const draftPhysicalRelations = new Set<string>();
  for (const edge of candidateEdges) {
    if (edge.type === "BACKED_BY_PHYSICAL" && mappedDatasets.has(edge.source)) {
      mappedPhysicalRelations.add(edge.target);
    } else if (edge.type === "BACKED_BY_PHYSICAL" && draftDatasets.has(edge.source)) {
      draftPhysicalRelations.add(edge.target);
    }
  }

  const coverageForNode = (node: CanonicalNode): string => {
    let coverage: string | null = null;
    if (node.kind === "concept") {
      coverage = mappedConcepts.has(node.id)
        ? "mapped"
        : draftConcepts.has(node.id)
          ? "draft/unbacked"
          : "unmapped";
    } else if (node.kind === "ontology_relationship") {
      coverage = mappedRelationships.has(node.id)
        ? "mapped"
        : draftRelationships.has(node.id)
          ? "draft/unbacked"
          : "unmapped";
    } else if (node.kind === "field") {
      coverage = mappedFields.has(node.id)
        ? "mapped"
        : draftFields.has(node.id)
          ? "draft/unbacked"
          : "unmapped";
    } else if (node.kind === "dataset") {
      coverage = mappedDatasets.has(node.id)
        ? "mapped"
        : draftDatasets.has(node.id)
          ? "draft/unbacked"
          : "unmapped";
    } else if (node.kind === "physical_relation") {
      coverage = mappedPhysicalRelations.has(node.id)
        ? "mapped"
        : draftPhysicalRelations.has(node.id)
          ? "draft/unbacked"
          : "unmapped";
    } else if (node.kind === "source_field_status") {
      const disposition =
        typeof node.attributes?.["disposition"] === "string"
          ? node.attributes["disposition"]
          : "UNSPECIFIED";
      return `Field-status ledger disposition: ${disposition}`;
    }
    const definition =
      node.definition && node.definition.trim().length > 0
        ? node.definition
        : "No definition declared";
    const ledgerDispositions = [...(ledgerDispositionsByTarget.get(node.id) ?? [])].sort();
    const ledgerSummary =
      ledgerDispositions.length > 0
        ? ` — Ledger: ${ledgerDispositions.join(", ")}`
        : "";
    return coverage ? `${definition} — Coverage: ${coverage}${ledgerSummary}` : definition;
  };

  return createProjectionResult(
    "three_layer_mapping",
    null,
    candidateNodes,
    candidateEdges,
    coverageForNode
  );
}

export type DerivationLineageDirection = "upstream" | "downstream" | "both";

export interface DerivationLineageOptions {
  anchorNodeId?: string | null;
  direction?: DerivationLineageDirection;
  maxHops?: number;
}

const DERIVATION_EDGE_TYPES = new Set([
  "DERIVES_FROM",
  "DESCRIBES_DERIVATION_INPUT",
  "DESCRIBES_DERIVATION_OUTPUT",
  "REFERENCES_FIELD",
  "EVALUATES_METRIC"
]);

/**
 * Projects explicit canonical derivation and expression-reference edges. `direction`
 * follows dependency flow; output edges retain their canonical direction and metadata.
 */
export function projectDerivationLineage(
  graph: CanonicalGraph,
  options: DerivationLineageOptions = {}
): ProjectionResult {
  const direction = options.direction ?? "both";
  const requestedMaxHops = options.maxHops ?? 50;
  const maxHops = Number.isFinite(requestedMaxHops)
    ? Math.max(1, Math.min(Math.floor(requestedMaxHops), 500))
    : 50;
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const lineageEdges = graph.edges
    .filter((edge) => {
      if (!DERIVATION_EDGE_TYPES.has(edge.type)) return false;
      if (edge.type !== "REFERENCES_FIELD") return true;
      const source = nodeById.get(edge.source);
      return source?.kind === "field" || source?.kind === "metric";
    })
    .sort(compareIds);
  const downstreamBySource = new Map<string, CanonicalGraph["edges"]>();
  const upstreamByTarget = new Map<string, CanonicalGraph["edges"]>();
  for (const edge of lineageEdges) {
    const flow = getLineageFlowEndpoints(edge, nodeById);
    if (!flow) continue;
    const downstream = downstreamBySource.get(flow.source) ?? [];
    downstream.push(edge);
    downstreamBySource.set(flow.source, downstream);
    const upstream = upstreamByTarget.get(flow.target) ?? [];
    upstream.push(edge);
    upstreamByTarget.set(flow.target, upstream);
  }
  const requestedAnchorId = options.anchorNodeId ?? null;
  const anchorId =
    requestedAnchorId !== null && nodeById.has(requestedAnchorId) ? requestedAnchorId : null;

  let orderedIds: string[];
  if (anchorId === null) {
    orderedIds =
      requestedAnchorId === null
        ? [...new Set(lineageEdges.flatMap((edge) => [edge.source, edge.target]))].sort()
        : [];
  } else {
    const seen = new Set<string>();
    const frontier: Array<{ id: string; depth: number }> = [];
    seen.add(anchorId);
    frontier.push({ id: anchorId, depth: 0 });
    for (let cursor = 0; cursor < frontier.length; cursor++) {
      const current = frontier[cursor];
      if (!current || current.depth >= maxHops) continue;
      const adjacent = new Set<string>();
      if (direction === "both" || direction === "downstream") {
        for (const edge of downstreamBySource.get(current.id) ?? []) {
          const flow = getLineageFlowEndpoints(edge, nodeById);
          if (flow) adjacent.add(flow.target);
        }
      }
      if (direction === "both" || direction === "upstream") {
        for (const edge of upstreamByTarget.get(current.id) ?? []) {
          const flow = getLineageFlowEndpoints(edge, nodeById);
          if (flow) adjacent.add(flow.source);
        }
      }
      for (const neighborId of [...adjacent].sort()) {
        if (seen.has(neighborId) || !nodeById.has(neighborId)) continue;
        seen.add(neighborId);
        frontier.push({ id: neighborId, depth: current.depth + 1 });
      }
    }
    orderedIds = frontier.map((entry) => entry.id);
  }

  const semanticNodes = orderedIds
    .map((id) => nodeById.get(id))
    .filter((node): node is CanonicalNode => node !== undefined);
  const semanticIds = new Set(semanticNodes.map((node) => node.id));
  const selectedEdges = new Map<string, CanonicalGraph["edges"][number]>();
  const addEdge = (edge: CanonicalGraph["edges"][number]): void => {
    selectedEdges.set(edge.id, edge);
  };
  for (const edge of lineageEdges) {
    if (semanticIds.has(edge.source) && semanticIds.has(edge.target)) addEdge(edge);
  }

  // Attach only explicit mapping and physical evidence for included semantic nodes.
  const mappingEdgeTypes = new Set([
    "MAPS_CONCEPT_TO_DATASET",
    "MAPS_RELATIONSHIP_ROLE",
    "RESOLVES_REFERENT"
  ]);
  const evidenceMappingIds = new Set<string>();
  for (const edge of graph.edges) {
    if (!mappingEdgeTypes.has(edge.type) || !semanticIds.has(edge.target)) continue;
    addEdge(edge);
    evidenceMappingIds.add(edge.source);
  }
  const evidenceNodeIds = new Set<string>(semanticIds);
  for (const mappingId of evidenceMappingIds) {
    evidenceNodeIds.add(mappingId);
    const mappingNode = nodeById.get(mappingId);
    const rootMappingId = mappingNode?.attributes?.["mappingId"];
    if (typeof rootMappingId === "string" && nodeById.has(rootMappingId)) {
      evidenceNodeIds.add(rootMappingId);
    }
  }
  const mappedFieldIds = new Set<string>();
  for (const edge of graph.edges) {
    if (
      edge.type === "REFERENCES_FIELD" &&
      evidenceMappingIds.has(edge.source) &&
      nodeById.get(edge.target)?.kind === "field"
    ) {
      addEdge(edge);
      mappedFieldIds.add(edge.target);
      evidenceNodeIds.add(edge.target);
    }
  }
  const evidenceDatasetIds = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.type === "DATASET_HAS_FIELD" && mappedFieldIds.has(edge.target)) {
      addEdge(edge);
      evidenceDatasetIds.add(edge.source);
      evidenceNodeIds.add(edge.source);
    } else if (edge.type === "DATASET_HAS_METRIC" && semanticIds.has(edge.target)) {
      addEdge(edge);
      evidenceDatasetIds.add(edge.source);
      evidenceNodeIds.add(edge.source);
    }
  }
  for (const edge of graph.edges) {
    if (edge.type === "BACKED_BY_PHYSICAL" && evidenceDatasetIds.has(edge.source)) {
      addEdge(edge);
      evidenceNodeIds.add(edge.target);
    }
  }

  const candidateNodes = [...evidenceNodeIds]
    .map((id) => nodeById.get(id))
    .filter((node): node is CanonicalNode => node !== undefined);
  const candidateIds = new Set(candidateNodes.map((node) => node.id));
  const candidateEdges = [...selectedEdges.values()]
    .filter((edge) => candidateIds.has(edge.source) && candidateIds.has(edge.target))
    .sort(compareIds);
  return createProjectionResult(
    "derivation_lineage",
    anchorId,
    candidateNodes,
    candidateEdges
  );
}

export interface ConceptNeighborhoodOptions {
  anchorNodeId?: string | null;
  hops?: number;
  includeBuiltins?: boolean;
  includeValueTypes?: boolean;
}

export function projectConceptOverview(graph: CanonicalGraph): ProjectionResult {
  const concepts = graph.nodes.filter(n => n.kind === "concept" && n.provenance.origin === "source");
  const entities = concepts.filter(n => n.conceptType === "EntityType");
  const candidates = entities.length ? entities : concepts;
  const ids = new Set(candidates.map(n => n.id));
  const hierarchy = graph.edges.filter(e => e.type === "EXTENDS" && ids.has(e.source) && ids.has(e.target));
  const subtypes = new Set(hierarchy.map(e => e.source));
  candidates.sort((a,b) => Number(subtypes.has(a.id)) - Number(subtypes.has(b.id)) ||
    a.label.localeCompare(b.label,"en") || compareIds(a,b));
  const shown = candidates.slice(0,12), visible = new Set(shown.map(n => n.id));
  const edges = [...hierarchy];
  for (const n of graph.nodes) {
    if (n.kind !== "ontology_relationship" || n.roles?.length !== 2) continue;
    const source = n.roles[0]!.conceptId, target = n.roles[1]!.conceptId;
    if (visible.has(source) && visible.has(target)) edges.push({
      id:n.id, label:n.label, type:"HAS_ROLE", source, target, layer:n.layer, origin:"declared", provenance:n.provenance
    });
  }
  const result = createProjectionResult("concept_overview",null,shown,edges);
  return {...result, totalMatchingNodes:candidates.length, truncated:shown.length < candidates.length,
    warnings:shown.length < candidates.length ? [`Showing ${shown.length} of ${candidates.length} concepts. Search to explore the rest.`] : []};
}

/**
 * Pure projector computing synchronized `nodes`, `edges`, and `tableRows` (`ADR-003`)
 * so both the Graph view and the Accessible Table view render identical items.
 */
export function projectConceptNeighborhood(
  graph: CanonicalGraph,
  options: ConceptNeighborhoodOptions = {}
): ProjectionResult {
  const hops = Math.max(1, Math.min(options.hops ?? 1, 5));
  const includeBuiltins = options.includeBuiltins ?? false;
  const includeValueTypes = options.includeValueTypes ?? false;

  const nodeById = new Map<string, CanonicalNode>();
  for (const n of graph.nodes) nodeById.set(n.id, n);

  const defaultAnchor =
    graph.nodes.find((n) => n.kind === "concept" && n.conceptType === "EntityType")?.id ??
    graph.nodes.find((n) => n.kind === "concept" && n.conceptType !== "BuiltIn")?.id ??
    null;

  const anchorId =
    options.anchorNodeId && nodeById.has(options.anchorNodeId)
      ? options.anchorNodeId
      : defaultAnchor;

  const adj = new Map<string, string[]>();
  const businessFocus = anchorId && nodeById.get(anchorId)?.kind === "concept";
  for (const e of graph.edges) {
    if (businessFocus && !["EXTENDS","DECLARES_RELATIONSHIP","HAS_ROLE","IDENTIFIED_BY"].includes(e.type)) continue;
    const a = adj.get(e.source) ?? [];
    a.push(e.target);
    adj.set(e.source, a);
    const b = adj.get(e.target) ?? [];
    b.push(e.source);
    adj.set(e.target, b);
  }

  const candidateIds = new Set<string>();
  if (anchorId) {
    let frontier = new Set<string>([anchorId]);
    candidateIds.add(anchorId);
    for (let step = 0; step < hops; step++) {
      const next = new Set<string>();
      for (const id of frontier) {
        for (const nb of adj.get(id) ?? []) {
          const nbNode = nodeById.get(nb);
          if (!nbNode) continue;
          if (!includeBuiltins && nbNode.conceptType === "BuiltIn" && nb !== anchorId) {
            continue;
          }
          if (
            !includeValueTypes &&
            nbNode.kind === "concept" &&
            nbNode.conceptType === "ValueType" &&
            nb !== anchorId
          ) {
            continue;
          }
          if (!candidateIds.has(nb)) {
            candidateIds.add(nb);
            next.add(nb);
          }
          // Expand across ontology_relationship connector nodes so 1-hop reaches connected EntityTypes
          if (nbNode.kind === "ontology_relationship") {
            for (const roleTarget of adj.get(nb) ?? []) {
              const rtNode = nodeById.get(roleTarget);
              if (!rtNode) continue;
              if (!includeBuiltins && rtNode.conceptType === "BuiltIn") continue;
              if (
                !includeValueTypes &&
                rtNode.kind === "concept" &&
                rtNode.conceptType === "ValueType"
              ) {
                continue;
              }
              if (!candidateIds.has(roleTarget)) {
                candidateIds.add(roleTarget);
                next.add(roleTarget);
              }
            }
          }
        }
      }
      frontier = next;
    }
  } else {
    for (const n of graph.nodes) {
      if (n.conceptType === "BuiltIn" && !includeBuiltins) continue;
      candidateIds.add(n.id);
    }
  }

  const orderedCandidates = [...candidateIds]
    .map((id) => nodeById.get(id))
    .filter((n): n is CanonicalNode => n !== undefined);

  const totalMatchingNodes = orderedCandidates.length;
  const truncated = totalMatchingNodes > MAX_VISIBLE_GRAPH_NODES;
  const visibleSlice = orderedCandidates.slice(0, MAX_VISIBLE_GRAPH_NODES);
  const visibleIdSet = new Set(visibleSlice.map((n) => n.id));

  const projectedNodes = visibleSlice.map(toProjectedNode);
  const projectedEdges: ProjectedEdge[] = graph.edges
    .filter((e) => visibleIdSet.has(e.source) && visibleIdSet.has(e.target))
    .map(toProjectedEdge);

  const tableRows: ProjectionTableRow[] = [
    ...projectedNodes.map((n) => ({
      id: n.id,
      itemType: "node" as const,
      kind: n.conceptType ?? n.kind,
      layer: n.layer,
      label: n.label,
      qualifiedName: n.qualifiedName ?? n.id,
      summary: n.definition,
      provenanceLabel: n.provenanceLabel
    })),
    ...projectedEdges.map((e) => ({
      id: e.id,
      itemType: "edge" as const,
      kind: e.type,
      layer: e.layer,
      label: e.label,
      qualifiedName: `${e.source} → ${e.target}`,
      summary: `${e.type} (${e.layer})`,
      provenanceLabel: e.provenanceLabel ?? e.layer
    }))
  ];

  const warnings: string[] = [];
  if (truncated) {
    warnings.push(
      `Graph projection capped at ${MAX_VISIBLE_GRAPH_NODES} of ${totalMatchingNodes} matching nodes per performance budget.`
    );
  }

  return {
    viewType: "concept_neighborhood",
    anchorNodeId: anchorId,
    nodes: projectedNodes,
    edges: projectedEdges,
    tableRows,
    truncated,
    totalMatchingNodes,
    warnings
  };
}

export interface BusinessLineageHop {
  hopIndex: number;
  nodeId: string;
  lane: "source_system" | "domain_concept" | "derivation_or_rule" | "logical_physical";
  label: string;
  summary: string;
  provenanceLabel: string;
}

/**
 * Business Lineage summary builder enforcing strict non-inference (`REQ-BLIN-006`):
 * never guesses source application names from physical `DATABASE.SCHEMA.TABLE` identifiers.
 */
export function projectBusinessLineageSteps(
  graph: CanonicalGraph,
  anchorConceptId: string
): BusinessLineageHop[] {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const anchor = nodeById.get(anchorConceptId);
  if (!anchor) return [];

  const adjacentIds = new Set(graph.edges.flatMap(e => e.source === anchor.id ? [e.target] : e.target === anchor.id ? [e.source] : []));
  const declaredSystems = graph.nodes.filter((n) => n.kind === "external_system" && adjacentIds.has(n.id));
  const hops: BusinessLineageHop[] = [
    {
      hopIndex: 1,
      nodeId: declaredSystems[0]?.id ?? "undeclared:source_system",
      lane: "source_system",
      label: declaredSystems[0]?.label ?? "Source system not declared",
      summary:
        declaredSystems[0]?.definition ??
        "No source application declared for this selection (table names are never guessed as applications).",
      provenanceLabel: declaredSystems[0]
        ? formatProvenanceLabel(declaredSystems[0].provenance)
        : "non-inferred boundary"
    },
    {
      hopIndex: 2,
      nodeId: anchor.id,
      lane: "domain_concept",
      label: anchor.label,
      summary: anchor.definition ?? "No definition declared",
      provenanceLabel: formatProvenanceLabel(anchor.provenance)
    }
  ];

  let idx = 3;
  for (const edge of graph.edges) {
    if (
      (edge.type === "DESCRIBES_DERIVATION_INPUT" ||
        edge.type === "DESCRIBES_DERIVATION_OUTPUT" ||
        edge.type === "APPLIES_RULE") &&
      (edge.source === anchor.id || edge.target === anchor.id)
    ) {
      const otherId = edge.source === anchor.id ? edge.target : edge.source;
      const other = nodeById.get(otherId);
      if (other) {
        hops.push({
          hopIndex: idx++,
          nodeId: other.id,
          lane: "derivation_or_rule",
          label: other.label,
          summary: other.definition ?? "No definition declared",
          provenanceLabel: formatProvenanceLabel(other.provenance)
        });
      }
    }
  }

  return hops;
}

export function summarizeCanonicalGraph(graph: CanonicalGraph): string[] {
  const lines: string[] = [];
  for (const node of graph.nodes) {
    if (node.conceptType === "BuiltIn") continue;
    switch (node.kind) {
      case "domain":
        lines.push(`domain    ${node.qualifiedName ?? node.label}`);
        break;
      case "concept":
        lines.push(
          `concept   ${node.qualifiedName ?? node.label}  [${node.conceptType ?? "Concept"}]`
        );
        break;
      case "ontology_relationship":
        lines.push(
          `rel       ${node.qualifiedName ?? node.label}  arity=${String(node.attributes?.["arity"] ?? 1)} mult=${node.multiplicity ?? "M:N"}`
        );
        break;
      case "dataset":
        lines.push(
          `dataset   ${node.qualifiedName ?? node.label}  source=${String(node.attributes?.["source"] ?? "")}`
        );
        break;
      case "metric":
        lines.push(
          `metric    ${node.qualifiedName ?? node.label}  scope=${String(node.attributes?.["scope"] ?? "model")}`
        );
        break;
      case "ontology_mapping":
        lines.push(
          `mapping   ${node.qualifiedName ?? node.label}${node.attributes?.["isDraftUnbacked"] ? "  [draft]" : ""}`
        );
        break;
      case "vocabulary":
        lines.push(`vocab     ${node.qualifiedName ?? node.label}`);
        break;
      case "profile":
        lines.push(`profile   ${node.qualifiedName ?? node.label}`);
        break;
      case "descriptive_derivation":
        lines.push(`deriv     ${node.qualifiedName ?? node.label}  [descriptive_non_executable]`);
        break;
      case "business_rule":
        lines.push(`rule      ${node.qualifiedName ?? node.label}`);
        break;
      case "use_case_contract":
        lines.push(`contract  ${node.qualifiedName ?? node.label}`);
        break;
      default:
        break;
    }
  }
  return lines;
}
