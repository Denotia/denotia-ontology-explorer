import { describe, expect, it } from "vitest";
import {
  projectDerivationLineage,
  projectConceptOverview,
  projectDomainMap,
  projectThreeLayerMapping,
  type CanonicalEdge,
  type CanonicalGraph,
  type CanonicalNode,
  type LayerKind,
  type NodeKind
} from "@denotia/core";

const provenance = {
  origin: "source" as const,
  documentId: "doc:test",
  relativePath: "test.json",
  path: "/"
};

function node(
  id: string,
  kind: NodeKind,
  layer: LayerKind,
  label = id
): CanonicalNode {
  return { id, kind, layer, label, provenance };
}

function edge(
  id: string,
  type: CanonicalEdge["type"],
  layer: LayerKind,
  source: string,
  target: string
): CanonicalEdge {
  return {
    id,
    type,
    layer,
    origin: "declared",
    source,
    target,
    provenance
  };
}

function graph(nodes: CanonicalNode[], edges: CanonicalEdge[] = []): CanonicalGraph {
  return {
    schemaVersion: "2.0.0",
    workspaceId: "workspace:test",
    ossieVersionsDetected: [],
    documents: [],
    nodes,
    edges,
    diagnostics: []
  };
}

function expectRowsMatchProjection(projection: ReturnType<typeof projectDomainMap>): void {
  expect(projection.tableRows.map((row) => row.id)).toEqual([
    ...projection.nodes.map((item) => item.id),
    ...projection.edges.map((item) => item.id)
  ]);
  expect(projection.tableRows.map((row) => row.itemType)).toEqual([
    ...projection.nodes.map(() => "node"),
    ...projection.edges.map(() => "edge")
  ]);
}

describe("pure canonical graph projections", () => {
  it("[REQ-CON-007] opens on business concepts and named binary relations, not value or mapping declarations", () => {
    const entity = (id: string): CanonicalNode => ({...node(id,"concept","ontological"), conceptType:"EntityType"});
    const input = graph([entity("Kit"),entity("Component"),{...entity("Weight"),conceptType:"ValueType"},
      {...node("part","ontology_relationship","ontological","part of"),
        roles:["Component","Kit"].map((conceptId,position)=>({conceptId,position,roleName:null,implicitFirstRole:position===0}))}]);
    const overview = projectConceptOverview(input);
    expect(overview.anchorNodeId).toBeNull();
    expect(overview.nodes.map(n=>n.id)).toEqual(["Component","Kit"]);
    expect(overview.edges).toMatchObject([{id:"part",source:"Component",target:"Kit",label:"part of",provenanceLabel:"test.json"}]);
    expectRowsMatchProjection(overview);
    const many = projectConceptOverview(graph(Array.from({length:15},(_,i)=>entity(String(i)))));
    expect(many.nodes).toHaveLength(12);
    expect(many.totalMatchingNodes).toBe(15);
    expect(many.truncated).toBe(true);
    expect(projectConceptOverview(graph([])).nodes).toEqual([]);
  });
  it("[REQ-VIEW-001] projects only declared domain dependencies and retains isolated domains", () => {
    const input = graph(
      [
        node("domain:leases", "domain", "companion"),
        node("domain:asset", "domain", "companion"),
        node("concept:Lease", "concept", "ontological")
      ],
      [
        edge(
          "dep:lease-asset",
          "DOMAIN_DEPENDS_ON",
          "companion",
          "domain:leases",
          "domain:asset"
        ),
        edge("not-a-domain-edge", "EXTENDS", "ontological", "concept:Lease", "domain:leases")
      ]
    );

    const projection = projectDomainMap(input);
    expect(projection.viewType).toBe("domain_map");
    expect(projection.nodes.map((item) => item.id)).toEqual([
      "domain:asset",
      "domain:leases"
    ]);
    expect(projection.edges.map((item) => item.id)).toEqual(["dep:lease-asset"]);
    expect(
      projection.tableRows.find((row) => row.id === "dep:lease-asset")?.provenanceLabel
    ).toBe("test.json");
    expectRowsMatchProjection(projection);
  });

  it("[REQ-MAP-001] visualizes only explicit mapping, logical-field, and physical-source edges", () => {
    const input = graph(
      [
        node("concept:Lease", "concept", "ontological", "Lease"),
        node("concept:Unmapped", "concept", "ontological", "Unmapped"),
        node("rel:lease.owner", "ontology_relationship", "ontological", "owner"),
        node("rel:lease.rent", "ontology_relationship", "ontological", "rent"),
        node("cm:lease", "concept_mapping", "logical", "Lease mapping"),
        node("dataset:lease", "dataset", "logical", "lease"),
        node("field:lease.id", "field", "logical", "id"),
        node("phys:CORE.LEASE", "physical_relation", "physical", "CORE.LEASE")
      ],
      [
        edge("map:lease", "MAPS_CONCEPT_TO_DATASET", "logical", "cm:lease", "concept:Lease"),
        edge(
          "map:rent",
          "MAPS_RELATIONSHIP_ROLE",
          "logical",
          "cm:lease",
          "rel:lease.owner"
        ),
        edge("field:map", "REFERENCES_FIELD", "logical", "cm:lease", "field:lease.id"),
        edge(
          "has-field",
          "DATASET_HAS_FIELD",
          "logical",
          "dataset:lease",
          "field:lease.id"
        ),
        edge(
          "source",
          "BACKED_BY_PHYSICAL",
          "physical",
          "dataset:lease",
          "phys:CORE.LEASE"
        ),
        edge("must-not-infer", "EXTENDS", "ontological", "concept:Lease", "concept:Unmapped")
      ]
    );

    const projection = projectThreeLayerMapping(input);
    expect(projection.viewType).toBe("three_layer_mapping");
    expect(projection.edges.map((item) => item.id)).toEqual([
      "field:map",
      "has-field",
      "map:lease",
      "map:rent",
      "source"
    ]);
    expect(projection.tableRows.find((row) => row.id === "concept:Lease")?.summary).toContain(
      "Coverage: mapped"
    );
    expect(
      projection.tableRows.find((row) => row.id === "concept:Unmapped")?.summary
    ).toContain("Coverage: unmapped");
    expect(
      projection.tableRows.find((row) => row.id === "field:lease.id")?.summary
    ).toContain("Coverage: mapped");
    expect(
      projection.tableRows.find((row) => row.id === "phys:CORE.LEASE")?.summary
    ).toContain("Coverage: mapped");
    expectRowsMatchProjection(projection);
  });

  it("[REQ-MAP-005] reports unmapped ontology relationships, datasets, and fields without fabricating coverage", () => {
    const input = graph([
      node("rel:unmapped", "ontology_relationship", "ontological", "unmapped relationship"),
      node("dataset:unmapped", "dataset", "logical", "unmapped dataset"),
      node("field:unmapped.value", "field", "logical", "unmapped field"),
      node("phys:UNKNOWN", "physical_relation", "physical", "UNKNOWN")
    ]);

    const projection = projectThreeLayerMapping(input);
    for (const id of [
      "rel:unmapped",
      "dataset:unmapped",
      "field:unmapped.value",
      "phys:UNKNOWN"
    ]) {
      expect(projection.tableRows.find((row) => row.id === id)?.summary).toContain(
        "Coverage: unmapped"
      );
    }
    expect(projection.edges).toEqual([]);
    expectRowsMatchProjection(projection);
  });

  it("[REQ-DER-002] traverses descriptive lineage upstream and downstream using declared input/output edges", () => {
    const input = graph(
      [
        node("concept:Rent", "concept", "ontological", "Rent"),
        node("drv:annualize", "descriptive_derivation", "companion", "Annualize"),
        node("concept:AnnualRent", "concept", "ontological", "Annual rent"),
        node("term:rent", "glossary_term", "companion", "Rent")
      ],
      [
        edge(
          "input",
          "DESCRIBES_DERIVATION_INPUT",
          "companion",
          "concept:Rent",
          "drv:annualize"
        ),
        edge(
          "output",
          "DESCRIBES_DERIVATION_OUTPUT",
          "companion",
          "drv:annualize",
          "concept:AnnualRent"
        ),
        edge(
          "not-lineage",
          "DESIGNATES_TERM",
          "companion",
          "term:rent",
          "concept:Rent"
        )
      ]
    );

    const upstream = projectDerivationLineage(input, {
      anchorNodeId: "concept:AnnualRent",
      direction: "upstream"
    });
    expect(upstream.nodes.map((item) => item.id)).toEqual([
      "concept:AnnualRent",
      "drv:annualize",
      "concept:Rent"
    ]);
    expect(upstream.edges.map((item) => item.id)).toEqual(["input", "output"]);

    const downstream = projectDerivationLineage(input, {
      anchorNodeId: "concept:Rent",
      direction: "downstream"
    });
    expect(downstream.nodes.map((item) => item.id)).toEqual([
      "concept:Rent",
      "drv:annualize",
      "concept:AnnualRent"
    ]);
    expectRowsMatchProjection(upstream);
    expectRowsMatchProjection(downstream);
  });

  it("[REQ-DER-003] terminates deterministically on recursive dependencies and respects direction and hop limits", () => {
    const input = graph(
      [
        node("field:a", "field", "logical"),
        node("field:b", "field", "logical"),
        node("field:c", "field", "logical")
      ],
      [
        edge("a-from-b", "DERIVES_FROM", "logical", "field:a", "field:b"),
        edge("b-from-a", "DERIVES_FROM", "logical", "field:b", "field:a"),
        edge("c-from-b", "DERIVES_FROM", "logical", "field:c", "field:b")
      ]
    );
    const upstream = projectDerivationLineage(input, {
      anchorNodeId: "field:a",
      direction: "upstream"
    });
    const bounded = projectDerivationLineage(input, {
      anchorNodeId: "field:a",
      direction: "downstream",
      maxHops: 1
    });

    expect(upstream.nodes.map((item) => item.id)).toEqual(["field:a", "field:b"]);
    expect(upstream.edges.map((item) => item.id)).toEqual(["a-from-b", "b-from-a"]);
    expect(bounded.nodes.map((item) => item.id)).toEqual(["field:a", "field:b"]);
    expectRowsMatchProjection(upstream);
    expectRowsMatchProjection(bounded);
  });

  it("[REQ-DER-005] does not infer derivation lineage from matching SQL text or dataset joins", () => {
    const sharedSql = "SELECT amount FROM invoices";
    const left = node("field:left", "field", "logical");
    left.attributes = { expression: { sql: sharedSql } };
    const right = node("field:right", "field", "logical");
    right.attributes = { expression: { sql: sharedSql } };
    const input = graph(
      [
        left,
        right,
        node("dataset:invoices", "dataset", "logical"),
        node("dataset:payments", "dataset", "logical")
      ],
      [
        edge(
          "join",
          "DATASET_JOIN",
          "logical",
          "dataset:payments",
          "dataset:invoices"
        )
      ]
    );

    const projection = projectDerivationLineage(input);
    expect(projection.nodes).toEqual([]);
    expect(projection.edges).toEqual([]);
    expectRowsMatchProjection(projection);
  });

  it("[REQ-VIEW-005] caps visible graph nodes at 500 while keeping table rows in exact graph parity", () => {
    const nodes = Array.from({ length: 510 }, (_, index) =>
      node(`domain:${String(index).padStart(3, "0")}`, "domain", "companion")
    );
    const edges = nodes.slice(1).map((current, index) =>
      edge(
        `dependency:${String(index).padStart(3, "0")}`,
        "DOMAIN_DEPENDS_ON",
        "companion",
        nodes[index]!.id,
        current.id
      )
    );
    const projection = projectDomainMap(graph(nodes, edges));

    expect(projection.truncated).toBe(true);
    expect(projection.totalMatchingNodes).toBe(510);
    expect(projection.nodes).toHaveLength(500);
    expect(projection.tableRows).toHaveLength(
      projection.nodes.length + projection.edges.length
    );
    expectRowsMatchProjection(projection);
  });
});
