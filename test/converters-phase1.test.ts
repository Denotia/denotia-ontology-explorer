import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { buildCanonicalGraph } from "@denotia/core";
import {
  exportToDbml,
  exportToJsonSchema,
  exportToMermaid,
  exportToOdcs,
  exportToOssieSql2026,
  upgradeYamlDocumentTo03
} from "@denotia/converters-local";
import { validateAgainstSchema } from "../packages/core/src/schema-test-utils.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const read = (path: string): string => readFileSync(resolve(root, path), "utf8");
const graph = buildCanonicalGraph(
  [
    {
      relativePath: "flights.ontology.yaml",
      name: "flights.ontology.yaml",
      text: read("fixtures/ossie-flights/flights.ontology.yaml")
    },
    {
      relativePath: "flights.semantic_model.yaml",
      name: "flights.semantic_model.yaml",
      text: read("fixtures/ossie-flights/flights.semantic_model.yaml")
    }
  ],
  { workspaceId: "converter-test" }
);
const typedGraph = buildCanonicalGraph(
  [
    {
      relativePath: "typed-model.yaml",
      name: "typed-model.yaml",
      text: [
        'version: "0.3.0.dev0"',
        "name: Typed model",
        "datasets:",
        "  - name: Orders",
        "    source: ORDERS",
        "    primary_key: [id]",
        "    fields:",
        "      - name: id",
        "        datatype: Integer",
        "        expression:",
        "          sql: id",
        "      - name: amount",
        "        datatype: Decimal",
        "        expression:",
        "          sql: amount",
        ""
      ].join("\n")
    }
  ],
  { workspaceId: "typed-converter-test" }
);
const relationalGraph = buildCanonicalGraph(
  [
    {
      relativePath: "relations.semantic_model.yaml",
      name: "relations.semantic_model.yaml",
      text: [
        'version: "0.3.0.dev0"',
        "name: Relations",
        "datasets:",
        "  - name: Orders",
        "    fields:",
        "      - name: customer_id",
        "        datatype: String",
        "      - name: id",
        "        datatype: Integer",
        "  - name: Customers",
        "    fields:",
        "      - name: id",
        "        datatype: Integer",
        "relationships:",
        "  - name: order_customer",
        "    from: Orders",
        "    to: Customers",
        "    from_columns: [customer_id]",
        "    to_columns: [id]",
        "    cardinality: ManyToOne",
        ""
      ].join("\n")
    }
  ],
  { workspaceId: "odcs-relations-test" }
);

describe("bounded Phase 1 converters", () => {
  it("[REQ-CNV-002] keeps same-named datasets from separate semantic models isolated", () => {
    const twoModels = buildCanonicalGraph([
      {
        relativePath: "sales.yaml",
        name: "sales.yaml",
        text: [
          'version: "0.3.0.dev0"',
          "name: Sales",
          "datasets:",
          "  - name: Orders",
          "    source: S_ORDERS",
          "    fields:",
          "      - name: sales_id",
          "        datatype: Integer",
          "        expression:",
          "          sql: sales_id"
        ].join("\n")
      },
      {
        relativePath: "billing.yaml",
        name: "billing.yaml",
        text: [
          'version: "0.3.0.dev0"',
          "name: Billing",
          "datasets:",
          "  - name: Orders",
          "    source: B_ORDERS",
          "    fields:",
          "      - name: invoice_id",
          "        datatype: Integer",
          "        expression:",
          "          sql: invoice_id"
        ].join("\n")
      }
    ]);

    const dbml = exportToDbml(twoModels).outputArtifacts[0]!.content;
    expect(dbml).toContain('Table "Billing.Orders"');
    expect(dbml).toContain('Table "Sales.Orders"');
    expect(dbml).not.toContain('Table "Orders"');

    const schema = JSON.parse(exportToJsonSchema(twoModels).outputArtifacts[0]!.content) as {
      $defs: Record<string, unknown>;
    };
    expect(Object.keys(schema.$defs)).toContain("Billing.Orders");
    expect(Object.keys(schema.$defs)).toContain("Sales.Orders");

    const sql = exportToOssieSql2026(twoModels).outputArtifacts[0]!.content;
    expect(sql).toContain('CREATE TABLE "Billing.Orders"');
    expect(sql).toContain('CREATE TABLE "Sales.Orders"');
  });

  it("[REQ-CNV-002] exports deterministic DBML from canonical logical evidence and reports omitted semantics", () => {
    const report = exportToDbml(typedGraph);
    expect(report.targetFormat).toBe("dbml");
    expect(report.outputArtifacts[0]?.content).toContain('Table "Typed model.Orders"');
    expect(report.outputArtifacts[0]?.content).toContain('"id" integer [pk]');
    expect(report.lossless).toBe(false);
    expect(report.unconvertibleItems.some((item) => item.reason.includes("expressions"))).toBe(true);
    expect(exportToDbml(typedGraph).outputArtifacts).toEqual(report.outputArtifacts);
  });

  it("[REQ-CNV-002] exports Draft 2020-12 object schemas and identifies unsupported graph constructs", () => {
    const report = exportToJsonSchema(typedGraph);
    const schema = JSON.parse(report.outputArtifacts[0]!.content) as {
      $schema: string;
      $defs: Record<string, { properties?: Record<string, unknown> }>;
    };
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$defs["Typed model.Orders"]?.properties).toHaveProperty("amount");
    expect(report.lossless).toBe(false);
    expect(report.unconvertibleItems.length).toBeGreaterThan(0);
    const contract = JSON.parse(read("contracts/conversion-report.schema.json"));
    expect(validateAgainstSchema(contract, report)).toEqual([]);
  });

  it("[REQ-CNV-002] exports ODCS v3.1 contracts with logical fields and primary-key fidelity", () => {
    const report = exportToOdcs(typedGraph);
    const contract = parseDocument(report.outputArtifacts[0]!.content).toJS() as {
      apiVersion: string;
      kind: string;
      status: string;
      schema: {
        name: string;
        logicalType: string;
        physicalName?: string;
        properties: { name: string; logicalType: string; primaryKey?: boolean; primaryKeyPosition?: number }[];
      }[];
    };

    expect(report.targetFormat).toBe("odcs-v3.1.0");
    expect(report.outputArtifacts[0]?.fileName).toBe("data-contract.odcs.yaml");
    expect(contract).toMatchObject({
      apiVersion: "v3.1.0",
      kind: "DataContract",
      status: "draft",
      schema: [{
        name: "Orders",
        logicalType: "object",
        physicalName: "ORDERS"
      }]
    });
    expect(contract.schema[0]?.properties).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "id", logicalType: "integer", primaryKey: true, primaryKeyPosition: 1 }),
      expect.objectContaining({ name: "amount", logicalType: "number" })
    ]));
    expect(report.lossless).toBe(false);
    expect(report.unconvertibleItems.some((item) => item.reason.includes("expressions"))).toBe(true);
    expect(report.unconvertibleItems.some((item) => item.reason.includes("generated values 1.0.0 and draft"))).toBe(true);
    expect(validateAgainstSchema(
      JSON.parse(read("contracts/conversion-report.schema.json")),
      report
    )).toEqual([]);
    expect(exportToOdcs(typedGraph).outputArtifacts).toEqual(report.outputArtifacts);
  });

  it("[REQ-CNV-002] maps dataset joins to ODCS foreign-key references without hiding cardinality loss", () => {
    const report = exportToOdcs(relationalGraph);
    const contract = parseDocument(report.outputArtifacts[0]!.content).toJS() as {
      schema: { name: string; relationships?: { from: string; to: string }[] }[];
    };

    expect(contract.schema.find((schema) => schema.name === "Orders")?.relationships).toEqual([
      { from: "Orders.customer_id", to: "Customers.id" }
    ]);
    expect(report.unconvertibleItems.some((item) => item.reason.includes("cardinality"))).toBe(true);
    expect(report.unconvertibleItems.some((item) => item.reason.includes("Field expressions"))).toBe(false);
  });

  it("[REQ-CNV-002] emits bounded OSSIE_SQL_2026 table DDL without treating ontology relationships as SQL", () => {
    const report = exportToOssieSql2026(typedGraph);
    expect(report.outputArtifacts[0]?.content).toContain('CREATE TABLE "Typed model.Orders"');
    expect(report.outputArtifacts[0]?.content).toContain('"amount" Decimal');
    expect(report.lossless).toBe(false);
    expect(exportToOssieSql2026(graph).unconvertibleItems.some((item) =>
      item.reason.includes("ontology_relationship")
    )).toBe(
      true
    );
    expect(validateAgainstSchema(
      JSON.parse(read("contracts/conversion-report.schema.json")),
      report
    )).toEqual([]);
  });

  it("[REQ-CNV-004] reports omitted metadata and graph constructs across existing exporters", () => {
    const logicalGraph = structuredClone(typedGraph);
    const dataset = logicalGraph.nodes.find((node) => node.kind === "dataset");
    expect(dataset).toBeDefined();
    dataset!.annotations = { source_note: "must not disappear" };
    dataset!.definition = "A description not represented by relational DDL.";
    const reports = [exportToDbml(logicalGraph), exportToJsonSchema(logicalGraph), exportToOssieSql2026(logicalGraph)];
    for (const report of reports) {
      expect(report.unconvertibleItems.some((item) => item.reason.includes("dataset annotations"))).toBe(true);
      expect(validateAgainstSchema(
        JSON.parse(read("contracts/conversion-report.schema.json")),
        report
      )).toEqual([]);
    }
    expect(reports[0]?.unconvertibleItems.some((item) => item.reason.includes("definition"))).toBe(true);
    expect(reports[1]?.unconvertibleItems.some((item) => item.reason.includes("definition"))).toBe(false);
    expect(reports[2]?.unconvertibleItems.some((item) => item.reason.includes("definition"))).toBe(true);

    const ontologicalGraph = structuredClone(graph);
    const concept = ontologicalGraph.nodes.find((node) => node.kind === "concept" && node.conceptType === "EntityType");
    expect(concept).toBeDefined();
    concept!.annotations = { source_note: "not emitted by Mermaid" };
    concept!.synonyms = ["alternate"];
    const mermaid = exportToMermaid(ontologicalGraph);
    expect(mermaid.carriedViaAnnotationsCount).toBe(0);
    expect(mermaid.unconvertibleItems.some((item) => item.reason.includes("annotations"))).toBe(true);
    expect(mermaid.unconvertibleItems.some((item) => item.reason.includes("synonyms"))).toBe(true);
    expect(validateAgainstSchema(
      JSON.parse(read("contracts/conversion-report.schema.json")),
      mermaid
    )).toEqual([]);
  });

  it("[REQ-CNV-003] extracts embedded mappings only with explicit source metadata and preserves the original ontology", () => {
    const source = read("fixtures/ossie-embedded/sales.embedded.yaml");
    const report = upgradeYamlDocumentTo03("sales.embedded.yaml", source);
    expect(report.outputArtifacts.map((artifact) => artifact.fileName)).toEqual([
      "sales.embedded.yaml",
      "ossie-schema.json",
      "mapping.json"
    ]);
    expect(report.outputArtifacts[0]?.content).toContain("ontology_mappings:");
    const model = JSON.parse(report.outputArtifacts[1]!.content) as Record<string, unknown>;
    const mapping = JSON.parse(report.outputArtifacts[2]!.content) as {
      ontology_ref: { name: string };
      semantic_model_ref: { iri: string };
      concept_mappings: unknown[];
    };
    expect(model["version"]).toBe("0.3.0.dev0");
    expect(mapping.ontology_ref.name).toBe("sales_embedded");
    expect(mapping.semantic_model_ref.iri).toBe("ossie-schema.json");
    expect(mapping.concept_mappings.length).toBeGreaterThan(0);
  });

  it("[REQ-CNV-004] reports incomplete embedded mapping metadata without dropping original information", () => {
    const report = upgradeYamlDocumentTo03(
      "draft.ontology.yaml",
      [
        'version: "0.2.0.dev0"',
        "name: Draft",
        "ontology: []",
        "ontology_mappings:",
        "  - name: partial",
        "    concept_mappings: []",
        ""
      ].join("\n")
    );
    expect(report.lossless).toBe(false);
    expect(report.unconvertibleItems[0]?.sourcePath).toBe("/ontology_mappings/0");
    expect(report.outputArtifacts).toHaveLength(1);
    expect(report.outputArtifacts[0]?.content).toContain("ontology_mappings:");
    expect(validateAgainstSchema(
      JSON.parse(read("contracts/conversion-report.schema.json")),
      report
    )).toEqual([]);
  });
});
