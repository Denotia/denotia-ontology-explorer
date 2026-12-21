// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { CanonicalGraph, CanonicalNode } from "@denotia/core";
import { CompanionPanel, ConceptDetail } from "./companion-panel.js";

const profileText =
  "profile_id: pl\ncountry_code: PL\nannotations:\n  - concept: ex.Lease\n    local_definition: Local contract meaning\n    custom_note: retained\ncustom_profile_key: visible\n";
const vocabularyText =
  "vocabularies:\n  - id: lease_activity\n    exhaustive: false\n    values:\n      - value: Renewal\n        definition: Continue the agreement\n";
const provenance = {
  origin: "source" as const,
  documentId: "doc:profile",
  relativePath: "profiles/pl/profile.yaml",
  path: "/annotations/0",
  startLine: 3,
  startColumn: 3,
  endLine: 6,
  endColumn: 1
};
const concept: CanonicalNode = {
  id: "concept:ex.Lease",
  kind: "concept",
  layer: "ontological",
  label: "Lease",
  qualifiedName: "ex.Lease",
  localName: "Lease",
  conceptType: "EntityType",
  definition: null,
  provenance: { ...provenance, path: "/ontology/0" }
};
const profile: CanonicalNode = {
  id: "profile:pl",
  kind: "profile",
  layer: "companion",
  label: "Profile: PL",
  qualifiedName: "pl",
  localName: "pl",
  definition: "Polish supplement",
  attributes: {
    countryCode: "PL",
    annotations: [
      {
        targetNodeId: concept.id,
        concept: concept.qualifiedName,
        relationship: null,
        localDefinition: "Local contract meaning",
        labels: { pl: "Umowa najmu" },
        localTerms: { pl: ["umowa najmu"] }
      },
      {
        targetNodeId: concept.id,
        concept: concept.qualifiedName,
        relationship: "lease.rent",
        localDefinition: "Relationship-specific local meaning",
        labels: { pl: "Czynsz umowny" },
        localTerms: { pl: ["czynsz umowny"] }
      }
    ]
  },
  provenance: { ...provenance, path: "/" }
};
const vocabulary: CanonicalNode = {
  id: "vocab:lease_activity",
  kind: "vocabulary",
  layer: "companion",
  label: "lease_activity",
  qualifiedName: "lease_activity",
  localName: "lease_activity",
  attributes: { exhaustive: false },
  provenance: {
    ...provenance,
    documentId: "doc:vocabulary",
    relativePath: "vocabularies/business-vocabularies.yaml",
    path: "/vocabularies/0"
  }
};
const vocabularyValue: CanonicalNode = {
  id: "vocabval:lease_activity::Renewal",
  kind: "vocabulary_value",
  layer: "companion",
  label: "Renewal",
  qualifiedName: "lease_activity.Renewal",
  localName: "Renewal",
  definition: "Continue the agreement",
  provenance: {
    ...provenance,
    documentId: "doc:vocabulary",
    relativePath: "vocabularies/business-vocabularies.yaml",
    path: "/vocabularies/0/values/0",
    startLine: 5
  }
};
const graph: CanonicalGraph = {
  schemaVersion: "2.0.0",
  workspaceId: "companion-panel-test",
  ossieVersionsDetected: [],
  documents: [
    {
      id: "doc:profile",
      name: "profile.yaml",
      relativePath: "profiles/pl/profile.yaml",
      mediaType: "application/yaml",
      detectedKind: "companion_profile",
      schemaVersion: null,
      sha256: "profile",
      byteLength: profileText.length,
      exactText: profileText
    },
    {
      id: "doc:vocabulary",
      name: "business-vocabularies.yaml",
      relativePath: "vocabularies/business-vocabularies.yaml",
      mediaType: "application/yaml",
      detectedKind: "companion_vocabularies",
      schemaVersion: null,
      sha256: "vocabulary",
      byteLength: vocabularyText.length,
      exactText: vocabularyText
    }
  ],
  nodes: [concept, profile, vocabulary, vocabularyValue],
  edges: [
    {
      id: "profile-annotation",
      type: "ANNOTATES_PROFILE",
      layer: "companion",
      origin: "declared",
      source: profile.id,
      target: concept.id,
      label: "profile:pl",
      provenance
    },
    {
      id: "profile-annotation-1",
      type: "ANNOTATES_PROFILE",
      layer: "companion",
      origin: "declared",
      source: profile.id,
      target: concept.id,
      label: "profile:pl",
      provenance: { ...provenance, path: "/annotations/1", startLine: 7 }
    },
    {
      id: "vocabulary-value",
      type: "VOCABULARY_HAS_VALUE",
      layer: "companion",
      origin: "declared",
      source: vocabulary.id,
      target: vocabularyValue.id,
      label: "value",
      provenance: vocabularyValue.provenance
    }
  ],
  diagnostics: []
};

afterEach(cleanup);

describe("concept and companion panels", () => {
  it("[REQ-CON-003] [REQ-DEF-001] [REQ-DEF-004] [REQ-PRO-003] keeps missing base prose separate from profile supplements", () => {
    const markup = renderToStaticMarkup(
      createElement(ConceptDetail, {
        graph,
        conceptId: concept.id,
        profileId: "pl"
      })
    );
    expect(markup).toContain("No definition declared");
    expect(markup).toContain("Ossie description");
    expect(markup).toContain("Profile local_definition");
    expect(markup).toContain("Local contract meaning");
    expect(markup).toContain("Relationship-specific local meaning");
    expect(markup).toContain("does not override the base ontology definition");
  });

  it("[REQ-PRO-004] renders unknown profile keys read-only with source provenance", () => {
    const markup = renderToStaticMarkup(
      createElement(CompanionPanel, {
        graph,
        initialSection: "profiles",
        profileId: "pl"
      })
    );
    expect(markup).toContain("Unknown keys (read-only)");
    expect(markup).toContain("custom_profile_key");
    expect(markup).toContain("/custom_profile_key");
    expect(markup).toContain("profiles/pl/profile.yaml");
    expect(markup).toContain("custom_note");
    expect(markup).toContain("Line/column:</strong> 3:3");
  });

  it("navigates to vocabulary value details and retains their source location", () => {
    const markup = renderToStaticMarkup(
      createElement(CompanionPanel, {
        graph,
        evidence: { records: [], unknownFields: [], unavailableDocumentIds: [] },
        initialSection: "vocabularies-glossary",
        selectedItemId: vocabularyValue.id
      })
    );
    expect(markup).toContain("Selected item details");
    expect(markup).toContain("Value definition");
    expect(markup).toContain("Continue the agreement");
    expect(markup).toContain("business-vocabularies.yaml");
    expect(markup).toContain("/vocabularies/0/values/0");
  });

  it("uses worker-supplied evidence without requiring raw document text in the graph", () => {
    const graphWithoutRawText: CanonicalGraph = {
      ...graph,
      documents: graph.documents.map((document) => {
        const { exactText: _exactText, ...metadata } = document;
        return metadata;
      })
    };
    const workerEvidence = {
      records: [],
      unknownFields: [
        {
          nodeId: profile.id,
          ownerPath: "/",
          key: "worker_extension",
          value: "kept in worker evidence",
          provenance: {
            ...provenance,
            path: "/worker_extension"
          }
        }
      ],
      unavailableDocumentIds: []
    };
    const markup = renderToStaticMarkup(
      createElement(CompanionPanel, {
        graph: graphWithoutRawText,
        evidence: workerEvidence,
        initialSection: "profiles",
        profileId: "pl"
      })
    );
    expect(markup).toContain("worker_extension");
    expect(markup).toContain("kept in worker evidence");
    expect(markup).toContain("/worker_extension");
    expect(markup).toContain("profiles/pl/profile.yaml");
    expect(markup).not.toContain(profileText);
  });

  it("pages companion cards and keeps the rendered inventory bounded", () => {
    const profiles: CanonicalNode[] = Array.from({length:53},(_,index) => ({
      ...profile,
      id:`profile:${index}`,
      label:`Profile ${String(index).padStart(2,"0")}`,
      qualifiedName:`profile-${index}`,
      provenance:{...provenance,path:`/profiles/${index}`}
    }));
    const manyProfiles: CanonicalGraph = {...graph,nodes:[...profiles],edges:[]};
    const {container} = render(createElement(CompanionPanel,{graph:manyProfiles,initialSection:"profiles"}));
    expect(container.querySelectorAll("[data-companion-node-id]")).toHaveLength(50);
    expect(screen.getByText("Inventory page 1 of 2 · 53 items")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Next inventory page"}));
    expect(container.querySelectorAll("[data-companion-node-id]")).toHaveLength(3);
    expect(screen.getByText("Inventory page 2 of 2 · 53 items")).toBeTruthy();
  });

  it("groups glossary items once by target labels in deterministic order", () => {
    const targets: CanonicalNode[] = [
      {...concept,id:"concept:z",label:"Z target",qualifiedName:"Z.target"},
      {...concept,id:"concept:a",label:"A target",qualifiedName:"A.target"}
    ];
    const terms: CanonicalNode[] = [
      {...vocabulary,id:"glossary:z",kind:"glossary_term",label:"Z term",qualifiedName:"Z term"},
      {...vocabulary,id:"glossary:a",kind:"glossary_term",label:"A term",qualifiedName:"A term"}
    ];
    const targetEdges = [
      {...graph.edges[0]!,id:"designates-z",type:"DESIGNATES_TERM" as const,source:"glossary:z",target:"concept:z"},
      {...graph.edges[0]!,id:"designates-a",type:"DESIGNATES_TERM" as const,source:"glossary:a",target:"concept:a"}
    ];
    const groupedGraph: CanonicalGraph = {...graph,nodes:[...targets,...terms],edges:targetEdges};
    const {container} = render(createElement(CompanionPanel,{graph:groupedGraph,initialSection:"vocabularies-glossary"}));
    const labels = Array.from(container.querySelectorAll("details > summary"),summary=>summary.textContent);
    expect(labels).toEqual(["A.target","Z.target"]);
    expect(container.querySelector("details > ul")?.textContent).toContain("A term");
  });
});
