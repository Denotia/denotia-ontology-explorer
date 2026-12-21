import { describe, expect, it } from "vitest";
import { parseWorkspaceDocument } from "./parser.js";
import type { CanonicalGraph, CanonicalNode, DocumentKind } from "./types.js";
import { enrichCompanionEvidence } from "./companion-enrichment.js";

const loc = (documentId: string, relativePath: string, path: string) => ({
  origin: "source" as const,
  documentId,
  relativePath,
  path,
  startLine: 1,
  startColumn: 1,
  endLine: 2,
  endColumn: 1
});

const node = (
  id: string,
  kind: CanonicalNode["kind"],
  label: string,
  provenance: CanonicalNode["provenance"],
  properties: Partial<CanonicalNode> = {}
): CanonicalNode => ({
  id,
  kind,
  label,
  layer: kind === "concept" || kind === "ontology_relationship" ? "ontological" : "companion",
  provenance,
  ...properties
});

const documents = [
  {
    id: "doc:profile",
    name: "profile.yaml",
    relativePath: "profiles/pl/profile.yaml",
    mediaType: "application/yaml" as const,
    detectedKind: "companion_profile" as DocumentKind,
    schemaVersion: null,
    sha256: "profile",
    byteLength: 300,
    exactText:
      "profile_id: pl\ncountry_code: PL\ndescription: Polish supplement\nannotations:\n  - concept: ex.Lease\n    local_definition: Local meaning\n    custom_annotation: retained\nvocabularies:\n  - id: regional_terms\ncustom_profile_key: read-only\n"
  },
  {
    id: "doc:standards",
    name: "standards.yaml",
    relativePath: "standards.yaml",
    mediaType: "application/yaml" as const,
    detectedKind: "companion_external_standards" as DocumentKind,
    schemaVersion: null,
    sha256: "standards",
    byteLength: 130,
    exactText:
      "standards:\n  - id: external_rule\n    name: External Rule\n    alignment: candidate\n    applies_to:\n      - concept: ex.Lease\n        relationship: owns\n"
  },
  {
    id: "doc:reference",
    name: "reference-data.yaml",
    relativePath: "reference-data.yaml",
    mediaType: "application/yaml" as const,
    detectedKind: "companion_reference_data" as DocumentKind,
    schemaVersion: null,
    sha256: "reference",
    byteLength: 180,
    exactText:
      "reference_data_id: ref\ncountry_code: PL\nlists:\n  - id: subcategories\n    concept: ex.Lease\n    name_relationship: owns\n    parent:\n      list: categories\n      resolution: unresolved\n    values:\n      - name: Portable\n"
  },
  {
    id: "doc:gaps",
    name: "gaps.yaml",
    relativePath: "gaps.yaml",
    mediaType: "application/yaml" as const,
    detectedKind: "companion_semantic_gaps" as DocumentKind,
    schemaVersion: null,
    sha256: "gaps",
    byteLength: 100,
    exactText:
      "- gap_id: missing_owner\n  candidate_concept: ex.Lease\n  blocking: true\n  reason: Ownership not represented\n"
  }
];

const lease = node(
  "concept:ex.Lease",
  "concept",
  "Lease",
  loc("doc:profile", "profiles/pl/profile.yaml", "/ontology/0"),
  { qualifiedName: "ex.Lease", localName: "Lease", conceptType: "EntityType" }
);
const owns = node(
  "concept:ex.Lease#rel:owns",
  "ontology_relationship",
  "owns",
  loc("doc:profile", "profiles/pl/profile.yaml", "/ontology/0/relationships/0"),
  {
    qualifiedName: "ex.Lease.owns",
    localName: "owns",
    attributes: { ownerConceptId: lease.id, arity: 1 }
  }
);
const graph: CanonicalGraph = {
  schemaVersion: "2.0.0",
  workspaceId: "enrichment-test",
  ossieVersionsDetected: [],
  documents,
  nodes: [
    lease,
    owns,
    node("profile:pl", "profile", "Profile: PL", loc("doc:profile", "profiles/pl/profile.yaml", "/")),
    node("std:external_rule", "external_standard", "External Rule", loc("doc:standards", "standards.yaml", "/standards/0")),
    node(
      "reflist:ref::subcategories",
      "reference_data_list",
      "subcategories",
      loc("doc:reference", "reference-data.yaml", "/lists/0")
    ),
    node("gap:missing_owner", "semantic_gap", "missing_owner", loc("doc:gaps", "gaps.yaml", "/0"))
  ],
  edges: [],
  diagnostics: []
};

describe("companion evidence enrichment", () => {
  it("[REQ-PRO-004] rehydrates unknown profile root and annotation keys with exact source pointers", () => {
    const before = JSON.stringify(graph);
    const result = enrichCompanionEvidence(graph);
    expect(result.unknownFields.map(({ ownerPath, key }) => [ownerPath, key])).toEqual([
      ["/", "custom_profile_key"],
      ["/annotations/0", "custom_annotation"]
    ]);
    expect(result.unknownFields[0]?.provenance.path).toBe("/custom_profile_key");
    expect(result.unknownFields[1]?.provenance.path).toBe("/annotations/0/custom_annotation");
    expect(JSON.stringify(graph)).toBe(before);
  });

  it("[REQ-VOC-001] resolves standards, reference-data, and semantic-gap crosslinks by canonical IDs", () => {
    const result = enrichCompanionEvidence(graph);
    expect(result.records.find((record) => record.kind === "external_standard_target")).toMatchObject({
      nodeId: "std:external_rule",
      targetNodeId: owns.id,
      targetReference: "ex.Lease"
    });
    expect(result.records.find((record) => record.kind === "reference_data_list")).toMatchObject({
      nodeId: "reflist:ref::subcategories",
      targetNodeId: owns.id,
      data: { parent: { list: "categories", resolution: "unresolved" }, values: [{ name: "Portable" }] }
    });
    expect(result.records.find((record) => record.kind === "semantic_gap")).toMatchObject({
      nodeId: "gap:missing_owner",
      targetNodeId: lease.id,
      data: { candidate_concept: "ex.Lease", blocking: true }
    });
  });

  it("reports missing raw documents without inventing unknown keys", () => {
    const graphWithoutText: CanonicalGraph = {
      ...graph,
      documents: [
        {
          id: "doc:profile",
          name: "profile.yaml",
          relativePath: "profiles/pl/profile.yaml",
          mediaType: "application/yaml",
          detectedKind: "companion_profile",
          schemaVersion: null,
          sha256: "profile",
          byteLength: 0
        }
      ]
    };
    const result = enrichCompanionEvidence(graphWithoutText);
    expect(result.unknownFields).toEqual([]);
    expect(result.unavailableDocumentIds).toEqual(["doc:profile"]);
  });

  it("uses worker-retained parsed documents when exactText is omitted from the graph", () => {
    const graphWithoutText: CanonicalGraph = {
      ...graph,
      documents: graph.documents.map((document) => {
        const { exactText: _exactText, ...metadata } = document;
        return metadata;
      })
    };
    const parsedProfile = parseWorkspaceDocument(
      "doc:profile",
      "profiles/pl/profile.yaml",
      "profile.yaml",
      documents[0]!.exactText!
    );
    const result = enrichCompanionEvidence(
      graphWithoutText,
      new Map([[parsedProfile.documentId, parsedProfile]])
    );
    expect(result.unknownFields.map((field) => field.key)).toContain("custom_profile_key");
    expect(JSON.stringify(result)).not.toContain(documents[0]!.exactText);
    expect(result.unavailableDocumentIds).toEqual([
      "doc:standards",
      "doc:reference",
      "doc:gaps"
    ]);
  });
});
