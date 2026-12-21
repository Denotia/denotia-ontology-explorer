import { describe, expect, it } from "vitest";
import type { CanonicalGraph, CanonicalNode } from "@denotia/core";
import {
  getConceptRelationshipGroups,
  getProvenanceExcerpt,
  tokenizeVerbalization
} from "./relationship-inspector.js";

const sourceProvenance = {
  origin: "source" as const,
  documentId: "doc:ontology",
  relativePath: "sample.ontology.yaml",
  path: "/ontology/1/relationships/0",
  startLine: 3,
  endLine: 4
};

const child: CanonicalNode = {
  id: "concept:Child",
  kind: "concept",
  layer: "ontological",
  label: "Child",
  qualifiedName: "sample.Child",
  localName: "Child",
  conceptType: "EntityType",
  provenance: { ...sourceProvenance, path: "/ontology/1" }
};

const parent: CanonicalNode = {
  id: "concept:Parent",
  kind: "concept",
  layer: "ontological",
  label: "Parent",
  qualifiedName: "sample.Parent",
  localName: "Parent",
  conceptType: "EntityType",
  provenance: { ...sourceProvenance, path: "/ontology/0" }
};

const companion: CanonicalNode = {
  id: "concept:Companion",
  kind: "concept",
  layer: "ontological",
  label: "Companion",
  qualifiedName: "sample.Companion",
  localName: "Companion",
  conceptType: "EntityType",
  provenance: { ...sourceProvenance, path: "/ontology/2" }
};

const makeRelationship = (
  id: string,
  ownerConceptId: string,
  roles: NonNullable<CanonicalNode["roles"]>,
  arity: number,
  multiplicity: CanonicalNode["multiplicity"] = null
): CanonicalNode => ({
  id,
  kind: "ontology_relationship",
  layer: "ontological",
  label: id.slice(id.lastIndexOf(":") + 1),
  qualifiedName: `sample.${id}`,
  localName: id,
  definition: null,
  roles,
  multiplicity,
  verbalizes: ["{sample.Child} partners with {sample.Companion:other} and {Unknown}"],
  attributes: { ownerConceptId, arity },
  provenance: sourceProvenance
});

const inheritedRelationship = makeRelationship(
  "relationship:parentFlag",
  parent.id,
  [{ position: 0, conceptId: parent.id, roleName: null, implicitFirstRole: true }],
  1
);
const declaredRelationship = makeRelationship(
  "relationship:childCompanion",
  child.id,
  [
    { position: 0, conceptId: child.id, roleName: null, implicitFirstRole: true },
    { position: 1, conceptId: companion.id, roleName: "other", implicitFirstRole: false }
  ],
  2,
  "ManyToOne"
);
const graph: CanonicalGraph = {
  schemaVersion: "2.0.0",
  workspaceId: "test",
  ossieVersionsDetected: [],
  documents: [
    {
      id: "doc:ontology",
      name: "Ontology",
      relativePath: "sample.ontology.yaml",
      mediaType: "application/yaml",
      detectedKind: "ossie_ontology",
      schemaVersion: null,
      sha256: "hash",
      byteLength: 30,
      exactText: "ontology:\n  - name: Parent\n  - name: Child\n    relationships:\n      - name: childCompanion\n"
    }
  ],
  nodes: [child, parent, companion, inheritedRelationship, declaredRelationship],
  edges: [
    {
      id: "extends:child-parent",
      type: "EXTENDS",
      layer: "ontological",
      origin: "declared",
      source: child.id,
      target: parent.id,
      provenance: sourceProvenance
    },
    {
      id: "declares:child-rel",
      type: "DECLARES_RELATIONSHIP",
      layer: "ontological",
      origin: "declared",
      source: child.id,
      target: declaredRelationship.id,
      provenance: sourceProvenance
    }
  ],
  diagnostics: []
};

describe("concept relationship inspection", () => {
  it("[REQ-CON-004] groups declared, incoming-role, and inherited relationships with arity and roles", () => {
    const groups = getConceptRelationshipGroups(graph, child.id);
    expect(groups.declared.map((node) => node.id)).toEqual([declaredRelationship.id]);
    expect(groups.incoming).toHaveLength(0);
    expect(groups.inherited.map((node) => node.id)).toEqual([inheritedRelationship.id]);
    expect(groups.declared[0]?.attributes?.["arity"]).toBe(2);
    expect(groups.declared[0]?.multiplicity).toBe("ManyToOne");
    expect(groups.declared[0]?.roles?.[1]?.roleName).toBe("other");
  });

  it("[REQ-CON-004] exposes incoming role participation and unary flag role zero", () => {
    const groups = getConceptRelationshipGroups(graph, companion.id);
    expect(groups.incoming.map(({ relationship, role }) => [relationship.id, role.position])).toEqual([
      [declaredRelationship.id, 1]
    ]);
    expect(inheritedRelationship.roles).toHaveLength(1);
    expect(inheritedRelationship.attributes?.["arity"]).toBe(1);
    expect(inheritedRelationship.multiplicity).toBeNull();
  });

  it("[REQ-CON-009] navigable verbalization tokens resolve by canonical role concept ID and leave unknown placeholders literal", () => {
    expect(tokenizeVerbalization(declaredRelationship.verbalizes?.[0] ?? "", declaredRelationship, graph)).toEqual([
      { type: "concept", value: "{sample.Child}", conceptId: child.id },
      { type: "text", value: " partners with " },
      { type: "concept", value: "{sample.Companion:other}", conceptId: companion.id },
      { type: "text", value: " and " },
      { type: "text", value: "{Unknown}" }
    ]);
  });

  it("extracts a bounded source excerpt from the exact canonical document text", () => {
    const excerpt = getProvenanceExcerpt(graph, declaredRelationship);
    expect(excerpt?.documentName).toBe("Ontology");
    expect(excerpt?.relativePath).toBe("sample.ontology.yaml");
    expect(excerpt?.pointerPath).toBe("/ontology/1/relationships/0");
    expect(excerpt?.lines).toEqual([
      { number: 3, text: "  - name: Child" },
      { number: 4, text: "    relationships:" }
    ]);
  });
});
