import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildCanonicalGraph,
  projectDerivationLineage,
  projectThreeLayerMapping,
  type CanonicalGraph,
  type WorkspaceFileInput
} from "@denotia/core";
import { checkWorkspacePath, loadWorkspaceInputsFromPath } from "@denotia/core/cli";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function read(relativePath: string): string {
  return readFileSync(resolve(root, relativePath), "utf8");
}

function flightsGraph(): CanonicalGraph {
  const paths = [
    "fixtures/ossie-flights/flights.ontology.yaml",
    "fixtures/ossie-flights/flights.semantic_model.yaml",
    "fixtures/ossie-flights/flights.mapping.yaml"
  ];
  const inputs: WorkspaceFileInput[] = paths.map((relativePath) => {
    const name = relativePath.split("/").at(-1)!;
    return { relativePath: name, name, text: read(relativePath) };
  });
  return buildCanonicalGraph(inputs, { workspaceId: "workspace:flights-s3" });
}

function nodeById(graph: CanonicalGraph, id: string) {
  const found = graph.nodes.find((node) => node.id === id);
  expect(found, `expected canonical node ${id}`).toBeDefined();
  return found!;
}

describe("S3 mapping, dataset, and derivation semantics", () => {
  it("[REQ-MAP-004] keeps status contracts with repeated folder names distinct", () => {
    const graph = buildCanonicalGraph([
      {
        relativePath: "a/billing/field-status.yaml",
        name: "field-status.yaml",
        text: JSON.stringify([{ source: "ledger", source_field: "amount", status: "GAP" }])
      },
      {
        relativePath: "b/billing/field-status.yaml",
        name: "field-status.yaml",
        text: JSON.stringify([{ source: "ledger", source_field: "amount", status: "GAP" }])
      }
    ]);

    const contracts = graph.nodes.filter((node) => node.kind === "use_case_contract");
    const statuses = graph.nodes.filter((node) => node.kind === "source_field_status");
    expect(contracts).toHaveLength(2);
    expect(statuses).toHaveLength(2);
    expect(new Set(contracts.map((node) => node.id)).size).toBe(2);
    expect(new Set(statuses.map((node) => node.id)).size).toBe(2);
    expect(new Set(graph.edges.filter((edge) => edge.type === "BINDS_CONTRACT").map((edge) => edge.id)).size).toBe(2);
  });

  it("[REQ-MAP-001] [REQ-MAP-002] preserves object/referent trees and flattens link mappings into ordered role tuples", () => {
    const graph = flightsGraph();
    const flightId = "concept:Flights::Flight";
    const departureDelayId = `${flightId}#rel:departure_delay`;
    const mappedLink = graph.nodes.find(
      (node) =>
        node.kind === "link_mapping_node" &&
        node.attributes?.["relationshipId"] === departureDelayId
    );

    expect(graph.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(mappedLink).toBeDefined();
    expect(mappedLink?.attributes?.["treeDepth"]).toBe(2);
    expect(mappedLink?.attributes?.["roleTupleComplete"]).toBe(true);
    expect(mappedLink?.attributes?.["roleBindings"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          position: 0,
          conceptId: flightId,
          expression: null,
          referentMappings: expect.arrayContaining([
            expect.objectContaining({ relationship: "id", expression: "FLIGHT.id" })
          ])
        }),
        expect.objectContaining({
          position: 1,
          conceptId: "concept:Flights::Delay",
          expression: "FLIGHT.dep_delay"
        })
      ])
    );
    expect(
      graph.edges.find(
        (edge) =>
          edge.type === "MAPS_RELATIONSHIP_ROLE" &&
          edge.source === mappedLink?.id &&
          edge.target === departureDelayId
      )?.metadata?.["roleTupleComplete"]
    ).toBe(true);
    expect(
      graph.edges.some(
        (edge) =>
          edge.type === "REFERENCES_FIELD" &&
          edge.source === mappedLink?.id &&
          edge.target === "field:Flights semantic model::FLIGHT.dep_delay" &&
          edge.metadata?.["mappingKind"] === "link_object_mapping"
      )
    ).toBe(true);

    const airportMapping = graph.nodes.find(
      (node) => node.kind === "concept_mapping" && node.localName === "Airport"
    );
    expect(airportMapping?.attributes?.["objectMappings"]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          referent_mappings: expect.arrayContaining([
            expect.objectContaining({ relationship: "code", expression: "AIRPORT.code" })
          ])
        })
      ])
    );
    expect(
      graph.edges.some(
        (edge) =>
          edge.type === "RESOLVES_REFERENT" &&
          edge.metadata?.["mappingKind"] === "object_mapping" &&
          edge.metadata?.["expression"] === "AIRPORT.code"
      )
    ).toBe(true);
  });

  it("[REQ-MAP-003] [REQ-MAP-005] exposes mapping evidence and exact rows to the synchronized projection", () => {
    const graph = flightsGraph();
    const projection = projectThreeLayerMapping(graph);
    const departureDelayId = "concept:Flights::Flight#rel:departure_delay";
    const projectedLink = projection.nodes.find(
      (node) =>
        node.kind === "link_mapping_node" &&
        node.attributes?.["relationshipId"] === departureDelayId
    );

    expect(projectedLink?.attributes?.["roleBindings"]).toHaveLength(2);
    expect(
      projection.edges.find(
        (edge) =>
          edge.type === "REFERENCES_FIELD" &&
          edge.source === projectedLink?.id &&
          edge.target === "field:Flights semantic model::FLIGHT.dep_delay"
      )?.metadata?.["expression"]
    ).toBe("FLIGHT.dep_delay");
    expect(projection.tableRows.map((row) => row.id)).toEqual([
      ...projection.nodes.map((node) => node.id),
      ...projection.edges.map((edge) => edge.id)
    ]);
  });

  it("[REQ-MAP-003] binds n-ary relationship roles from link-mapping tree prefixes in position order", () => {
    const ontology = {
      version: "0.3.0.dev0",
      name: "Nary",
      ontology: [
        {
          concept: "Flight",
          type: "EntityType",
          identify_by: ["id"],
          relationships: [
            { name: "id", roles: [{ concept: "String" }] },
            {
              name: "registers",
              roles: [
                { concept: "DateTime" },
                { concept: "DegreesLongitude" }
              ]
            }
          ]
        },
        { concept: "DegreesLongitude", type: "ValueType", extends: ["Decimal"] }
      ]
    };
    const mapping = {
      version: "0.2.0.dev0",
      name: "nary-draft",
      ontology_ref: { name: "Nary", iri: "./nary.ontology.yaml" },
      concept_mappings: [
        {
          concept: "Flight",
          link_mappings: [
            {
              object_mapping: {
                referent_mappings: [{ relationship: "id", expression: "FLIGHT.id" }]
              },
              children: [
                {
                  object_mapping: { concept: "DateTime", expression: "FLIGHT.recorded_at" },
                  children: [
                    {
                      relationship: "registers",
                      object_mapping: {
                        concept: "DegreesLongitude",
                        expression: "FLIGHT.longitude"
                      }
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };
    const graph = buildCanonicalGraph([
      {
        relativePath: "nary.ontology.yaml",
        name: "nary.ontology.yaml",
        text: JSON.stringify(ontology)
      },
      {
        relativePath: "nary.mapping.yaml",
        name: "nary.mapping.yaml",
        text: JSON.stringify(mapping)
      }
    ]);
    const relationshipId = "concept:Nary::Flight#rel:registers";
    const linkNode = graph.nodes.find(
      (node) =>
        node.kind === "link_mapping_node" &&
        node.attributes?.["relationshipId"] === relationshipId
    );
    const tuple = linkNode?.attributes?.["roleBindings"] as
      | { position: number; conceptId: string; expression: string | null }[]
      | undefined;
    expect(tuple?.map((binding) => binding.position)).toEqual([0, 1, 2]);
    expect(tuple?.map((binding) => binding.expression)).toEqual([
      null,
      "FLIGHT.recorded_at",
      "FLIGHT.longitude"
    ]);
    expect(linkNode?.attributes?.["roleTupleComplete"]).toBe(true);
    expect(graph.edges.find(
      (edge) => edge.type === "MAPS_RELATIONSHIP_ROLE" && edge.target === relationshipId
    )?.metadata?.["arity"]).toBe(3);
  });

  it("[REQ-MAP-002] requires referent mappings for direct entity expressions without a simple value identifier", () => {
    const ontology = {
      version: "0.3.0.dev0",
      name: "People",
      ontology: [
        {
          concept: "Person",
          type: "EntityType",
          identify_by: ["first_name", "last_name"],
          relationships: [
            { name: "first_name", roles: [{ concept: "String" }] },
            { name: "last_name", roles: [{ concept: "String" }] }
          ]
        }
      ]
    };
    const mapping = {
      version: "0.3.0.dev0",
      name: "people_map",
      ontology_ref: { name: "People", iri: "./people.ontology.yaml" },
      semantic_model_ref: { name: "PeopleModel", iri: "./people.semantic_model.yaml" },
      concept_mappings: [
        { concept: "Person", object_mappings: [{ expression: "PEOPLE.id" }] }
      ]
    };
    const semanticModel = {
      version: "0.3.0.dev0",
      name: "PeopleModel",
      datasets: [
        {
          name: "PEOPLE",
          source: "PEOPLE",
          fields: [{ name: "id", expression: { sql: "id" } }]
        }
      ]
    };
    const graph = buildCanonicalGraph([
      {
        relativePath: "people.ontology.yaml",
        name: "people.ontology.yaml",
        text: JSON.stringify(ontology)
      },
      {
        relativePath: "people.semantic_model.yaml",
        name: "people.semantic_model.yaml",
        text: JSON.stringify(semanticModel)
      },
      {
        relativePath: "people.mapping.yaml",
        name: "people.mapping.yaml",
        text: JSON.stringify(mapping)
      }
    ]);
    expect(
      graph.diagnostics.some(
        (diagnostic) => diagnostic.ruleId === "MAP_ENTITY_REQUIRES_REFERENT"
      )
    ).toBe(true);
  });

  it("[REQ-MAP-004] canonicalizes field-status ledgers and reports imported mapping path/name mismatches", () => {
    const enterpriseFiles = loadWorkspaceInputsFromPath(
      resolve(root, "fixtures/property-lease")
    );
    const enterprise = buildCanonicalGraph(enterpriseFiles, {
      workspaceId: "workspace:enterprise-s3"
    });
    const mappedLedger = enterprise.nodes.find(
      (node) =>
        node.kind === "source_field_status" &&
        node.attributes?.["sourceField"] === "usage_category"
    );
    expect(mappedLedger?.attributes).toMatchObject({
      disposition: "MAPPED",
      targetConceptId: "concept:property.lease.lease_resource",
      targetRelationshipId: "concept:property.lease.lease_resource#rel:permitted_use"
    });
    expect(
      enterprise.edges.some(
        (edge) =>
          edge.type === "CORRESPONDS_SOURCE_FIELD" &&
          edge.source === mappedLedger?.id &&
          edge.target === "concept:property.lease.lease_resource#rel:permitted_use" &&
          edge.metadata?.["disposition"] === "MAPPED"
      )
    ).toBe(true);
    const draftMap = enterprise.nodes.find(
      (node) => node.kind === "ontology_mapping" && node.localName === "asset-catalog"
    );
    expect(draftMap?.attributes).toMatchObject({
      isDraftUnbacked: true,
      semanticModelRefStatus: "draft_unbacked"
    });
    const coverageProjection = projectThreeLayerMapping(enterprise);
    expect(
      coverageProjection.tableRows.find(
        (row) => row.id === "concept:property.asset.listing"
      )?.summary
    ).toContain("Coverage: draft/unbacked");

    const mismatchInputs: WorkspaceFileInput[] = [
      {
        relativePath: "flights.ontology.yaml",
        name: "flights.ontology.yaml",
        text: read("fixtures/ossie-flights/flights.ontology.yaml")
      },
      {
        relativePath: "flights.semantic_model.yaml",
        name: "flights.semantic_model.yaml",
        text: read("fixtures/ossie-flights/flights.semantic_model.yaml")
      },
      {
        relativePath: "mapping.yaml",
        name: "mapping.yaml",
        text: JSON.stringify({
          version: "0.3.0.dev0",
          name: "mismatched_refs",
          ontology_ref: { name: "Not Flights", iri: "./flights.ontology.yaml" },
          semantic_model_ref: {
            name: "Not the Flights model",
            iri: "./flights.semantic_model.yaml"
          },
          concept_mappings: []
        })
      }
    ];
    const mismatched = buildCanonicalGraph(mismatchInputs);
    const refDiagnostics = mismatched.diagnostics.filter(
      (diagnostic) => diagnostic.ruleId === "MAP_UNRESOLVED_DOCUMENT_REF"
    );
    expect(refDiagnostics).toHaveLength(2);
    expect(refDiagnostics.every((diagnostic) => diagnostic.severity === "error")).toBe(true);
    expect(
      nodeById(mismatched, "mapping:mismatched_refs").attributes
    ).toMatchObject({
      ontologyRefStatus: "path_name_mismatch",
      semanticModelRefStatus: "path_name_mismatch"
    });
  });

  it("[REQ-DER-001] [REQ-DER-002] resolves formal Ossie paths and carries mapped fields through lineage projections", () => {
    const graph = flightsGraph();
    const airportAverageId =
      "concept:Flights::Airport#rel:average_departure_delay";
    const dependency = graph.edges.find(
      (edge) =>
        edge.type === "DERIVES_FROM" &&
        edge.source === airportAverageId &&
        edge.target === "concept:Flights::Flight#rel:departure_delay"
    );
    expect(dependency?.metadata?.["expression"]).toContain("AVG[Flight.departure_delay");
    expect(
      nodeById(graph, airportAverageId).attributes?.["derivedByDetails"]
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ parseStatus: "parsed", raw: expect.stringContaining("AVG[") })
      ])
    );

    const projection = projectDerivationLineage(graph, {
      anchorNodeId: airportAverageId,
      direction: "upstream"
    });
    expect(
      projection.nodes.some(
        (node) =>
          node.kind === "field" &&
          node.id === "field:Flights semantic model::FLIGHT.dep_delay"
      )
    ).toBe(true);
    expect(
      projection.edges.some(
        (edge) =>
          edge.type === "MAPS_RELATIONSHIP_ROLE" &&
          edge.target === "concept:Flights::Flight#rel:departure_delay"
      )
    ).toBe(true);
    expect(
      projection.edges.some(
        (edge) =>
          edge.type === "BACKED_BY_PHYSICAL" &&
          edge.target === "phys:DATABASE.SCHEMA.FLIGHTS"
      )
    ).toBe(true);
  });

  it("[REQ-DER-005] ignores ontology paths inside strings and comments", () => {
    const ontology = {
      version: "0.3.0.dev0",
      name: "Path Tokens",
      ontology: [
        {
          concept: "Person",
          type: "EntityType",
          relationships: [
            { name: "parent", roles: [{ concept: "Person" }] },
            {
              name: "derived",
              roles: [{ concept: "Person" }],
              derived_by: [
                "'Person.single_quoted' + \"Person.double_quoted\" /* Person.block_comment */ -- Person.line_comment\nPerson.parent"
              ]
            }
          ]
        }
      ]
    };
    const graph = buildCanonicalGraph([
      {
        relativePath: "path-tokens.ontology.json",
        name: "path-tokens.ontology.json",
        text: JSON.stringify(ontology)
      }
    ]);
    const derivedId = "concept:Path Tokens::Person#rel:derived";
    const details = nodeById(graph, derivedId).attributes?.["derivedByDetails"] as
      | { parseStatus: string; unresolvedPaths: string[] }[]
      | undefined;

    expect(details).toEqual([
      expect.objectContaining({ parseStatus: "parsed", unresolvedPaths: [] })
    ]);
    expect(
      graph.edges.filter((edge) => edge.type === "DERIVES_FROM" && edge.source === derivedId)
    ).toEqual([
      expect.objectContaining({
        target: "concept:Path Tokens::Person#rel:parent",
        metadata: expect.objectContaining({ referencedPath: "Person.parent" })
      })
    ]);
  });

  it("[REQ-DER-003] detects recursive and multi-node formal cycles without unbounded lineage traversal", () => {
    const text = `version: 0.3.0.dev0
name: Cycle Ontology
ontology:
  - concept: Person
    type: EntityType
    relationships:
      - name: ancestor_of
        roles:
          - concept: Person
            name: ancestor
        derived_by:
          - "Person.ancestor_of"
      - name: parent_of
        roles:
          - concept: Person
            name: child
        derived_by:
          - "Person.child_of"
      - name: child_of
        roles:
          - concept: Person
            name: parent
        derived_by:
          - "Person.parent_of"
`;
    const graph = buildCanonicalGraph([
      { relativePath: "cycle.ontology.yaml", name: "cycle.ontology.yaml", text }
    ]);
    const ancestor = graph.nodes.find(
      (node) => node.kind === "ontology_relationship" && node.localName === "ancestor_of"
    );
    const parent = graph.nodes.find(
      (node) => node.kind === "ontology_relationship" && node.localName === "parent_of"
    );
    const child = graph.nodes.find(
      (node) => node.kind === "ontology_relationship" && node.localName === "child_of"
    );
    expect(
      graph.edges.find(
        (edge) => edge.type === "DERIVES_FROM" && edge.source === ancestor?.id
      )?.metadata?.["isRecursive"]
    ).toBe(true);
    expect(parent?.attributes?.["derivationCycle"]).toBe(true);
    expect(child?.attributes?.["derivationCycle"]).toBe(true);
    expect(
      graph.edges.some(
        (edge) =>
          edge.type === "DERIVES_FROM" &&
          edge.metadata?.["isCycleEdge"] === true &&
          (edge.source === parent?.id || edge.source === child?.id)
      )
    ).toBe(true);
    const projection = projectDerivationLineage(graph, {
      anchorNodeId: parent?.id ?? null,
      direction: "both",
      maxHops: 30
    });
    expect(projection.nodes.length).toBeLessThanOrEqual(3);
    expect(projection.edges.length).toBeGreaterThan(0);
  });

  it("[REQ-DER-004] [REQ-DER-005] [REQ-DER-006] preserves descriptive guards, portable SQL, opaque expressions, and metric grain", () => {
    const enterprise = checkWorkspacePath(resolve(root, "fixtures/property-lease"));
    const descriptive = nodeById(
      enterprise.canonicalGraph,
      "drv:property.lease.drv.periodic_rent_from_unit_rate"
    );
    expect(descriptive.attributes).toMatchObject({
      executionClass: "descriptive_non_executable",
      status: "descriptive_non_executable",
      portability: "portable_arithmetic",
      conditionsAndGuards: expect.arrayContaining([
        expect.stringContaining("LUMP_SUM")
      ]),
      unitAndScaleRules: expect.arrayContaining([
        expect.stringContaining("currency and period")
      ])
    });
    const describedProjection = projectDerivationLineage(enterprise.canonicalGraph, {
      anchorNodeId: descriptive.id,
      direction: "both"
    });
    expect(
      describedProjection.nodes.find((node) => node.id === descriptive.id)?.attributes?.[
        "executionClass"
      ]
    ).toBe("descriptive_non_executable");
    expect(
      describedProjection.edges.find(
        (edge) => edge.type === "DESCRIBES_DERIVATION_OUTPUT"
      )?.metadata?.["executionClass"]
    ).toBe("descriptive_non_executable");

    const semanticModel = {
      version: "0.3.0.dev0",
      name: "SalesModel",
      datasets: [
        {
          name: "Sales",
          source: "WAREHOUSE.SALES",
          fields: [
            { name: "id", datatype: "Integer", expression: { sql: "id" } },
            { name: "amount", datatype: "Decimal", expression: { sql: "amount" } },
            {
              name: "revenue",
              datatype: "Decimal",
              expression: { sql: "Sales.amount * 2" }
            },
            {
              name: "broken",
              expression: { sql: "Sales.amount + Sales.missing" }
            },
            {
              name: "vendor_only",
              expression: {
                nonportable_dialects: [{ dialect: "VENDOR_SQL", sql: "amount * 2" }]
              }
            },
            {
              name: "created_at",
              datatype: "DateTime",
              expression: { sql: "created_at" }
            }
          ],
          metrics: [
            {
              name: "total",
              expression: { sql: "SUM(Sales.amount)" },
              extended_metadata: { hidden: true, group_labels: ["finance"] }
            }
          ]
        },
        {
          name: "Region",
          source: "WAREHOUSE.REGION",
          fields: [{ name: "id", datatype: "Integer", expression: { sql: "id" } }]
        }
      ],
      relationships: [
        { name: "sales_region", from: "Sales", to: "Region", from_columns: ["id"], to_columns: ["id"] }
      ],
      metrics: [
        {
          name: "cross_dataset_total",
          expression: { sql: "AGG(Sales.total)" },
          extended_metadata: { desired_direction: "maximize", group_labels: ["finance"] }
        }
      ]
    };
    const modelGraph = buildCanonicalGraph([
      {
        relativePath: "sales.semantic_model.yaml",
        name: "sales.semantic_model.yaml",
        text: JSON.stringify(semanticModel)
      }
    ]);
    const revenue = nodeById(modelGraph, "field:SalesModel::Sales.revenue");
    const broken = nodeById(modelGraph, "field:SalesModel::Sales.broken");
    const vendorOnly = nodeById(modelGraph, "field:SalesModel::Sales.vendor_only");
    expect(revenue.attributes).toMatchObject({ parseStatus: "parsed" });
    expect(
      modelGraph.edges.some(
        (edge) =>
          edge.type === "REFERENCES_FIELD" &&
          edge.source === revenue.id &&
          edge.target === "field:SalesModel::Sales.amount" &&
          edge.metadata?.["dialect"] === "OSSIE_SQL_2026"
      )
    ).toBe(true);
    expect(broken.attributes).toMatchObject({ parseStatus: "opaque" });
    expect(
      modelGraph.edges.some((edge) => edge.source === broken.id && edge.type === "REFERENCES_FIELD")
    ).toBe(false);
    expect(vendorOnly.attributes).toMatchObject({ parseStatus: "opaque" });
    expect(
      modelGraph.edges.some(
        (edge) => edge.source === vendorOnly.id && edge.type === "REFERENCES_FIELD"
      )
    ).toBe(false);
    expect(
      nodeById(modelGraph, "field:SalesModel::Sales.created_at").attributes?.["dimension"]
    ).toMatchObject({ declaredIsTime: null, effectiveIsTime: true });

    const datasetMetric = nodeById(modelGraph, "metric:SalesModel::Sales.total");
    const modelMetric = nodeById(modelGraph, "metric:SalesModel::cross_dataset_total");
    expect(datasetMetric.attributes).toMatchObject({
      scope: "dataset",
      grain: { scope: "dataset", datasetId: "dataset:SalesModel::Sales" },
      extendedMetadata: { hidden: true, group_labels: ["finance"] }
    });
    expect(modelMetric.attributes).toMatchObject({
      scope: "model",
      grain: { scope: "model", datasetIds: ["dataset:SalesModel::Sales"] },
      extendedMetadata: { desired_direction: "maximize" }
    });
    expect(
      modelGraph.edges.some(
        (edge) =>
          edge.type === "EVALUATES_METRIC" &&
          edge.source === modelMetric.id &&
          edge.target === datasetMetric.id
      )
    ).toBe(true);
    expect(
      nodeById(modelGraph, "dsrel:SalesModel::sales_region").attributes
    ).toMatchObject({
      declaredCardinality: null,
      effectiveCardinality: "ManyToOne"
    });
  });
});
