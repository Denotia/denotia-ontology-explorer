import { GraphLookup, type CanonicalGraph, type CanonicalNode, type RoleBinding } from "@denotia/core";

export interface IncomingRelationshipRole {
  readonly relationship: CanonicalNode;
  readonly role: RoleBinding;
}

export interface ConceptRelationshipGroups {
  readonly declared: readonly CanonicalNode[];
  readonly incoming: readonly IncomingRelationshipRole[];
  readonly inherited: readonly CanonicalNode[];
}

/**
 * Collect the relationship declarations relevant to one concept from the
 * canonical graph. The graph already contains resolved role and inheritance
 * edges, so this helper does not inspect source YAML or infer relationships.
 */
export function getConceptRelationshipGroups(
  graph: CanonicalGraph,
  conceptId: string
): ConceptRelationshipGroups {
  const lookup = GraphLookup.for(graph);
  const declared: CanonicalNode[] = [];
  for (const e of lookup.adjacent.get(conceptId) ?? []) {
    if (e.source !== conceptId || e.type !== "DECLARES_RELATIONSHIP") continue;
    const n = lookup.nodes.get(e.target);
    if (n?.kind === "ontology_relationship") declared.push(n);
  }
  const declaredIds = new Set(declared.map((relationship) => relationship.id));
  const ancestors = hierarchyClosure(lookup, conceptId, "parents");
  const inherited = ancestors.flatMap(n => lookup.owned.get(n.id) ?? []).filter(n => !declaredIds.has(n.id));
  return { declared, incoming: lookup.incomingRoles.get(conceptId) ?? [], inherited };
}

export function hierarchyClosure(lookup: GraphLookup, conceptId: string, direction: "parents" | "children"): CanonicalNode[] {
  const seen = new Set([conceptId]);
  const result: CanonicalNode[] = [], pending = [conceptId];
  for (let i = 0; i < pending.length; i++) {
    const id = pending[i]!;
    for (const e of lookup.adjacent.get(id) ?? []) {
      if (e.type !== "EXTENDS") continue;
      const [from, to] = direction === "parents" ? [e.source, e.target] : [e.target, e.source];
      if (from !== id || seen.has(to)) continue;
      seen.add(to);
      pending.push(to);
      const n = lookup.nodes.get(to);
      if (n) result.push(n);
    }
  }
  return result;
}

export type VerbalizationPart =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "concept"; readonly value: string; readonly conceptId: string };

/**
 * Turn only resolved canonical role placeholders into navigable chips.
 * Unresolved placeholders remain literal text and are never guessed.
 */
export function tokenizeVerbalization(
  verbalization: string,
  relationship: CanonicalNode,
  graph: CanonicalGraph
): VerbalizationPart[] {
  const parts: VerbalizationPart[] = [];
  const roles = relationship.roles ?? [];
  const matches = verbalization.matchAll(/\{([^{}]+)\}/g);
  let offset = 0;

  for (const match of matches) {
    const fullMatch = match[0];
    const body = match[1];
    const start = match.index;
    if (body === undefined || start === undefined) continue;
    if (start > offset) parts.push({ type: "text", value: verbalization.slice(offset, start) });

    const colon = body.lastIndexOf(":");
    const conceptRef = colon >= 0 ? body.slice(0, colon) : body;
    const roleName = colon >= 0 ? body.slice(colon + 1) : null;
    const targetRole = roles.find((role) => {
      if (roleName !== null && role.roleName !== roleName) return false;
      const concept = GraphLookup.for(graph).nodes.get(role.conceptId);
      return (
        concept?.qualifiedName === conceptRef ||
        concept?.localName === conceptRef ||
        concept?.label === conceptRef
      );
    });

    if (targetRole) {
      parts.push({ type: "concept", value: fullMatch, conceptId: targetRole.conceptId });
    } else {
      parts.push({ type: "text", value: fullMatch });
    }
    offset = start + fullMatch.length;
  }

  if (offset < verbalization.length) {
    parts.push({ type: "text", value: verbalization.slice(offset) });
  }
  return parts;
}

export interface ProvenanceExcerpt {
  readonly documentName: string;
  readonly relativePath: string;
  readonly pointerPath: string;
  readonly startLine: number | null;
  readonly endLine: number | null;
  readonly lines: readonly { readonly number: number; readonly text: string }[];
}

export function getProvenanceExcerpt(
  graph: CanonicalGraph,
  node: CanonicalNode
): ProvenanceExcerpt | null {
  const provenance = node.provenance;
  if (provenance.origin !== "source") return null;
  const document = graph.documents.find((item) => item.id === provenance.documentId);
  if (!document) return null;

  const startLine = provenance.startLine ?? null;
  const endLine = provenance.endLine ?? startLine;
  const lines: { number: number; text: string }[] = [];
  if (document.exactText !== undefined && startLine !== null) {
    const sourceLines = document.exactText.split(/\r?\n/);
    const excerptEnd = Math.min(endLine ?? startLine, startLine + 7, sourceLines.length);
    for (let number = startLine; number <= excerptEnd; number++) {
      const text = sourceLines[number - 1];
      if (text !== undefined) lines.push({ number, text });
    }
  }

  return {
    documentName: document.name,
    relativePath: document.relativePath,
    pointerPath: provenance.path,
    startLine,
    endLine,
    lines
  };
}
