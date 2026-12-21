import { describe, expect, it } from "vitest";
import {
  createSearchIndex,
  searchCanonicalGraph,
  tokenizeSearchText
} from "../packages/core/src/search.js";
import type { CanonicalGraph, CanonicalNode } from "../packages/core/src/types.js";
import type { SearchFacets } from "../packages/core/src/search.js";

const source = (documentId: string, startOffset = 0, endOffset = 100) => ({
  origin: "source" as const,
  documentId,
  relativePath: `${documentId}.yaml`,
  path: "/",
  startOffset,
  endOffset
});

function node(
  id: string,
  kind: CanonicalNode["kind"],
  label: string,
  extra: Partial<CanonicalNode> = {}
): CanonicalNode {
  return {
    id,
    kind,
    layer: kind === "concept" || kind === "ontology_relationship" ? "ontological" : "companion",
    label,
    provenance: source("model"),
    ...extra
  };
}

function graph(
  nodes: CanonicalNode[],
  edges: CanonicalGraph["edges"] = [],
  diagnostics: CanonicalGraph["diagnostics"] = []
): CanonicalGraph {
  return {
    schemaVersion: "2.0.0",
    workspaceId: "test",
    ossieVersionsDetected: [],
    documents: [],
    nodes,
    edges,
    diagnostics
  };
}

describe("bounded core search (S2)", () => {
  it("[REQ-SRH-005] only marks a node for an overlapping or same-path diagnostic", () => {
    const clean = node("concept:clean", "concept", "Clean", {
      provenance: {
        origin: "source",
        documentId: "model",
        relativePath: "model.yaml",
        path: "/ontology/0"
      }
    });
    const searchGraph = graph(
      [clean],
      [],
      [
        {
          severity: "warning",
          stage: "semantic",
          ruleId: "TEST_DIAGNOSTIC",
          message: "Other concept",
          remediation: null,
          location: {
            origin: "source",
            documentId: "model",
            relativePath: "model.yaml",
            path: "/ontology/1"
          }
        }
      ]
    );

    expect(searchCanonicalGraph(searchGraph, "Clean", 10, { status: "has_diagnostics" })).toEqual(
      []
    );
  });

  it("[REQ-SRH-001] indexes profile terms, consolidated glossary synonyms, vocabulary values, and AI context", () => {
    const target = node("concept:lease", "concept", "Lease", {
      conceptType: "EntityType",
      qualifiedName: "property.lease.lease",
      localName: "lease",
      synonyms: ["Lease Contract"],
      attributes: {
        aiContext: { instructions: "contractual arrangement", examples: ["renting agreement"] }
      }
    });
    const term = node("glossary:lease", "glossary_term", "Lease term", {
      synonyms: ["Resource"],
      definition: "A governed lease concept."
    });
    const profile = node("profile:pl", "profile", "Profile: PL", {
      attributes: {
        countryCode: "PL",
        annotations: [
          {
            targetNodeId: target.id,
            labels: { pl: "Wynajmujący" },
            localTerms: { pl: ["Umowa najmu"] }
          }
        ]
      }
    });
    const vocabularyValue = node("vocabval:status::ACTIVE", "vocabulary_value", "ACTIVE", {
      localName: "ACTIVE",
      qualifiedName: "lease_status.ACTIVE"
    });
    const relationship = node(
      "rel:lease",
      "ontology_relationship",
      "holds",
      { verbalizes: ["{Lessee} holds {Lease}"] }
    );
    const searchGraph = graph(
      [target, term, profile, vocabularyValue, relationship],
      [
        {
          id: "designates",
          type: "DESIGNATES_TERM",
          layer: "companion",
          origin: "declared",
          source: term.id,
          target: target.id,
          provenance: source("glossary")
        }
      ]
    );

    const cases = [
      ["resource", target.id, "synonyms"],
      ["wynajmujacy", target.id, "profileTerms"],
      ["umowa najmu", target.id, "profileTerms"],
      ["active", vocabularyValue.id, "vocabularyValues"],
      ["contractual arrangement", target.id, "aiExamples"],
      ["lessee holds lease", relationship.id, "verbalizes"]
    ] as const;
    for (const [query, expectedId, field] of cases) {
      const hit = searchCanonicalGraph(searchGraph, query)[0];
      expect(hit?.nodeId, `query ${query}`).toBe(expectedId);
      expect(hit?.matches.some((match) => match.field === field), `field for ${query}`).toBe(true);
    }
    expect(searchCanonicalGraph(searchGraph, "Resource")[0]?.group).toBe("business_concepts");
    expect(searchCanonicalGraph(searchGraph, "Resource")[0]?.matches[0]?.value).toBe("Resource");
  });

  it("[REQ-SRH-002] applies deterministic exact, prefix, token, typo, and IRI/code matching rules", () => {
    const exact = node("c:short", "concept", "Lease", {
      conceptType: "EntityType",
      qualifiedName: "property.lease"
    });
    const longer = node("c:long", "concept", "Lease Event", {
      conceptType: "EntityType",
      qualifiedName: "property.lease.event"
    });
    const typo = node("c:typo", "concept", "CancelationReason", {
      conceptType: "ValueType",
      qualifiedName: "lease.CancelationReason"
    });
    const iri = node("c:iri", "concept", "Person", {
      conceptType: "EntityType",
      iri: { raw: "foaf:Person", expanded: "http://xmlns.com/foaf/0.1/Person" }
    });
    const code = node("v:code", "vocabulary_value", "12345", {
      localName: "12345",
      qualifiedName: "codes.12345"
    });
    const searchGraph = graph([exact, longer, typo, iri, code]);

    expect(searchCanonicalGraph(searchGraph, "Lease")[0]?.nodeId).toBe(exact.id);
    expect(searchCanonicalGraph(searchGraph, "leas")[0]?.nodeId).toBe(exact.id);
    expect(searchCanonicalGraph(searchGraph, "lease event")[0]?.nodeId).toBe(longer.id);
    expect(searchCanonicalGraph(searchGraph, "cancelationreaso")[0]?.nodeId).toBe(typo.id);
    expect(searchCanonicalGraph(searchGraph, "foaf:Person")[0]?.nodeId).toBe(iri.id);
    expect(searchCanonicalGraph(searchGraph, "foaf:Perso")[0]?.matches[0]?.matchClass).toBe("prefix");
    expect(searchCanonicalGraph(searchGraph, "foaf:Persom")).toEqual([]);
    expect(searchCanonicalGraph(searchGraph, "12346")).toEqual([]);
    expect(tokenizeSearchText("CancelationReason")).toEqual([
      "cancelationreason",
      "cancelation",
      "reason"
    ]);
  });

  it("[REQ-SRH-003] places canonical node kinds in their specified result groups", () => {
    const fixtures = [
      [node("concept", "concept", "Thing", { conceptType: "EntityType" }), "business_concepts"],
      [node("relationship", "ontology_relationship", "Thing"), "relationships"],
      [node("vocabulary", "vocabulary", "Thing"), "vocabulary_and_glossary"],
      [node("metric", "metric", "Thing"), "metrics_and_derivations"],
      [node("dataset", "dataset", "Thing"), "datasets_and_fields"]
    ] as const;
    const results = searchCanonicalGraph(graph(fixtures.map(([entry]) => entry)), "Thing");
    for (const [entry, expectedGroup] of fixtures) {
      expect(results.find((result) => result.nodeId === entry.id)?.group).toBe(expectedGroup);
    }
  });

  it("[REQ-SRH-004] returns correct UTF-16 highlight spans when ASCII folding changes string length", () => {
    const polish = node("concept:lodz", "concept", "Łódź", {
      conceptType: "EntityType",
      qualifiedName: "Łódź"
    });
    const expanded = node("concept:sharp-s", "concept", "Straße", {
      conceptType: "ValueType"
    });
    const tokenized = node("concept:tokenized", "concept", "Identifier", {
      conceptType: "ValueType",
      qualifiedName: "lease_event"
    });
    const searchGraph = graph([polish, expanded, tokenized]);

    expect(searchCanonicalGraph(searchGraph, "lodz")[0]?.matches[0]?.ranges).toEqual([[0, 4]]);
    expect(searchCanonicalGraph(searchGraph, "strasse")[0]?.matches[0]?.ranges).toEqual([[0, 6]]);
    expect(searchCanonicalGraph(searchGraph, "lodz")[0]?.score).toBe(467);
    expect(searchCanonicalGraph(searchGraph, "lease event")[0]?.matches[0]?.ranges).toEqual([
      [0, 5],
      [6, 11]
    ]);
  });

  it("[REQ-SRH-005] combines optional facets with OR inside each facet and AND across facets", () => {
    const target = node("concept:lease", "concept", "Lease", {
      conceptType: "EntityType",
      domainId: "domain:asset",
      attributes: { status: "working_draft" }
    });
    const globalTarget = node("concept:lease-global", "concept", "Lease", {
      conceptType: "EntityType",
      domainId: "domain:asset"
    });
    const plProfile = node("profile:pl", "profile", "Profile PL", {
      qualifiedName: "pl",
      attributes: {
        countryCode: "PL",
        annotations: [{ targetNodeId: target.id, labels: { pl: "Umowa" } }]
      }
    });
    const dataset = node("dataset:lease", "dataset", "Lease dataset");
    const searchGraph = graph(
      [target, globalTarget, plProfile, dataset],
      [
        {
          id: "maps",
          type: "MAPS_CONCEPT_TO_DATASET",
          layer: "logical",
          origin: "declared",
          source: target.id,
          target: dataset.id,
          provenance: source("model")
        }
      ],
      [
        {
          severity: "warning",
          stage: "semantic",
          ruleId: "TEST_DIAGNOSTIC",
          message: "Synthetic evidence",
          remediation: null,
          location: source("model", 20, 30)
        }
      ]
    );
    const filters: SearchFacets = {
      domain: ["domain:other", "domain:asset"],
      layer: "ontological",
      kind: "EntityType",
      profile: "pl",
      documentId: "model",
      status: ["curated", "working_draft"]
    };

    expect(searchCanonicalGraph(searchGraph, "lease", 50, filters).map((hit) => hit.nodeId)).toEqual([
      target.id
    ]);
    expect(
      searchCanonicalGraph(searchGraph, "lease", 50, {
      ...filters,
      profile: "global",
      status: "has_diagnostics"
      })
      .map((hit) => hit.nodeId)
    ).toEqual([globalTarget.id]);
    expect(searchCanonicalGraph(searchGraph, "lease", 50, { ...filters, status: "mapped" }).map((hit) => hit.nodeId)).toEqual([
      target.id
    ]);
    expect(
      searchCanonicalGraph(searchGraph, "lease", 50, { ...filters, status: "has_diagnostics" }).map(
        (hit) => hit.nodeId
      )
    ).toEqual([target.id]);
    expect(searchCanonicalGraph(searchGraph, "lease", 50, { ...filters, status: "unmapped" })).toEqual(
      []
    );
  });

  it("[REQ-SRH-007] uses the specified score, rounded score, match-class, label-length, and node-id ordering", () => {
    const sameLongerId = node("c:z", "concept", "Rent", {
      conceptType: "EntityType",
      synonyms: ["Lease"]
    });
    const sameShorterId = node("c:a", "concept", "Rent", {
      conceptType: "EntityType",
      synonyms: ["Lease"]
    });
    const longerLabel = node("c:0", "concept", "Longer Alternate Label", {
      conceptType: "EntityType",
      synonyms: ["Lease"]
    });
    const searchGraph = graph([sameLongerId, sameShorterId, longerLabel]);
    const results = createSearchIndex(searchGraph).query("Lease");

    expect(results.map((result) => result.nodeId)).toEqual(["c:a", "c:z", "c:0"]);
    expect(results[0]?.score).toBe(335);
  });

  it("[REQ-SRH-007] applies field weights, multipliers, phrase adjacency, and the uncapped secondary score", () => {
    const target = node("concept:lease-event", "concept", "Lease Event", {
      conceptType: "EntityType",
      qualifiedName: "lease.event"
    });
    const result = searchCanonicalGraph(graph([target]), "lease event")[0];
    expect(result?.matches.map((match) => [match.field, match.matchClass])).toEqual([
      ["preferredLabel", "exact"],
      ["qualifiedName", "token"]
    ]);
    // 100*4 + 0.15*(95*1.6*1.15) + EntityType boost 10.
    expect(result?.score).toBe(441.22);
  });
});
