import type { CanonicalGraph } from "@denotia/core";
import { parseDocument, stringify } from "yaml";

export interface ConversionReport {
  sourceFormat: string;
  targetFormat: string;
  lossless: boolean;
  mappedCount: number;
  carriedViaAnnotationsCount: number;
  unconvertibleItems: { sourcePath: string; reason: string }[];
  outputArtifacts: { fileName: string; mediaType: string; content: string }[];
}

export type RdfInputFormat = "turtle" | "jsonld" | "rdfxml";

/**
 * Exports a deterministic `llms.txt` index + `llms-full.txt` semantic digest (`REQ-VIEW-009`).
 */
export function exportAgentContextBundle(graph: CanonicalGraph): {
  llmsTxt: string;
  llmsFullTxt: string;
} {
  const concepts = graph.nodes.filter((n) => n.kind === "concept" && n.conceptType !== "BuiltIn");
  const rels = graph.nodes.filter((n) => n.kind === "ontology_relationship");
  const datasets = graph.nodes.filter((n) => n.kind === "dataset");
  const derivations = graph.nodes.filter((n) => n.kind === "descriptive_derivation");

  const llmsTxt = [
    `# ${graph.workspaceId}`,
    "",
    `> Deterministic semantic index exported by Denotia Ontology Explorer (${concepts.length} concepts, ${rels.length} relationships, ${datasets.length} datasets).`,
    "",
    "## Summary",
    `- Ossie versions: ${graph.ossieVersionsDetected.join(", ") || "companion-only"}`,
    `- Documents: ${graph.documents.length}`,
    `- Concepts: ${concepts.length}`,
    `- Relationships: ${rels.length}`,
    `- Datasets: ${datasets.length}`,
    `- Descriptive Derivations: ${derivations.length}`,
    ""
  ].join("\n");

  const order = <T extends {id:string}>(values: readonly T[]) => [...values].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const fullLines: string[] = [
    `# ${graph.workspaceId} — Full Semantic Specification`,
    "",
    "## Concepts",
    ...order(concepts).map(
      (c) =>
        `- **${c.label}** (\`${c.qualifiedName ?? c.id}\`, ${c.conceptType ?? "Concept"}): ${c.definition ?? "No definition declared"}`
    ),
    "",
    "## Relationships & Verbalizations",
    ...order(rels).map(
      (r) =>
        `- \`${r.qualifiedName ?? r.id}\` [${r.multiplicity ?? "M:N"}]: ${(r.verbalizes ?? []).join(" | ") || "No verbalization"}`
    ),
    "", "## Canonical declarations and source evidence",
    ...order(graph.nodes).map(n => JSON.stringify(n)),
    "", "## Canonical links", ...order(graph.edges).map(e => JSON.stringify(e)),
    "", "## Diagnostics", ...graph.diagnostics.map(d => `${d.location.relativePath}:${d.location.startLine ?? 1}:${d.location.startColumn ?? 1} ${d.severity} ${d.ruleId}: ${d.message}`),
    ""
  ];

  return {
    llmsTxt: llmsTxt + "\n## Declaration index\n" + order(graph.nodes.filter(n => n.kind === "domain" || n.kind === "concept"))
      .map(n => `- ${n.kind}: ${n.label} (${n.qualifiedName ?? n.id})`).join("\n") + "\n",
    llmsFullTxt: fullLines.join("\n")
  };
}

/**
 * Exports an Ossie `CanonicalGraph` to a Mermaid classDiagram (`REQ-CNV-002`, `REQ-CNV-004`).
 */
export function exportToMermaid(graph: CanonicalGraph): ConversionReport {
  const concepts = graph.nodes.filter(
    (n) => n.kind === "concept" && n.conceptType === "EntityType"
  );
  const rels = graph.nodes.filter((n) => n.kind === "ontology_relationship");
  const sanitizeId = (raw: string): string => raw.replace(/[^A-Za-z0-9_]/g, "_");
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];

  const lines = ["classDiagram"];
  for (const c of concepts) {
    lines.push(`  class ${sanitizeId(c.qualifiedName ?? c.id)}["${c.label}"]`);
    if (c.definition) unconvertibleItems.push({ sourcePath: sourcePath(c), reason: "Concept definition is not emitted in the Mermaid class diagram." });
    if (c.annotations && Object.keys(c.annotations).length > 0) unconvertibleItems.push({ sourcePath: sourcePath(c), reason: "Concept annotations are not included in Mermaid output." });
    if (c.synonyms?.length) unconvertibleItems.push({ sourcePath: sourcePath(c), reason: "Concept synonyms are not included in Mermaid output." });
    if (c.iri) unconvertibleItems.push({ sourcePath: sourcePath(c), reason: "Concept IRI is not included in Mermaid output." });
  }
  for (const r of rels) {
    if ((r.roles?.length ?? 0) === 2) {
      const r0 = graph.nodes.find((n) => n.id === r.roles?.[0]?.conceptId);
      const r1 = graph.nodes.find((n) => n.id === r.roles?.[1]?.conceptId);
      if (r0?.conceptType === "EntityType" && r1?.conceptType === "EntityType") {
        lines.push(
          `  ${sanitizeId(r0.qualifiedName ?? r0.id)} --> ${sanitizeId(r1.qualifiedName ?? r1.id)} : ${r.localName ?? r.label}`
        );
        if (r.definition) unconvertibleItems.push({ sourcePath: sourcePath(r), reason: "Relationship definition is not emitted in the Mermaid diagram." });
        if (r.annotations && Object.keys(r.annotations).length > 0) unconvertibleItems.push({ sourcePath: sourcePath(r), reason: "Relationship annotations are not included in Mermaid output." });
        if (r.multiplicity !== null && r.multiplicity !== undefined) unconvertibleItems.push({ sourcePath: sourcePath(r), reason: "Relationship multiplicity is not shown in Mermaid output." });
        if (r.verbalizes?.length) unconvertibleItems.push({ sourcePath: sourcePath(r), reason: "Relationship verbalizations are not emitted; only the relationship name is shown." });
      } else {
        unconvertibleItems.push({ sourcePath: sourcePath(r), reason: "Relationship endpoint(s) are not exported EntityType concepts." });
      }
    } else {
      unconvertibleItems.push({ sourcePath: sourcePath(r), reason: "Only binary ontology relationships are shown in this Mermaid projection." });
    }
  }

  appendUnrepresentedGraphContent(
    graph,
    new Set(["concept", "ontology_relationship"]),
    new Set(["EXTENDS", "DECLARES_RELATIONSHIP", "HAS_ROLE"]),
    "Mermaid class diagram",
    unconvertibleItems
  );
  appendOmittedNodeMetadata(graph, new Set(["concept", "ontology_relationship"]), "Mermaid", unconvertibleItems);
  appendOmittedEdgeMetadata(graph, new Set(["EXTENDS", "DECLARES_RELATIONSHIP", "HAS_ROLE"]), "Mermaid", unconvertibleItems);
  for (const concept of graph.nodes.filter((node) => node.kind === "concept" && node.conceptType !== "EntityType" && node.conceptType !== "BuiltIn")) {
    unconvertibleItems.push({ sourcePath: sourcePath(concept), reason: `${concept.conceptType ?? "Concept"} is not represented by the EntityType-only Mermaid projection.` });
  }
  for (const builtin of graph.nodes.filter((node) => node.kind === "concept" && node.conceptType === "BuiltIn")) {
    unconvertibleItems.push({ sourcePath: sourcePath(builtin), reason: "Ossie built-in concepts are intentionally omitted from the Mermaid class diagram." });
  }
  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "mermaid-class-diagram",
    lossless: unconvertibleItems.length === 0,
    mappedCount: concepts.length + rels.length,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems,
    outputArtifacts: [
      {
        fileName: "ontology.mmd",
        mediaType: "text/vnd.mermaid",
        content: `${lines.join("\n")}\n`
      }
    ]
  };
}

const sourcePath = (node: CanonicalGraph["nodes"][number]): string => {
  const provenance = node.provenance;
  return provenance.origin === "source"
    ? `${provenance.relativePath}${provenance.path}`
    : node.id;
};

const appendUnrepresentedGraphContent = (
  graph: CanonicalGraph,
  representedNodeKinds: Set<string>,
  representedEdgeTypes: Set<string>,
  target: string,
  unconvertibleItems: ConversionReport["unconvertibleItems"]
): void => {
  for (const node of graph.nodes) {
    if (!representedNodeKinds.has(node.kind)) {
      unconvertibleItems.push({
        sourcePath: sourcePath(node),
        reason: `${node.kind} node is outside the bounded ${target} projection.`
      });
    }
  }
  for (const edge of graph.edges) {
    if (!representedEdgeTypes.has(edge.type)) {
      unconvertibleItems.push({
        sourcePath:
          edge.provenance.origin === "source"
            ? `${edge.provenance.relativePath}${edge.provenance.path}`
            : edge.id,
        reason: `${edge.type} edge is not represented in the bounded ${target} projection.`
      });
    }
  }
};

const appendOmittedNodeMetadata = (
  graph: CanonicalGraph,
  includedKinds: Set<string>,
  target: string,
  unconvertibleItems: ConversionReport["unconvertibleItems"]
): void => {
  for (const node of graph.nodes) {
    if (!includedKinds.has(node.kind)) continue;
    const path = sourcePath(node);
    const alreadyReported = (pattern: RegExp): boolean =>
      unconvertibleItems.some((item) => item.sourcePath === path && pattern.test(item.reason));
    if (node.annotations && Object.keys(node.annotations).length && !alreadyReported(/annotations/i)) {
      unconvertibleItems.push({ sourcePath: path, reason: `${node.kind} annotations are not included in the ${target} output.` });
    }
    if (node.nonportableExtensions?.length && !alreadyReported(/nonportable_extensions/i)) {
      unconvertibleItems.push({ sourcePath: path, reason: `${node.kind} nonportable_extensions are not included in the ${target} output.` });
    }
    if (node.extensions && Object.keys(node.extensions).length && !alreadyReported(/extension/i)) {
      unconvertibleItems.push({ sourcePath: path, reason: `${node.kind} unknown extensions are not included in the ${target} output.` });
    }
    if (node.iri && !alreadyReported(/\bIRI\b/i)) {
      unconvertibleItems.push({ sourcePath: path, reason: `${node.kind} IRI is not included in the ${target} output.` });
    }
    if (node.synonyms?.length && !alreadyReported(/synonym/i)) {
      unconvertibleItems.push({ sourcePath: path, reason: `${node.kind} synonyms are not included in the ${target} output.` });
    }
  }
};

const appendOmittedEdgeMetadata = (
  graph: CanonicalGraph,
  includedTypes: Set<string>,
  target: string,
  unconvertibleItems: ConversionReport["unconvertibleItems"]
): void => {
  for (const edge of graph.edges) {
    if (!includedTypes.has(edge.type) || !edge.metadata || Object.keys(edge.metadata).length === 0) continue;
    const path = edge.provenance.origin === "source"
      ? `${edge.provenance.relativePath}${edge.provenance.path}`
      : edge.id;
    unconvertibleItems.push({ sourcePath: path, reason: `${edge.type} edge metadata is not included in the ${target} output.` });
  }
};

const byId = <T extends { id: string }>(items: T[]): T[] =>
  [...items].sort((a, b) => a.id.localeCompare(b.id));

const quoteDbml = (value: string): string => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const quoteSql = (value: string): string => `"${value.replace(/"/g, '""')}"`;

const typeMap: Record<string, string> = {
  Boolean: "boolean",
  Date: "date",
  DateTime: "timestamp",
  Decimal: "decimal",
  Float: "float",
  Integer: "integer",
  String: "varchar"
};

/**
 * Deterministic partial DBML export from canonical evidence (`REQ-CNV-002`, `REQ-CNV-004`).
 * Ontology semantics that do not have a faithful relational representation are reported.
 */
export function exportToDbml(graph: CanonicalGraph): ConversionReport {
  const datasets = byId(graph.nodes.filter((node) => node.kind === "dataset"));
  const datasetRelationships = byId(
    graph.nodes.filter((node) => node.kind === "dataset_relationship")
  );
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];
  const lines: string[] = [];
  let mappedCount = 0;
  const carriedViaAnnotationsCount = 0;

  const fieldsByDatasetId = new Map<string, CanonicalGraph["nodes"]>();
  for (const edge of graph.edges) {
    if (edge.type !== "DATASET_HAS_FIELD") continue;
    const field = graph.nodes.find((node) => node.id === edge.target);
    if (!field) continue;
    const list = fieldsByDatasetId.get(edge.source) ?? [];
    list.push(field);
    fieldsByDatasetId.set(edge.source, list);
  }

  for (const dataset of datasets) {
    const tableName = dataset.qualifiedName ?? dataset.label;
    const tableLines = [`Table ${quoteDbml(tableName)} {`];
    let emittedColumns = 0;
    const datasetFields = byId(fieldsByDatasetId.get(dataset.id) ?? []);
    const primaryKey = Array.isArray(dataset.attributes?.["primaryKey"])
      ? (dataset.attributes["primaryKey"] as unknown[]).filter(
          (value): value is string => typeof value === "string"
        )
      : [];
    for (const field of datasetFields) {
      const datatype = field.attributes?.["datatype"];
      const dbmlType = typeof datatype === "string" ? typeMap[datatype] : undefined;
      if (!dbmlType) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: `Datatype ${String(datatype ?? "(missing)")} has no bounded DBML type mapping.`
        });
        continue;
      }
      const constraints = primaryKey.includes(field.localName ?? "") ? " [pk]" : "";
      tableLines.push(`  ${quoteDbml(field.localName ?? field.label)} ${dbmlType}${constraints}`);
      emittedColumns += 1;
      mappedCount += 1;
      if (field.annotations && Object.keys(field.annotations).length > 0) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field annotations are not included in the DBML output."
        });
      }
      if ((field.nonportableExtensions?.length ?? 0) > 0) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field nonportable_extensions are not included in the DBML output."
        });
      }
      if (field.attributes?.["expression"] !== undefined) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field expressions are not represented in DBML; only the declared column is exported."
        });
      }
    }
    if (emittedColumns > 0) {
      tableLines.push("}");
      lines.push(...tableLines);
      mappedCount += 1;
    } else {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Dataset has no fields with supported canonical datatypes and is omitted rather than emitted as an empty table."
      });
    }
  }

  for (const relationship of datasetRelationships) {
    const refEdge = graph.edges.find((edge) =>
      edge.type === "DATASET_JOIN" &&
      edge.metadata?.["datasetRelationshipId"] === relationship.id
    );
    const attributes = relationship.attributes ?? {};
    const from = refEdge && graph.nodes.find((node) => node.id === refEdge.source);
    const to = refEdge && graph.nodes.find((node) => node.id === refEdge.target);
    const fromColumns = Array.isArray(attributes["fromColumns"])
      ? (attributes["fromColumns"] as unknown[]).filter(
          (value): value is string => typeof value === "string"
        )
      : [];
    const toColumns = Array.isArray(attributes["toColumns"])
      ? (attributes["toColumns"] as unknown[]).filter(
          (value): value is string => typeof value === "string"
        )
      : [];
    if (!from || !to || fromColumns.length === 0 || fromColumns.length !== toColumns.length) {
      unconvertibleItems.push({
        sourcePath: sourcePath(relationship),
        reason: "Dataset relationship lacks canonical endpoint or paired column evidence."
      });
      continue;
    }
    const cardinality = relationship.attributes?.["effectiveCardinality"];
    const operator = cardinality === "OneToOne" ? "-" : cardinality === "OneToMany" ? "<" : ">";
    lines.push(
      `Ref: ${quoteDbml(from.qualifiedName ?? from.label)}.${fromColumns.map(quoteDbml).join(", ")} ${operator} ${quoteDbml(to.qualifiedName ?? to.label)}.${toColumns.map(quoteDbml).join(", ")}`
    );
    mappedCount += 1;
  }

  appendUnrepresentedGraphContent(
    graph,
    new Set(["dataset", "field", "dataset_relationship"]),
    new Set(["DATASET_HAS_FIELD", "DATASET_JOIN"]),
    "DBML",
    unconvertibleItems
  );
  appendOmittedNodeMetadata(graph, new Set(["dataset", "field", "dataset_relationship"]), "DBML", unconvertibleItems);
  appendOmittedEdgeMetadata(graph, new Set(["DATASET_HAS_FIELD", "DATASET_JOIN"]), "DBML", unconvertibleItems);
  for (const node of graph.nodes.filter((candidate) =>
    ["dataset", "field", "dataset_relationship"].includes(candidate.kind) && candidate.definition
  )) {
    if (!unconvertibleItems.some((item) => item.sourcePath === sourcePath(node) && /definition/i.test(item.reason))) {
      unconvertibleItems.push({ sourcePath: sourcePath(node), reason: `${node.kind} definition is not included in DBML output.` });
    }
  }
  for (const dataset of datasets) {
    if (typeof dataset.attributes?.["source"] === "string") {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Physical dataset source is not represented by the DBML logical table projection."
      });
    }
    if ((dataset.nonportableExtensions?.length ?? 0) > 0) {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Dataset nonportable_extensions are not included in the DBML output."
      });
    }
  }

  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "dbml",
    lossless: unconvertibleItems.length === 0,
    mappedCount,
    carriedViaAnnotationsCount,
    unconvertibleItems,
    outputArtifacts: [
      {
        fileName: "schema.dbml",
        mediaType: "text/plain",
        content: `${lines.join("\n")}\n`
      }
    ]
  };
}

/**
 * Emits Draft 2020-12 schemas for canonical datasets and entity concepts only.
 * The report makes excluded graph constructs explicit (`REQ-CNV-002`, `REQ-CNV-004`).
 */
export function exportToJsonSchema(graph: CanonicalGraph): ConversionReport {
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];
  const defs: Record<string, unknown> = {};
  let mappedCount = 0;
  const typeFor = (datatype: unknown): string | undefined =>
    typeof datatype === "string"
      ? {
          Boolean: "boolean",
          Date: "string",
          DateTime: "string",
          Decimal: "number",
          Float: "number",
          Integer: "integer",
          String: "string"
        }[datatype]
      : undefined;

  const datasets = byId(graph.nodes.filter((node) => node.kind === "dataset"));
  const fieldsByDatasetId = new Map<string, CanonicalGraph["nodes"]>();
  for (const edge of graph.edges) {
    if (edge.type !== "DATASET_HAS_FIELD") continue;
    const field = graph.nodes.find((node) => node.id === edge.target);
    if (!field) continue;
    const list = fieldsByDatasetId.get(edge.source) ?? [];
    list.push(field);
    fieldsByDatasetId.set(edge.source, list);
  }
  for (const dataset of datasets) {
    const properties: Record<string, unknown> = {};
    for (const field of byId(fieldsByDatasetId.get(dataset.id) ?? [])) {
      const type = typeFor(field.attributes?.["datatype"]);
      if (!type) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: `Datatype ${String(field.attributes?.["datatype"] ?? "(missing)")} has no bounded JSON Schema mapping.`
        });
        continue;
      }
      properties[field.localName ?? field.label] = {
        type,
        ...(field.definition ? { description: field.definition } : {})
      };
      mappedCount += 1;
      if (field.attributes?.["expression"] !== undefined) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field expressions are not represented as JSON Schema validation semantics."
        });
      }
      if (field.annotations && Object.keys(field.annotations).length > 0) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field annotations are not represented by JSON Schema."
        });
      }
    }
    const primaryKey = Array.isArray(dataset.attributes?.["primaryKey"])
      ? (dataset.attributes["primaryKey"] as unknown[]).filter(
          (value): value is string => typeof value === "string" && value in properties
        )
      : [];
    const defName = dataset.qualifiedName ?? dataset.localName ?? dataset.label;
    defs[defName] = {
      type: "object",
      properties,
      ...(primaryKey.length > 0 ? { required: primaryKey } : {}),
      additionalProperties: false,
      ...(dataset.definition ? { description: dataset.definition } : {})
    };
    mappedCount += 1;
  }

  const concepts = byId(
    graph.nodes.filter(
      (node) => node.kind === "concept" && node.conceptType === "EntityType"
    )
  );
  for (const concept of concepts) {
    defs[concept.localName ?? concept.label] = {
      type: "object",
      ...(concept.definition ? { description: concept.definition } : {})
    };
    mappedCount += 1;
    if (concept.annotations && Object.keys(concept.annotations).length > 0) {
      unconvertibleItems.push({
        sourcePath: sourcePath(concept),
        reason: "Entity concept annotations are not represented in JSON Schema."
      });
    }
  }
  for (const concept of graph.nodes.filter(
    (node) => node.kind === "concept" && node.conceptType !== "EntityType"
  )) {
    unconvertibleItems.push({
      sourcePath: sourcePath(concept),
      reason: `${concept.conceptType ?? "Concept"} value constraints are not represented in this bounded object schema.`
    });
  }

  appendUnrepresentedGraphContent(
    graph,
    new Set(["dataset", "field", "concept"]),
    new Set(["DATASET_HAS_FIELD"]),
    "JSON Schema",
    unconvertibleItems
  );
  appendOmittedNodeMetadata(graph, new Set(["dataset", "field", "concept"]), "JSON Schema", unconvertibleItems);
  appendOmittedEdgeMetadata(graph, new Set(["DATASET_HAS_FIELD"]), "JSON Schema", unconvertibleItems);
  for (const dataset of datasets) {
    if (typeof dataset.attributes?.["source"] === "string") {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Physical dataset source is not represented in the JSON Schema object."
      });
    }
    if ((dataset.nonportableExtensions?.length ?? 0) > 0) {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Dataset nonportable_extensions are not represented in JSON Schema."
      });
    }
  }

  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `urn:ossie:canonical:${graph.workspaceId}`,
    title: graph.workspaceId,
    $defs: Object.fromEntries(
      Object.entries(defs).sort(([a], [b]) => a.localeCompare(b))
    )
  };
  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "json-schema-draft-2020-12",
    lossless: unconvertibleItems.length === 0,
    mappedCount,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems,
    outputArtifacts: [
      {
        fileName: "schema.schema.json",
        mediaType: "application/schema+json",
        content: `${JSON.stringify(schema, null, 2)}\n`
      }
    ]
  };
}

/**
 * Exports logical datasets and entity concepts as ODCS v3.1.0 objects (`REQ-CNV-002`, `REQ-CNV-004`).
 * Constructs outside this contract-oriented projection are listed in the fidelity report.
 */
export function exportToOdcs(graph: CanonicalGraph): ConversionReport {
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];
  const schemaObjects: Record<string, unknown>[] = [];
  const datasetObjectById = new Map<string, Record<string, unknown>>();
  const datasetNameById = new Map<string, string>();
  const mappedFieldIds = new Set<string>();
  const usedSchemaNames = new Set<string>();
  let mappedCount = 0;

  const objectName = (node: CanonicalGraph["nodes"][number]): string => {
    const preferred = node.localName ?? node.label;
    let name = usedSchemaNames.has(preferred) ? node.qualifiedName ?? preferred : preferred;
    if (usedSchemaNames.has(name)) {
      const suffix = node.id.replace(/[^A-Za-z0-9_-]/g, "_");
      name = `${name}_${suffix}`;
      unconvertibleItems.push({
        sourcePath: sourcePath(node),
        reason: "ODCS object name was disambiguated because multiple source constructs share a name."
      });
    }
    usedSchemaNames.add(name);
    return name;
  };
  const odcsTypeFor = (datatype: unknown): string | undefined =>
    typeof datatype === "string"
      ? {
          Boolean: "boolean",
          Date: "date",
          DateTime: "timestamp",
          Decimal: "number",
          Float: "number",
          Integer: "integer",
          String: "string"
        }[datatype]
      : undefined;
  const isReferenceName = (value: string): boolean =>
    /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(value);

  const datasets = byId(graph.nodes.filter((node) => node.kind === "dataset"));
  const fields = byId(graph.nodes.filter((node) => node.kind === "field"));
  for (const dataset of datasets) {
    const name = objectName(dataset);
    const fieldIds = new Set(
      graph.edges
        .filter((edge) => edge.type === "DATASET_HAS_FIELD" && edge.source === dataset.id)
        .map((edge) => edge.target)
    );
    const datasetFields = fields.filter((field) => fieldIds.has(field.id));
    const primaryKey = Array.isArray(dataset.attributes?.["primaryKey"])
      ? dataset.attributes["primaryKey"].filter((value): value is string => typeof value === "string")
      : [];
    const properties: Record<string, unknown>[] = [];

    for (const field of datasetFields) {
      const fieldName = field.localName ?? field.label;
      const property: Record<string, unknown> = { name: fieldName };
      const logicalType = odcsTypeFor(field.attributes?.["datatype"]);
      if (logicalType) {
        property["logicalType"] = logicalType;
      } else {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: `Datatype ${String(field.attributes?.["datatype"] ?? "(missing)")} has no bounded ODCS logicalType mapping.`
        });
      }
      if (field.definition) property["description"] = field.definition;
      if (field.label !== fieldName) property["businessName"] = field.label;
      const keyPosition = primaryKey.indexOf(fieldName);
      if (keyPosition >= 0) {
        property["primaryKey"] = true;
        property["primaryKeyPosition"] = keyPosition + 1;
      }
      properties.push(property);
      mappedFieldIds.add(field.id);
      mappedCount += 1;

      if (field.attributes?.["fieldLabel"] !== null && field.attributes?.["fieldLabel"] !== undefined) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Ossie field labels are not represented separately from ODCS businessName."
        });
      }
      const dimension = field.attributes?.["dimension"];
      const declaredIsTime =
        typeof dimension === "object" && dimension !== null && "declaredIsTime" in dimension
          ? dimension.declaredIsTime
          : null;
      if (declaredIsTime !== null && declaredIsTime !== undefined) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Declared Ossie time-dimension metadata is not represented in ODCS."
        });
      }
      for (const attribute of ["extendedMetadata", "aiContext", "nonportableExtensions"] as const) {
        const value = field.attributes?.[attribute];
        if (value !== null && value !== undefined && (typeof value !== "object" || Object.keys(value).length > 0)) {
          unconvertibleItems.push({
            sourcePath: sourcePath(field),
            reason: `Field ${attribute} metadata is not included in the ODCS output.`
          });
        }
      }
      const expression = field.attributes?.["expression"];
      if (typeof expression === "object" && expression !== null && Object.keys(expression).length > 0) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field expressions are not emitted as ODCS transformLogic."
        });
      }
    }

    const knownFieldNames = new Set(datasetFields.map((field) => field.localName ?? field.label));
    for (const key of primaryKey) {
      if (!knownFieldNames.has(key)) {
        unconvertibleItems.push({
          sourcePath: sourcePath(dataset),
          reason: `Primary key field "${key}" is not present in the exported dataset properties.`
        });
      }
    }

    const object: Record<string, unknown> = {
      name,
      logicalType: "object",
      properties
    };
    if (dataset.definition) object["description"] = dataset.definition;
    const physicalName = dataset.attributes?.["source"];
    if (typeof physicalName === "string") object["physicalName"] = physicalName;
    if (dataset.attributes?.["uniqueKeys"] instanceof Array && dataset.attributes["uniqueKeys"].length > 0) {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Dataset unique_keys are not represented in ODCS output."
      });
    }
    schemaObjects.push(object);
    datasetObjectById.set(dataset.id, object);
    datasetNameById.set(dataset.id, name);
    mappedCount += 1;
  }
  for (const field of fields) {
    if (!mappedFieldIds.has(field.id)) {
      unconvertibleItems.push({
        sourcePath: sourcePath(field),
        reason: "Field is not connected to an exported dataset in this graph scope."
      });
    }
  }

  const entityConcepts = byId(
    graph.nodes.filter((node) => node.kind === "concept" && node.conceptType === "EntityType")
  );
  for (const concept of entityConcepts) {
    const object: Record<string, unknown> = {
      name: objectName(concept),
      logicalType: "object"
    };
    if (concept.definition) object["description"] = concept.definition;
    schemaObjects.push(object);
    mappedCount += 1;
  }
  for (const concept of graph.nodes.filter(
    (node) => node.kind === "concept" && node.conceptType !== "EntityType"
  )) {
    unconvertibleItems.push({
      sourcePath: sourcePath(concept),
      reason: `${concept.conceptType ?? "Concept"} value semantics are not represented by ODCS objects.`
    });
  }

  const mappedRelationshipIds = new Set<string>();
  for (const relationship of byId(graph.nodes.filter((node) => node.kind === "dataset_relationship"))) {
    const attrs = relationship.attributes;
    const fromId = attrs?.["fromDatasetId"];
    const toId = attrs?.["toDatasetId"];
    const fromDataset = typeof fromId === "string" ? graph.nodes.find((node) => node.id === fromId) : undefined;
    const toDataset = typeof toId === "string" ? graph.nodes.find((node) => node.id === toId) : undefined;
    const fromObject = typeof fromId === "string" ? datasetObjectById.get(fromId) : undefined;
    const toObjectName = typeof toId === "string" ? datasetNameById.get(toId) : undefined;
    const fromColumns = Array.isArray(attrs?.["fromColumns"])
      ? attrs["fromColumns"].filter((value): value is string => typeof value === "string")
      : [];
    const toColumns = Array.isArray(attrs?.["toColumns"])
      ? attrs["toColumns"].filter((value): value is string => typeof value === "string")
      : [];
    const fromFieldNames = new Set(
      graph.edges
        .filter((edge) => edge.type === "DATASET_HAS_FIELD" && edge.source === fromId)
        .map((edge) => graph.nodes.find((node) => node.id === edge.target)?.localName)
    );
    const toFieldNames = new Set(
      graph.edges
        .filter((edge) => edge.type === "DATASET_HAS_FIELD" && edge.source === toId)
        .map((edge) => graph.nodes.find((node) => node.id === edge.target)?.localName)
    );
    const fromRefs = fromColumns.map((column) => `${datasetNameById.get(String(fromId))}.${column}`);
    const toRefs = toColumns.map((column) => `${toObjectName}.${column}`);
    const refsValid =
      fromRefs.every(isReferenceName) &&
      toRefs.every(isReferenceName) &&
      fromColumns.every((column) => fromFieldNames.has(column)) &&
      toColumns.every((column) => toFieldNames.has(column));

    if (
      !fromDataset ||
      !toDataset ||
      !fromObject ||
      !toObjectName ||
      fromColumns.length === 0 ||
      fromColumns.length !== toColumns.length ||
      !refsValid
    ) {
      unconvertibleItems.push({
        sourcePath: sourcePath(relationship),
        reason: "Dataset relationship references cannot be represented as valid ODCS shorthand references in this graph scope."
      });
      continue;
    }

    const relationshipReference = {
      from: fromRefs.length === 1 ? fromRefs[0] : fromRefs,
      to: toRefs.length === 1 ? toRefs[0] : toRefs
    };
    const relationships = Array.isArray(fromObject["relationships"])
      ? fromObject["relationships"] as Record<string, unknown>[]
      : [];
    relationships.push(relationshipReference);
    fromObject["relationships"] = relationships;
    mappedRelationshipIds.add(relationship.id);
    mappedCount += 1;

    if (relationship.label) {
      unconvertibleItems.push({
        sourcePath: sourcePath(relationship),
        reason: "Dataset relationship name is not represented by the ODCS relationship structure."
      });
    }
    if (relationship.multiplicity) {
      unconvertibleItems.push({
        sourcePath: sourcePath(relationship),
        reason: "Dataset relationship cardinality is not represented by ODCS foreign-key references."
      });
    }
  }

  for (const edge of graph.edges.filter((candidate) => candidate.type === "DATASET_JOIN")) {
    const relationshipId = edge.metadata?.["datasetRelationshipId"];
    if (typeof relationshipId !== "string" || !mappedRelationshipIds.has(relationshipId)) {
      unconvertibleItems.push({
        sourcePath: edge.provenance.origin === "source"
          ? `${edge.provenance.relativePath}${edge.provenance.path}`
          : edge.id,
        reason: "Dataset join edge is not represented by an ODCS foreign-key reference."
      });
    }
  }

  appendUnrepresentedGraphContent(
    graph,
    new Set(["dataset", "field", "concept", "dataset_relationship"]),
    new Set(["DATASET_HAS_FIELD", "DATASET_JOIN"]),
    "ODCS v3.1.0",
    unconvertibleItems
  );
  appendOmittedNodeMetadata(graph, new Set(["dataset", "field", "concept", "dataset_relationship"]), "ODCS", unconvertibleItems);
  appendOmittedEdgeMetadata(graph, new Set(["DATASET_HAS_FIELD"]), "ODCS", unconvertibleItems);
  for (const dataset of datasets) {
    if (Array.isArray(dataset.attributes?.["primaryKey"]) && dataset.attributes["primaryKey"].length > 0) {
      const primaryKey = dataset.attributes["primaryKey"];
      if (primaryKey.some((value) => typeof value !== "string")) {
        unconvertibleItems.push({
          sourcePath: sourcePath(dataset),
          reason: "Dataset primary_key contains a non-string value that cannot be represented in ODCS."
        });
      }
    }
  }
  for (const relationship of graph.nodes.filter(
    (node) => node.kind === "dataset_relationship" && !mappedRelationshipIds.has(node.id)
  )) {
    if (!unconvertibleItems.some((item) => item.sourcePath === sourcePath(relationship))) {
      unconvertibleItems.push({
        sourcePath: sourcePath(relationship),
        reason: "Dataset relationship is not represented in the bounded ODCS output."
      });
    }
  }

  const contract = {
    version: "1.0.0",
    apiVersion: "v3.1.0",
    kind: "DataContract",
    id: graph.workspaceId,
    name: graph.workspaceId,
    status: "draft",
    schema: schemaObjects
  };
  unconvertibleItems.push({
    sourcePath: `workspace:${graph.workspaceId}`,
    reason: "ODCS version and status are not declared by the canonical graph; output uses generated values 1.0.0 and draft."
  });
  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "odcs-v3.1.0",
    lossless: unconvertibleItems.length === 0,
    mappedCount,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems,
    outputArtifacts: [
      {
        fileName: "data-contract.odcs.yaml",
        mediaType: "application/yaml",
        content: stringify(contract)
      }
    ]
  };
}

/**
 * Emits portable table DDL for the canonical logical model using OSSIE_SQL_2026 type names.
 * Nonportable expressions and unsupported constructs are reported instead of being inferred.
 */
export function exportToOssieSql2026(graph: CanonicalGraph): ConversionReport {
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];
  const datasets = byId(graph.nodes.filter((node) => node.kind === "dataset"));
  const relationships = byId(
    graph.nodes.filter((node) => node.kind === "dataset_relationship")
  );
  const fieldsByDatasetId = new Map<string, CanonicalGraph["nodes"]>();
  for (const edge of graph.edges) {
    if (edge.type !== "DATASET_HAS_FIELD") continue;
    const field = graph.nodes.find((node) => node.id === edge.target);
    if (!field) continue;
    const list = fieldsByDatasetId.get(edge.source) ?? [];
    list.push(field);
    fieldsByDatasetId.set(edge.source, list);
  }
  const lines: string[] = [];
  let mappedCount = 0;
  for (const dataset of datasets) {
    const name = dataset.qualifiedName ?? dataset.localName ?? dataset.label;
    const columns: string[] = [];
    const datasetFields = byId(fieldsByDatasetId.get(dataset.id) ?? []);
    const primaryKey = Array.isArray(dataset.attributes?.["primaryKey"])
      ? (dataset.attributes["primaryKey"] as unknown[]).filter(
          (value): value is string => typeof value === "string"
        )
      : [];
    for (const field of datasetFields) {
      const datatype = field.attributes?.["datatype"];
      if (typeof datatype !== "string" || !typeMap[datatype]) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: `Datatype ${String(datatype ?? "(missing)")} cannot be emitted as bounded OSSIE_SQL_2026 DDL.`
        });
        continue;
      }
      columns.push(`  ${quoteSql(field.localName ?? field.label)} ${datatype}`);
      mappedCount += 1;
      if (field.attributes?.["expression"] !== undefined) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field expression is not converted into generated-column syntax; declared type only is emitted."
        });
      }
      if (field.annotations && Object.keys(field.annotations).length > 0) {
        unconvertibleItems.push({
          sourcePath: sourcePath(field),
          reason: "Field annotations are not included in generated DDL."
        });
      }
    }
    if (primaryKey.length > 0) {
      columns.push(`  PRIMARY KEY (${primaryKey.map(quoteSql).join(", ")})`);
    }
    if (columns.length > 0) {
      lines.push(`CREATE TABLE ${quoteSql(name)} (\n${columns.join(",\n")}\n);`);
      mappedCount += 1;
    } else {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Dataset has no fields with supported canonical datatypes and is omitted rather than emitted as invalid empty DDL."
      });
    }
  }

  for (const relationship of relationships) {
    const attrs = relationship.attributes ?? {};
    const edge = graph.edges.find((candidate) =>
      candidate.type === "DATASET_JOIN" &&
      candidate.metadata?.["datasetRelationshipId"] === relationship.id
    );
    const from = edge && graph.nodes.find((node) => node.id === edge.source);
    const to = edge && graph.nodes.find((node) => node.id === edge.target);
    const fromColumns = Array.isArray(attrs["fromColumns"])
      ? (attrs["fromColumns"] as unknown[]).filter(
          (value): value is string => typeof value === "string"
        )
      : [];
    const toColumns = Array.isArray(attrs["toColumns"])
      ? (attrs["toColumns"] as unknown[]).filter(
          (value): value is string => typeof value === "string"
        )
      : [];
    if (!from || !to || fromColumns.length === 0 || fromColumns.length !== toColumns.length) {
      unconvertibleItems.push({
        sourcePath: sourcePath(relationship),
        reason: "Dataset relationship lacks canonical endpoint or paired column evidence."
      });
      continue;
    }
    lines.push(
      `ALTER TABLE ${quoteSql(from.localName ?? from.label)} ADD FOREIGN KEY (${fromColumns.map(quoteSql).join(", ")}) REFERENCES ${quoteSql(to.localName ?? to.label)} (${toColumns.map(quoteSql).join(", ")});`
    );
    unconvertibleItems.push({
      sourcePath: sourcePath(relationship),
      reason: `Dataset relationship cardinality ${String(attrs["effectiveCardinality"] ?? "(unknown)")} is not enforced by the emitted foreign key.`
    });
    mappedCount += 1;
  }
  appendUnrepresentedGraphContent(
    graph,
    new Set(["dataset", "field", "dataset_relationship"]),
    new Set(["DATASET_HAS_FIELD", "DATASET_JOIN"]),
    "OSSIE_SQL_2026 DDL",
    unconvertibleItems
  );
  appendOmittedNodeMetadata(graph, new Set(["dataset", "field", "dataset_relationship"]), "OSSIE_SQL_2026 DDL", unconvertibleItems);
  appendOmittedEdgeMetadata(graph, new Set(["DATASET_HAS_FIELD", "DATASET_JOIN"]), "OSSIE_SQL_2026 DDL", unconvertibleItems);
  for (const node of graph.nodes.filter((candidate) =>
    ["dataset", "field", "dataset_relationship"].includes(candidate.kind) && candidate.definition
  )) {
    if (!unconvertibleItems.some((item) => item.sourcePath === sourcePath(node) && /definition/i.test(item.reason))) {
      unconvertibleItems.push({ sourcePath: sourcePath(node), reason: `${node.kind} definition is not included in OSSIE_SQL_2026 DDL.` });
    }
  }
  for (const dataset of datasets) {
    if (typeof dataset.attributes?.["source"] === "string") {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Physical dataset source is not used as the generated DDL table name."
      });
    }
    if ((dataset.nonportableExtensions?.length ?? 0) > 0) {
      unconvertibleItems.push({
        sourcePath: sourcePath(dataset),
        reason: "Dataset nonportable_extensions are not included in generated DDL."
      });
    }
  }

  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "ossie-sql-2026-ddl",
    lossless: unconvertibleItems.length === 0,
    mappedCount,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems,
    outputArtifacts: [
      {
        fileName: "schema.ossie.sql",
        mediaType: "text/plain",
        content: `${lines.join("\n\n")}\n`
      }
    ]
  };
}

/**
 * Comment-preserving YAML CST upgrader from Ossie `0.2.0.dev0` to `0.3.0.dev0` (`REQ-CNV-003`).
 */
export function upgradeYamlDocumentTo03(fileName: string, yamlText: string): ConversionReport {
  const doc = parseDocument(yamlText, { keepSourceTokens: true });
  const currentVersion = doc.get("version");
  if (currentVersion === "0.2.0.dev0") {
    doc.set("version", "0.3.0.dev0");
  }
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];
  const outputArtifacts: ConversionReport["outputArtifacts"] = [
    {
      fileName,
      mediaType: "application/yaml",
      content: doc.toString()
    }
  ];
  const root = doc.toJS() as Record<string, unknown>;
  const embedded = Array.isArray(root["ontology_mappings"]) ? root["ontology_mappings"] : [];
  const ontologyName = typeof root["name"] === "string" ? root["name"] : null;
  let extracted = 0;
  embedded.forEach((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      unconvertibleItems.push({
        sourcePath: `/ontology_mappings/${index}`,
        reason: "Embedded mapping is not an object and cannot be extracted safely; source data remains in the upgraded ontology."
      });
      return;
    }
    const mapping = value as Record<string, unknown>;
    const semanticModel = mapping["semantic_model"];
    const model =
      semanticModel && typeof semanticModel === "object" && !Array.isArray(semanticModel)
        ? (semanticModel as Record<string, unknown>)
        : null;
    const concepts = mapping["concept_mappings"];
    const datasetsAreExplicit =
      model !== null &&
      Array.isArray(model["datasets"]) &&
      model["datasets"].length > 0 &&
      model["datasets"].every(
        (dataset) =>
          typeof dataset === "object" &&
          dataset !== null &&
          !Array.isArray(dataset) &&
          typeof (dataset as Record<string, unknown>)["name"] === "string" &&
          typeof (dataset as Record<string, unknown>)["source"] === "string"
      );
    const conceptMappingsAreExplicit =
      Array.isArray(concepts) &&
      concepts.length > 0 &&
      concepts.every(
        (conceptMapping) =>
          typeof conceptMapping === "object" &&
          conceptMapping !== null &&
          !Array.isArray(conceptMapping) &&
          typeof (conceptMapping as Record<string, unknown>)["concept"] === "string" &&
          (Array.isArray((conceptMapping as Record<string, unknown>)["object_mappings"]) ||
            Array.isArray((conceptMapping as Record<string, unknown>)["link_mappings"]))
      );
    if (
      !ontologyName ||
      typeof mapping["name"] !== "string" ||
      !model ||
      typeof model["name"] !== "string" ||
      typeof model["version"] !== "string" ||
      (model["version"] !== "0.2.0.dev0" && model["version"] !== "0.3.0.dev0") ||
      !datasetsAreExplicit ||
      !conceptMappingsAreExplicit
    ) {
      unconvertibleItems.push({
        sourcePath: `/ontology_mappings/${index}`,
        reason:
          "Extraction requires supported semantic-model version, explicit ontology/mapping/model names, named sourced datasets, and nonempty concept mappings; original embedded data is preserved."
      });
      return;
    }
    const suffix = extracted === 0 ? "" : `-${extracted + 1}`;
    const modelFile = `ossie-schema${suffix}.json`;
    const mappingFile = `mapping${suffix}.json`;
    const standaloneMapping = {
      version: "0.3.0.dev0",
      name: mapping["name"],
      ...(typeof mapping["description"] === "string"
        ? { description: mapping["description"] }
        : {}),
      ontology_ref: { name: ontologyName, iri: fileName },
      semantic_model_ref: { name: model["name"], iri: modelFile },
      concept_mappings: concepts
    };
    outputArtifacts.push(
      {
        fileName: modelFile,
        mediaType: "application/json",
        content: `${JSON.stringify({ ...model, version: "0.3.0.dev0" }, null, 2)}\n`
      },
      {
        fileName: mappingFile,
        mediaType: "application/json",
        content: `${JSON.stringify(standaloneMapping, null, 2)}\n`
      }
    );
    extracted += 1;
  });
  return {
    sourceFormat: "ossie-0.2.0.dev0",
    targetFormat: "ossie-0.3.0.dev0",
    lossless: unconvertibleItems.length === 0,
    mappedCount: 1 + extracted * 2,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems,
    outputArtifacts
  };
}

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const OWL = "http://www.w3.org/2002/07/owl#";
const SKOS = "http://www.w3.org/2004/02/skos/core#";
const XSD = "http://www.w3.org/2001/XMLSchema#";

interface RdfTerm {
  value: string;
  type: "iri" | "literal" | "blank";
  language?: string;
  datatype?: string;
}

interface RdfTriple {
  subject: RdfTerm;
  predicate: string;
  object: RdfTerm;
}

interface ParsedRdf {
  triples: RdfTriple[];
  prefixes: Record<string, string>;
}

const rdfReportError = (
  sourceFormat: string,
  fileName: string,
  reason: string
): ConversionReport => ({
  sourceFormat,
  targetFormat: "ossie-0.3.0.dev0",
  lossless: false,
  mappedCount: 0,
  carriedViaAnnotationsCount: 0,
  unconvertibleItems: [{ sourcePath: "/", reason }],
  outputArtifacts: [
    {
      fileName: fileName.replace(/\.[^.]+$/, "") + ".ontology.yaml",
      mediaType: "application/yaml",
      content: stringify({
        version: "0.3.0.dev0",
        name: safeName(fileName.replace(/\.[^.]+$/, "")),
        ontology: [{
          concept: "RdfImportRejected",
          type: "EntityType",
          annotations: { rdf_import: { status: "rejected", reason } }
        }],
        annotations: { rdf_import: { status: "rejected", reason } }
      })
    }
  ]
});

const decodeXmlEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    const code = entity.toLowerCase().startsWith("#x")
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : whole;
  });

const splitIri = (iri: string): { namespace: string; local: string } => {
  const index = Math.max(iri.lastIndexOf("#"), iri.lastIndexOf("/"));
  return index < 0
    ? { namespace: "", local: iri }
    : { namespace: iri.slice(0, index + 1), local: iri.slice(index + 1) };
};

const parseTurtle = (text: string): ParsedRdf => {
  const tokens: string[] = [];
  for (let i = 0; i < text.length;) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "<") {
      let end = i + 1;
      while (end < text.length && text[end] !== ">") end += 1;
      if (end === text.length) throw new Error("Unterminated IRI reference.");
      tokens.push(text.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const triple = text.slice(i, i + 3) === quote.repeat(3);
      const delimiter = triple ? quote.repeat(3) : quote;
      let end = i + delimiter.length;
      let escaped = false;
      while (end < text.length) {
        if (!escaped && text.slice(end, end + delimiter.length) === delimiter) break;
        if (text[end] === "\\" && !escaped) escaped = true;
        else escaped = false;
        end += 1;
      }
      if (end >= text.length) throw new Error("Unterminated RDF literal.");
      tokens.push(text.slice(i, end + delimiter.length));
      i = end + delimiter.length;
      continue;
    }
    if (";,[]".includes(ch)) {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (text.slice(i, i + 2) === "^^") {
      tokens.push("^^");
      i += 2;
      continue;
    }
    let end = i;
    while (
      end < text.length &&
      !/\s/.test(text[end]!) &&
      !";,[]".includes(text[end]!) &&
      text.slice(end, end + 2) !== "^^"
    ) {
      if (text[end] === "#" && end === i) break;
      if (text[end] === "." && (end + 1 === text.length || /\s/.test(text[end + 1]!))) break;
      end += 1;
    }
    if (end === i) {
      if (text[i] === ".") {
        tokens.push(".");
        i += 1;
      } else {
        throw new Error(`Unexpected Turtle character at offset ${i}.`);
      }
    } else {
      tokens.push(text.slice(i, end));
      i = end;
      if (text[i] === "." && (i + 1 === text.length || /\s/.test(text[i + 1]!))) {
        tokens.push(".");
        i += 1;
      }
    }
  }

  const prefixes: Record<string, string> = {};
  const triples: RdfTriple[] = [];
  let cursor = 0;
  const read = (): string => {
    const token = tokens[cursor++];
    if (token === undefined) throw new Error("Unexpected end of Turtle document.");
    return token;
  };
  const expand = (token: string): RdfTerm => {
    if (token.startsWith("<") && token.endsWith(">")) {
      const value = token.slice(1, -1);
      if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) {
        throw new Error("Relative Turtle IRIs are outside the supported offline subset.");
      }
      return { type: "iri", value };
    }
    if (token.startsWith("_:")) return { type: "blank", value: token.slice(2) };
    const colon = token.indexOf(":");
    if (colon >= 0) {
      const base = prefixes[token.slice(0, colon)];
      if (base === undefined) throw new Error(`Unknown Turtle prefix "${token.slice(0, colon)}".`);
      return { type: "iri", value: base + token.slice(colon + 1) };
    }
    throw new Error(`Unsupported Turtle term "${token}".`);
  };
  const readObject = (): RdfTerm => {
    const token = read();
    if (token.startsWith('"') || token.startsWith("'")) {
      const quote = token[0]!;
      const width = token.startsWith(quote.repeat(3)) ? 3 : 1;
      const body = token.slice(width, -width);
      const value = body.replace(/\\(t|b|n|r|f|"|'|\\|u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8})/g, (_match, escaped: string) => {
        const escapes: Record<string, string> = { t: "\t", b: "\b", n: "\n", r: "\r", f: "\f" };
        if (escaped[0] === "u" || escaped[0] === "U") {
          return String.fromCodePoint(Number.parseInt(escaped.slice(1), 16));
        }
        return escapes[escaped] ?? escaped;
      });
      const result: RdfTerm = { type: "literal", value };
      if (tokens[cursor]?.startsWith("@")) result.language = read().slice(1);
      else if (tokens[cursor] === "^^") {
        read();
        result.datatype = expand(read()).value;
      }
      return result;
    }
    if (token === "[") {
      throw new Error("Anonymous blank-node property lists are outside the supported Turtle subset.");
    }
    if (token === "true" || token === "false") {
      return { type: "literal", value: token, datatype: XSD + "boolean" };
    }
    if (/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(token)) {
      return {
        type: "literal",
        value: token,
        datatype: /[.eE]/.test(token) ? XSD + "decimal" : XSD + "integer"
      };
    }
    return expand(token);
  };

  while (cursor < tokens.length) {
    const directive = tokens[cursor]!.toLowerCase();
    if (directive === "@prefix" || directive === "prefix") {
      read();
      const prefixToken = read();
      const iriToken = read();
      if (!prefixToken.endsWith(":")) throw new Error("Malformed Turtle prefix declaration.");
      const iri = expand(iriToken);
      prefixes[prefixToken.slice(0, -1)] = iri.value;
      if (tokens[cursor] === ".") read();
      continue;
    }
    if (directive === "@base" || directive === "base") {
      throw new Error("Turtle @base/BASE relative IRI resolution is not supported offline.");
    }
    const subject = expand(read());
    let predicateToken = read();
    while (true) {
      const predicate = predicateToken === "a" ? RDF + "type" : expand(predicateToken).value;
      while (true) {
        const object = readObject();
        triples.push({ subject, predicate, object });
        if (tokens[cursor] !== ",") break;
        read();
      }
      if (tokens[cursor] === ";") {
        read();
        if (tokens[cursor] === "." || tokens[cursor] === undefined) break;
        predicateToken = read();
        continue;
      }
      break;
    }
    if (tokens[cursor] === ".") read();
    else if (cursor < tokens.length) throw new Error("Expected '.' after Turtle statement.");
  }
  return { triples, prefixes };
};

const parseRdfXml = (text: string): ParsedRdf => {
  interface XmlElement {
    name: string;
    attrs: string;
    contentStart: number;
    contentEnd: number;
    children: XmlElement[];
  }
  const roots: XmlElement[] = [];
  const openElements: XmlElement[] = [];
  for (let cursor = 0; cursor < text.length;) {
    const start = text.indexOf("<", cursor);
    if (start < 0) break;
    if (text.startsWith("<!--", start)) {
      const end = text.indexOf("-->", start + 4);
      if (end < 0) throw new Error("Malformed RDF/XML: unterminated comment.");
      cursor = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", start)) {
      const end = text.indexOf("]]>", start + 9);
      if (end < 0) throw new Error("Malformed RDF/XML: unterminated CDATA section.");
      cursor = end + 3;
      continue;
    }
    if (text.startsWith("<?", start)) {
      const end = text.indexOf("?>", start + 2);
      if (end < 0) throw new Error("Malformed RDF/XML: unterminated processing instruction.");
      cursor = end + 2;
      continue;
    }
    let end = start + 1;
    let quote = "";
    while (end < text.length) {
      const character = text[end]!;
      if (quote) {
        if (character === quote) quote = "";
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ">") {
        break;
      }
      end += 1;
    }
    if (end >= text.length) throw new Error("Malformed RDF/XML: unterminated tag.");
    const raw = text.slice(start + 1, end).trim();
    if (raw.startsWith("!")) {
      throw new Error("DOCTYPE and entity declarations are disabled for safe RDF/XML parsing.");
    }
    const closing = raw.startsWith("/");
    const selfClosing = !closing && raw.endsWith("/");
    const tagBody = raw.slice(closing ? 1 : 0, selfClosing ? -1 : undefined).trim();
    const nameMatch = tagBody.match(/^([\w.-]+(?::[\w.-]+)?)([\s\S]*)$/);
    if (!nameMatch) throw new Error("Malformed RDF/XML tag.");
    const name = nameMatch[1]!;
    if (closing) {
      const element = openElements.pop();
      if (!element || element.name !== name) throw new Error("Malformed RDF/XML: mismatched closing tag.");
      element.contentEnd = start;
    } else {
      const element: XmlElement = {
        name,
        attrs: nameMatch[2] ?? "",
        contentStart: end + 1,
        contentEnd: selfClosing ? end + 1 : -1,
        children: []
      };
      const parent = openElements[openElements.length - 1];
      if (parent) parent.children.push(element);
      else roots.push(element);
      if (!selfClosing) openElements.push(element);
    }
    cursor = end + 1;
  }
  if (openElements.length) throw new Error("Malformed RDF/XML: unterminated element.");
  const root = roots[0];
  if (roots.length !== 1 || !root || !root.name.includes(":")) {
    throw new Error("Malformed RDF/XML: expected a namespace-qualified RDF root element.");
  }
  if (!/(?:^|\s)xmlns(?::[\w.-]+)?\s*=/.test(root.attrs)) {
    throw new Error("Malformed RDF/XML root or missing namespace declaration.");
  }
  const namespaces: Record<string, string> = {};
  for (const match of root.attrs.matchAll(/xmlns(?::([\w.-]+))?\s*=\s*(["'])(.*?)\2/g)) {
    namespaces[match[1] ?? ""] = decodeXmlEntities(match[3] ?? "");
  }
  const expandName = (name: string): string => {
    const split = name.indexOf(":");
    const namespace = namespaces[split < 0 ? "" : name.slice(0, split)];
    if (!namespace) throw new Error(`RDF/XML uses undeclared namespace in "${name}".`);
    return namespace + (split < 0 ? name : name.slice(split + 1));
  };
  const attr = (source: string, name: string): string | undefined => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = source.match(new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(["'])(.*?)\\1`));
    return match?.[2] === undefined ? undefined : decodeXmlEntities(match[2]);
  };
  const triples: RdfTriple[] = [];
  for (const node of root.children) {
    const tag = node.name;
    const attrs = node.attrs;
    const about = attr(attrs, "rdf:about");
    const nodeId = attr(attrs, "rdf:nodeID");
    const id = attr(attrs, "rdf:ID");
    const subject: RdfTerm = about !== undefined
      ? { type: "iri", value: about }
      : id !== undefined
        ? { type: "iri", value: `urn:ossie:rdfxml-id:${encodeURIComponent(id)}` }
        : { type: "blank", value: nodeId ?? `xml-${triples.length}` };
    if (tag !== "rdf:Description") {
      triples.push({ subject, predicate: RDF + "type", object: { type: "iri", value: expandName(tag) } });
    }
    for (const property of node.children) {
      const propertyName = property.name;
      const propertyAttrs = property.attrs;
      const resource = attr(propertyAttrs, "rdf:resource");
      const blank = attr(propertyAttrs, "rdf:nodeID");
      const datatype = attr(propertyAttrs, "rdf:datatype");
      const language = attr(propertyAttrs, "xml:lang");
      const content = text.slice(property.contentStart, property.contentEnd);
      const parseType = attr(propertyAttrs, "rdf:parseType");
      if (property.children.length || parseType !== undefined) {
        // Nested XML nodes and parseType constructs are retained as evidence, not interpreted.
        triples.push({
          subject,
          predicate: "urn:ossie:unsupported:rdfxml-nested-content",
          object: { type: "literal", value: content }
        });
        continue;
      }
      const value = content
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
        .trim();
      const object: RdfTerm = resource !== undefined
        ? { type: "iri", value: resource }
        : blank !== undefined
          ? { type: "blank", value: blank }
          : {
              type: "literal",
              value: decodeXmlEntities(value),
              ...(datatype ? { datatype } : {}),
              ...(language ? { language } : {})
            };
      triples.push({ subject, predicate: expandName(propertyName), object });
    }
  }
  if (triples.length === 0 && root.children.length > 0) {
    throw new Error("Malformed or unsupported RDF/XML node/property structure.");
  }
  return { triples, prefixes: namespaces };
};

const parseJsonLd = (text: string): ParsedRdf => {
  const input: unknown = JSON.parse(text);
  const triples: RdfTriple[] = [];
  const prefixes: Record<string, string> = {};
  let blankIndex = 0;
  type Context = { terms: Record<string, string>; vocab?: string; language?: string };
  const expand = (value: string, context: Context, vocab = true): string => {
    if (value.startsWith("@")) return value;
    const colon = value.indexOf(":");
    if (colon >= 0) {
      const prefix = context.terms[value.slice(0, colon)];
      return (prefix ?? value.slice(0, colon) + ":") + value.slice(colon + 1);
    }
    return context.terms[value] ?? (vocab && context.vocab ? context.vocab + value : value);
  };
  const applyContext = (raw: unknown, parent: Context): Context => {
    if (raw === undefined) return parent;
    if (raw === null) return { terms: {} };
    if (typeof raw === "string") {
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
        throw new Error(`Remote JSON-LD context "${raw}" is prohibited; only inline contexts are accepted.`);
      }
      throw new Error("JSON-LD context references must be inline objects; relative context files are not loaded.");
    }
    if (Array.isArray(raw)) return raw.reduce((ctx: Context, entry) => applyContext(entry, ctx), parent);
    if (!raw || typeof raw !== "object") throw new Error("Malformed JSON-LD @context.");
    const source = raw as Record<string, unknown>;
    if (source["@import"] !== undefined) {
      throw new Error("JSON-LD @import is outside the inline-only context subset; referenced contexts are never loaded.");
    }
    const next: Context = { terms: { ...parent.terms }, ...(parent.vocab ? { vocab: parent.vocab } : {}), ...(parent.language ? { language: parent.language } : {}) };
    if (typeof source["@vocab"] === "string") next.vocab = expand(source["@vocab"], parent, false);
    if (typeof source["@language"] === "string") next.language = source["@language"];
    for (const [term, definition] of Object.entries(source)) {
      if (term.startsWith("@")) continue;
      const id = typeof definition === "string"
        ? definition
        : definition && typeof definition === "object" && typeof (definition as Record<string, unknown>)["@id"] === "string"
          ? (definition as Record<string, string>)["@id"]!
          : null;
      if (id) next.terms[term] = expand(id, next, false);
    }
    for (const [term, iri] of Object.entries(next.terms)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(iri) && !iri.startsWith("@")) {
        const { namespace } = splitIri(iri);
        if (namespace && iri === namespace) prefixes[term] = namespace;
      }
    }
    return next;
  };
  const termValue = (value: unknown, context: Context): RdfTerm => {
    if (typeof value === "string") return { type: "literal", value, ...(context.language ? { language: context.language } : {}) };
    if (typeof value === "number" || typeof value === "boolean") {
      const datatype = typeof value === "boolean" ? XSD + "boolean" : Number.isInteger(value) ? XSD + "integer" : XSD + "double";
      return { type: "literal", value: String(value), datatype };
    }
    if (value && typeof value === "object" && "@id" in value) {
      const id = (value as Record<string, unknown>)["@id"];
      if (typeof id !== "string") throw new Error("JSON-LD @id values must be strings.");
      return id.startsWith("_:")
        ? { type: "blank", value: id.slice(2) }
        : { type: "iri", value: expand(id, context, false) };
    }
    if (value && typeof value === "object" && "@value" in value) {
      const record = value as Record<string, unknown>;
      return {
        type: "literal",
        value: String(record["@value"]),
        ...(typeof record["@language"] === "string" ? { language: record["@language"] } : {}),
        ...(typeof record["@type"] === "string" ? { datatype: expand(record["@type"], context, false) } : {})
      };
    }
    throw new Error("Unsupported JSON-LD value object in the bounded offline importer.");
  };
  const visit = (raw: unknown, inherited: Context): void => {
    if (Array.isArray(raw)) {
      raw.forEach((value) => visit(value, inherited));
      return;
    }
    if (!raw || typeof raw !== "object") throw new Error("JSON-LD graph entries must be objects.");
    const object = raw as Record<string, unknown>;
    const context = applyContext(object["@context"], inherited);
    if (Array.isArray(object["@graph"])) visit(object["@graph"], context);
    const rawId = object["@id"];
    const subject: RdfTerm = typeof rawId === "string"
      ? rawId.startsWith("_:")
        ? { type: "blank", value: rawId.slice(2) }
        : { type: "iri", value: expand(rawId, context, false) }
      : { type: "blank", value: `jsonld-${++blankIndex}` };
    const types = object["@type"] === undefined ? [] : Array.isArray(object["@type"]) ? object["@type"] : [object["@type"]];
    for (const type of types) {
      if (typeof type !== "string") throw new Error("JSON-LD @type values must be strings.");
      triples.push({ subject, predicate: RDF + "type", object: { type: "iri", value: expand(type, context, false) } });
    }
    for (const [key, rawValue] of Object.entries(object)) {
      if (key.startsWith("@")) continue;
      const predicate = expand(key, context);
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      for (const value of values) triples.push({ subject, predicate, object: termValue(value, context) });
    }
  };
  visit(input, { terms: {} });
  return { triples, prefixes };
};

const safeName = (raw: string): string => {
  const name = raw.normalize("NFKC").replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
  return name || "ImportedConcept";
};

const importTriples = (
  parsed: ParsedRdf,
  format: RdfInputFormat,
  fileName: string
): ConversionReport => {
  const triples = parsed.triples;
  const prefixByNamespace = new Map<string, string>();
  const prefixes: Record<string, string> = {};
  const usedPrefixes = new Set<string>();
  const requested = Object.entries(parsed.prefixes).sort(([a], [b]) => a.localeCompare(b));
  for (const [prefix, iri] of requested) {
    if (!prefix || !/^[A-Za-z_][A-Za-z0-9._-]*$/.test(prefix) || usedPrefixes.has(prefix)) continue;
    prefixes[prefix] = iri;
    prefixByNamespace.set(iri, prefix);
    usedPrefixes.add(prefix);
  }
  const allIris = triples.flatMap((triple) => [
    ...(triple.subject.type === "iri" ? [triple.subject.value] : []),
    triple.predicate,
    ...(triple.object.type === "iri" ? [triple.object.value] : []),
    ...(triple.object.datatype ? [triple.object.datatype] : [])
  ]);
  for (const iri of allIris.sort()) {
    const { namespace } = splitIri(iri);
    if (!namespace || prefixByNamespace.has(namespace)) continue;
    let prefix = safeName(namespace.split(/[/#]/).filter(Boolean).pop() ?? "ns").toLowerCase();
    if (!/^[A-Za-z_]/.test(prefix)) prefix = `ns_${prefix}`;
    const base = prefix;
    let suffix = 2;
    while (usedPrefixes.has(prefix)) prefix = `${base}${suffix++}`;
    prefixes[prefix] = namespace;
    prefixByNamespace.set(namespace, prefix);
    usedPrefixes.add(prefix);
  }
  const qname = (iri: string): string => {
    const { namespace, local } = splitIri(iri);
    const prefix = prefixByNamespace.get(namespace);
    return prefix && local && /^[A-Za-z_][A-Za-z0-9._-]*$/.test(local) ? `${prefix}:${local}` : iri;
  };
  const iriLocal = (iri: string): string => {
    const local = splitIri(iri).local;
    try { return decodeURIComponent(local); } catch { return local; }
  };
  const bySubject = new Map<string, RdfTriple[]>();
  const sortedTriples = [...triples].sort((a, b) =>
    a.subject.value.localeCompare(b.subject.value) ||
    a.predicate.localeCompare(b.predicate) ||
    a.object.value.localeCompare(b.object.value) ||
    (a.object.language ?? "").localeCompare(b.object.language ?? "") ||
    (a.object.datatype ?? "").localeCompare(b.object.datatype ?? "")
  );
  for (const triple of sortedTriples) {
    const values = bySubject.get(triple.subject.value) ?? [];
    values.push(triple);
    bySubject.set(triple.subject.value, values);
  }
  const classIris = new Set<string>();
  const skosConcepts = new Set<string>();
  for (const triple of triples) {
    if (triple.subject.type !== "iri" || triple.object.type !== "iri" || triple.predicate !== RDF + "type") continue;
    if (triple.object.value === OWL + "Class" || triple.object.value === RDFS + "Class") classIris.add(triple.subject.value);
    if (triple.object.value === SKOS + "Concept") skosConcepts.add(triple.subject.value);
  }
  for (const triple of triples) {
    if (
      triple.subject.type === "iri" &&
      [SKOS + "prefLabel", SKOS + "altLabel", SKOS + "definition"].includes(triple.predicate)
    ) skosConcepts.add(triple.subject.value);
  }
  for (const triple of triples) {
    if (triple.predicate === RDFS + "subClassOf" && triple.subject.type === "iri") {
      classIris.add(triple.subject.value);
      if (triple.object.type === "iri") classIris.add(triple.object.value);
    }
  }
  const classes = [...new Set([...classIris, ...skosConcepts])].sort();
  const nameByIri = new Map<string, string>();
  const usedNames = new Set<string>();
  for (const iri of classes) {
    const base = safeName(iriLocal(iri));
    let name = base;
    let suffix = 2;
    while (usedNames.has(name)) name = `${base}_${suffix++}`;
    usedNames.add(name);
    nameByIri.set(iri, name);
  }
  const components: Record<string, unknown>[] = classes.map((iri) => {
    const subjectTriples = bySubject.get(iri) ?? [];
    const labels = subjectTriples.filter((triple) =>
      [RDFS + "label", SKOS + "prefLabel"].includes(triple.predicate) && triple.object.type === "literal"
    ).map((triple) => triple.object);
    const label = labels[0];
    const descriptions = subjectTriples.filter((triple) =>
      [RDFS + "comment", SKOS + "definition"].includes(triple.predicate) && triple.object.type === "literal"
    ).map((triple) => triple.object);
    const description = descriptions[0]?.value;
    const extendsTo = subjectTriples
      .filter((triple) => triple.predicate === RDFS + "subClassOf" && triple.object.type === "iri")
      .map((triple) => nameByIri.get(triple.object.value) ?? qname(triple.object.value));
    const annotations: Record<string, unknown> = {
      rdf_import: {
        source_iri: iri,
        source_types: subjectTriples.filter((triple) => triple.predicate === RDF + "type").map((triple) => triple.object.value).sort(),
        ...(label ? {
          preferred_label: label.value,
          ...(label.language ? { preferred_label_language: label.language } : {})
        } : {}),
        ...(labels.length ? { label_values: labels.map((value) => ({ value: value.value, ...(value.language ? { language: value.language } : {}) })) } : {}),
        ...(descriptions.length ? { definition_values: descriptions.map((value) => ({ value: value.value, ...(value.language ? { language: value.language } : {}) })) } : {}),
        ...(subjectTriples.some((triple) => triple.predicate === SKOS + "Concept")
          ? { concept_scheme: "SKOS" }
          : {})
      }
    };
    const alternateLabels = subjectTriples
      .filter((triple) => triple.predicate === SKOS + "altLabel" && triple.object.type === "literal")
      .map((triple) => ({ value: triple.object.value, ...(triple.object.language ? { language: triple.object.language } : {}) }))
      .sort((a, b) => a.value.localeCompare(b.value) || (a.language ?? "").localeCompare(b.language ?? ""));
    if (alternateLabels.length) annotations["skos_alt_labels"] = alternateLabels;
    return {
      concept: nameByIri.get(iri),
      type: skosConcepts.has(iri) && !classIris.has(iri) ? "ValueType" : "EntityType",
      ...(description ? { description } : {}),
      annotations: { ...annotations, ...(alternateLabels.length ? { skos_alt_labels: alternateLabels } : {}) },
      ...(extendsTo.length ? { extends: [...new Set(extendsTo)].sort() } : {}),
      iri: qname(iri)
    };
  });
  const objectProperties = [...new Set(triples
    .filter((triple) => triple.predicate === RDF + "type" && triple.object.type === "iri" && triple.object.value === OWL + "ObjectProperty")
    .filter((triple) => triple.subject.type === "iri")
    .map((triple) => triple.subject.value))].sort();
  const mappedRelationTriples = new Set<RdfTriple>();
  let mappedRelationshipCount = 0;
  for (const property of objectProperties) {
    const statements = bySubject.get(property) ?? [];
    const domains = statements.filter((triple) => triple.predicate === RDFS + "domain" && triple.object.type === "iri");
    const ranges = statements.filter((triple) => triple.predicate === RDFS + "range" && triple.object.type === "iri");
    if (domains.length !== 1 || ranges.length !== 1 || !nameByIri.has(domains[0]!.object.value) || !nameByIri.has(ranges[0]!.object.value)) continue;
    const domainIri = domains[0]!.object.value;
    const rangeIri = ranges[0]!.object.value;
    const component = components.find((value) => value["concept"] === nameByIri.get(domainIri));
    if (!component) continue;
    const rels = Array.isArray(component["relationships"]) ? component["relationships"] as Record<string, unknown>[] : [];
    const label = statements.find((triple) => [RDFS + "label", SKOS + "prefLabel"].includes(triple.predicate) && triple.object.type === "literal")?.object.value;
    const comment = statements.find((triple) => [RDFS + "comment", SKOS + "definition"].includes(triple.predicate) && triple.object.type === "literal")?.object.value;
    rels.push({
      name: safeName(iriLocal(property)),
      verbalizes: [`{${nameByIri.get(domainIri)}} ${label ?? safeName(iriLocal(property))} {${nameByIri.get(rangeIri)}}`],
      roles: [{ concept: nameByIri.get(rangeIri) }],
      ...(comment ? { description: comment } : {}),
      iri: qname(property),
      annotations: {
        rdf_import: {
          source_iri: property,
          source_types: statements.filter((triple) => triple.predicate === RDF + "type").map((triple) => triple.object.value).sort(),
          labels: statements.filter((triple) => [RDFS + "label", SKOS + "prefLabel"].includes(triple.predicate) && triple.object.type === "literal").map((triple) => ({ value: triple.object.value, ...(triple.object.language ? { language: triple.object.language } : {}) })),
          definitions: statements.filter((triple) => [RDFS + "comment", SKOS + "definition"].includes(triple.predicate) && triple.object.type === "literal").map((triple) => ({ value: triple.object.value, ...(triple.object.language ? { language: triple.object.language } : {}) })),
          domain_iri: domainIri,
          range_iri: rangeIri
        }
      }
    });
    component["relationships"] = rels;
    for (const statement of statements) {
      if (
        (statement.predicate === RDF + "type" && statement.object.value === OWL + "ObjectProperty") ||
        ([RDFS + "domain", RDFS + "range"].includes(statement.predicate) && statement.object.type === "iri") ||
        ([RDFS + "label", SKOS + "prefLabel", RDFS + "comment", SKOS + "definition"].includes(statement.predicate) && statement.object.type === "literal")
      ) mappedRelationTriples.add(statement);
    }
    mappedRelationshipCount += 1;
  }
  const unmapped = triples.filter((triple) => {
    if (mappedRelationTriples.has(triple)) return false;
    if (triple.subject.type === "iri" && nameByIri.has(triple.subject.value)) {
      if (triple.predicate === RDFS + "subClassOf") return triple.object.type !== "iri";
      if (triple.predicate === RDF + "type" && triple.object.type === "iri") return false;
      if (
        [RDFS + "label", SKOS + "prefLabel", RDFS + "comment", SKOS + "definition", SKOS + "altLabel"].includes(triple.predicate) &&
        triple.object.type === "literal"
      ) return false;
    }
    return true;
  }).sort((a, b) =>
    a.subject.value.localeCompare(b.subject.value) ||
    a.predicate.localeCompare(b.predicate) ||
    a.object.value.localeCompare(b.object.value)
  );
  const blankTerms = triples.filter((triple) => triple.subject.type === "blank" || triple.object.type === "blank");
  const unsupportedPredicates = [...new Set(unmapped.map((triple) => triple.predicate))].sort();
  const evidence = unmapped.map((triple) => ({
    subject: triple.subject.type === "iri" ? triple.subject.value : `_:${triple.subject.value}`,
    predicate: triple.predicate,
    object: triple.object.type === "iri"
      ? { iri: triple.object.value }
      : triple.object.type === "blank"
        ? { blank_node: triple.object.value }
        : { value: triple.object.value, ...(triple.object.language ? { language: triple.object.language } : {}), ...(triple.object.datatype ? { datatype: triple.object.datatype } : {}) }
  }));
  const ontologyComponents = classes.length
    ? components
    : [{
          concept: "RdfImportNoSupportedClasses",
          type: "EntityType",
          annotations: { rdf_import: { status: "no_supported_classes" } }
        }];
  const ontologyAnnotations = {
    rdf_import: {
      source_format: format,
      fidelity_scope: "Bounded offline RDF subset: classes, labels/comments, subclass links, simple named object properties, and SKOS preferred/alternate labels/definitions.",
        ...(classes.length === 0 ? { status: "no_supported_classes" } : {}),
      ...(evidence.length ? { unmapped_triples: evidence } : {})
    }
  };
  const ontology = {
    version: "0.3.0.dev0",
    name: safeName(fileName.replace(/\.[^.]+$/, "")),
    description: `Imported from ${format}; this is a bounded RDF conversion, not a complete OWL reasoner.`,
    prefixes,
    ontology: ontologyComponents,
    annotations: ontologyAnnotations
  };
  const unconvertibleItems: ConversionReport["unconvertibleItems"] = [];
  if (classes.length === 0) {
    unconvertibleItems.push({ sourcePath: "/", reason: "No named OWL/RDFS classes or SKOS concepts were found in the supported subset." });
  }
  if (unmapped.length) {
    unconvertibleItems.push({
      sourcePath: "/triples",
      reason: `${unmapped.length} triple(s) using unsupported predicates/subjects or unsupported OWL constructs are retained verbatim as annotations; predicates: ${unsupportedPredicates.join(", ") || "(blank-node-only)"}.`
    });
  }
  const unsupportedRdfXmlContent = format === "rdfxml"
    ? triples.filter((triple) => triple.predicate === "urn:ossie:unsupported:rdfxml-nested-content").length
    : 0;
  if (unsupportedRdfXmlContent) {
    unconvertibleItems.push({
      sourcePath: "/rdfxml/nested-content",
      reason: `${unsupportedRdfXmlContent} RDF/XML nested node or rdf:parseType construct(s) are retained as annotation evidence but are not interpreted.`
    });
  }
  if (blankTerms.length) {
    unconvertibleItems.push({
      sourcePath: "/blank-nodes",
      reason: `${blankTerms.length} triple occurrence(s) involve blank nodes; blank-node identity is retained as annotation evidence but their OWL/RDF semantics are not interpreted.`
    });
  }
  unconvertibleItems.push({
    sourcePath: "/",
    reason: "Import is deliberately limited to the documented offline RDF subset; OWL inference, restrictions, equivalence, property chains, and RDF collection semantics are not implemented."
  });
  const outputName = fileName.replace(/\.[^.]+$/, "") + ".ontology.yaml";
  return {
    sourceFormat: format,
    targetFormat: "ossie-0.3.0.dev0",
    lossless: false,
    mappedCount: classes.length + mappedRelationshipCount,
    carriedViaAnnotationsCount: unmapped.length + classes.length,
    unconvertibleItems,
    outputArtifacts: [{ fileName: outputName, mediaType: "application/yaml", content: stringify(ontology) }]
  };
};

/**
 * Imports a bounded, fully offline RDF subset. Only inline JSON-LD contexts are accepted.
 * RDF/XML DTD/entity declarations are rejected before parsing; no parser performs I/O.
 */
export function importRdfToOssie(
  input: string,
  format: RdfInputFormat,
  fileName = "import.rdf"
): ConversionReport {
  try {
    const parsed = format === "turtle"
      ? parseTurtle(input)
      : format === "jsonld"
        ? parseJsonLd(input)
        : format === "rdfxml"
          ? parseRdfXml(input)
          : (() => { throw new Error(`Unsupported RDF input format "${String(format)}".`); })();
    return importTriples(parsed, format, fileName);
  } catch (error) {
    return rdfReportError(format, fileName, error instanceof Error ? error.message : "RDF input is malformed.");
  }
}

interface ExportTriple {
  subject: string;
  predicate: string;
  object: RdfTerm;
  sourcePath: string;
}

const nodeIri = (node: CanonicalGraph["nodes"][number]): string => {
  const expanded = node.iri?.expanded;
  if (expanded && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(expanded)) return expanded;
  const raw = node.iri?.raw;
  if (raw && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw)) return raw;
  return `urn:ossie:${encodeURIComponent(node.qualifiedName ?? node.id)}`;
};

const graphExportTriples = (graph: CanonicalGraph): { triples: ExportTriple[]; losses: ConversionReport["unconvertibleItems"] } => {
  const triples: ExportTriple[] = [];
  const losses: ConversionReport["unconvertibleItems"] = [];
  const concepts = byId(graph.nodes.filter((node) => node.kind === "concept" && node.conceptType !== "BuiltIn"));
  const byConceptName = new Map(concepts.map((node) => [node.id, node]));
  for (const builtin of graph.nodes.filter((node) => node.kind === "concept" && node.conceptType === "BuiltIn")) {
    losses.push({ sourcePath: sourcePath(builtin), reason: "Ossie built-in concepts are not emitted as asserted OWL/SKOS classes." });
  }
  for (const node of concepts) {
    const iri = nodeIri(node);
    triples.push({ subject: iri, predicate: RDF + "type", object: { type: "iri", value: node.conceptType === "ValueType" ? SKOS + "Concept" : OWL + "Class" }, sourcePath: sourcePath(node) });
    triples.push({ subject: iri, predicate: RDFS + "label", object: { type: "literal", value: node.label }, sourcePath: sourcePath(node) });
    if (node.definition) triples.push({ subject: iri, predicate: RDFS + "comment", object: { type: "literal", value: node.definition }, sourcePath: sourcePath(node) });
    if (node.synonyms?.length) {
      for (const synonym of node.synonyms) triples.push({ subject: iri, predicate: SKOS + "altLabel", object: { type: "literal", value: synonym }, sourcePath: sourcePath(node) });
    }
    for (const edge of graph.edges.filter((candidate) => candidate.type === "EXTENDS" && candidate.source === node.id)) {
      const parent = byConceptName.get(edge.target);
      if (parent) triples.push({ subject: iri, predicate: RDFS + "subClassOf", object: { type: "iri", value: nodeIri(parent) }, sourcePath: edge.provenance.origin === "source" ? `${edge.provenance.relativePath}${edge.provenance.path}` : edge.id });
      else losses.push({ sourcePath: edge.id, reason: "Subclass edge target is not an exported named concept." });
    }
    if (node.annotations && Object.keys(node.annotations).length) losses.push({ sourcePath: sourcePath(node), reason: "Ossie concept annotations do not have a general RDF mapping and are not emitted." });
    if (node.nonportableExtensions?.length) losses.push({ sourcePath: sourcePath(node), reason: "Ossie nonportable extensions are not represented in RDF export." });
    if (node.extensions && Object.keys(node.extensions).length) losses.push({ sourcePath: sourcePath(node), reason: "Unknown concept extensions are not represented in RDF export." });
  }
  for (const relationship of byId(graph.nodes.filter((node) => node.kind === "ontology_relationship"))) {
    const roles = [...(relationship.roles ?? [])].sort((a, b) => a.position - b.position);
    const owner = roles[0] && byConceptName.get(roles[0].conceptId);
    const range = roles[1] && byConceptName.get(roles[1].conceptId);
    if (!owner || !range) {
      losses.push({ sourcePath: sourcePath(relationship), reason: "Only binary ontology relationships with two exported concept role bindings can be emitted as OWL object properties." });
      continue;
    }
    const iri = nodeIri(relationship);
    triples.push({ subject: iri, predicate: RDF + "type", object: { type: "iri", value: OWL + "ObjectProperty" }, sourcePath: sourcePath(relationship) });
    triples.push({ subject: iri, predicate: RDFS + "label", object: { type: "literal", value: relationship.label }, sourcePath: sourcePath(relationship) });
    triples.push({ subject: iri, predicate: RDFS + "domain", object: { type: "iri", value: nodeIri(owner) }, sourcePath: sourcePath(relationship) });
    triples.push({ subject: iri, predicate: RDFS + "range", object: { type: "iri", value: nodeIri(range) }, sourcePath: sourcePath(relationship) });
    if (relationship.definition) triples.push({ subject: iri, predicate: RDFS + "comment", object: { type: "literal", value: relationship.definition }, sourcePath: sourcePath(relationship) });
    if (roles.length !== 2) losses.push({ sourcePath: sourcePath(relationship), reason: "N-ary relationship roles beyond the first two are not emitted in the binary OWL ObjectProperty projection." });
    if (relationship.multiplicity !== null && relationship.multiplicity !== undefined) losses.push({ sourcePath: sourcePath(relationship), reason: "Ossie relationship multiplicity is not represented by this OWL ObjectProperty projection." });
    if (relationship.verbalizes?.length) losses.push({ sourcePath: sourcePath(relationship), reason: "Relationship verbalizations are not represented in RDF export." });
    if (relationship.annotations && Object.keys(relationship.annotations).length) losses.push({ sourcePath: sourcePath(relationship), reason: "Relationship annotations are not included in RDF export." });
    if (relationship.nonportableExtensions?.length) losses.push({ sourcePath: sourcePath(relationship), reason: "Relationship nonportable_extensions are not included in RDF export." });
    if (relationship.extensions && Object.keys(relationship.extensions).length) losses.push({ sourcePath: sourcePath(relationship), reason: "Unknown relationship extensions are not represented in RDF export." });
    for (const role of roles) {
      if (role.roleName) losses.push({ sourcePath: role.provenance?.origin === "source" ? `${role.provenance.relativePath}${role.provenance.path}` : sourcePath(relationship), reason: `Role name "${role.roleName}" is not represented by the OWL domain/range projection.` });
      if (role.annotations && Object.keys(role.annotations).length) losses.push({ sourcePath: role.provenance?.origin === "source" ? `${role.provenance.relativePath}${role.provenance.path}` : sourcePath(relationship), reason: "Role annotations are not represented in RDF export." });
    }
  }
  for (const node of graph.nodes.filter((candidate) => candidate.kind !== "concept" && candidate.kind !== "ontology_relationship" && candidate.kind !== "domain")) {
    losses.push({ sourcePath: sourcePath(node), reason: `${node.kind} node is outside the ontological OWL/SKOS export subset.` });
  }
  for (const edge of graph.edges) {
    if (!["EXTENDS", "DECLARES_RELATIONSHIP", "HAS_ROLE"].includes(edge.type)) {
      losses.push({ sourcePath: edge.provenance.origin === "source" ? `${edge.provenance.relativePath}${edge.provenance.path}` : edge.id, reason: `${edge.type} edge is not represented in OWL/SKOS export.` });
    } else if (edge.metadata && Object.keys(edge.metadata).length > 0) {
      losses.push({
        sourcePath: edge.provenance.origin === "source" ? `${edge.provenance.relativePath}${edge.provenance.path}` : edge.id,
        reason: `${edge.type} edge metadata is not represented in RDF export.`
      });
    }
  }
  return { triples, losses };
};

const turtleEscape = (value: string): string =>
  `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;

const renderTurtleTerm = (term: RdfTerm): string => {
  if (term.type === "iri") return `<${term.value.replace(/>/g, "%3E")}>`;
  if (term.type === "blank") return `_:${term.value}`;
  return `${turtleEscape(term.value)}${term.language ? `@${term.language}` : ""}${term.datatype ? `^^<${term.datatype}>` : ""}`;
};

/** Exports named ontology evidence to deterministic Turtle; unsupported graph content is reported. */
export function exportToTurtle(graph: CanonicalGraph): ConversionReport {
  const { triples, losses } = graphExportTriples(graph);
  const lines = [
    `@prefix rdf: <${RDF}> .`,
    `@prefix rdfs: <${RDFS}> .`,
    `@prefix owl: <${OWL}> .`,
    `@prefix skos: <${SKOS}> .`,
    ""
  ];
  for (const triple of triples.sort((a, b) => a.subject.localeCompare(b.subject) || a.predicate.localeCompare(b.predicate) || a.object.value.localeCompare(b.object.value))) {
    lines.push(`<${triple.subject}> <${triple.predicate}> ${renderTurtleTerm(triple.object)} .`);
  }
  losses.push({ sourcePath: "/", reason: "Turtle export is a bounded OWL/SKOS projection and does not preserve all Ossie metadata or imply complete OWL fidelity." });
  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "turtle",
    lossless: false,
    mappedCount: triples.length,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems: losses,
    outputArtifacts: [{ fileName: "ontology.ttl", mediaType: "text/turtle", content: `${lines.join("\n")}\n` }]
  };
}

/** Exports the same bounded OWL/SKOS projection as JSON-LD without dereferencing any context. */
export function exportToJsonLd(graph: CanonicalGraph): ConversionReport {
  const { triples, losses } = graphExportTriples(graph);
  const nodes = new Map<string, Record<string, unknown>>();
  for (const triple of triples) {
    const node = nodes.get(triple.subject) ?? { "@id": triple.subject };
    const values = Array.isArray(node[triple.predicate]) ? node[triple.predicate] as unknown[] : [];
    values.push(triple.object.type === "iri" ? { "@id": triple.object.value } :
      triple.object.type === "blank" ? { "@id": `_:${triple.object.value}` } :
        { "@value": triple.object.value, ...(triple.object.language ? { "@language": triple.object.language } : {}), ...(triple.object.datatype ? { "@type": triple.object.datatype } : {}) });
    node[triple.predicate] = values;
    nodes.set(triple.subject, node);
  }
  losses.push({ sourcePath: "/", reason: "JSON-LD export is a bounded OWL/SKOS projection and does not preserve all Ossie metadata or imply complete OWL fidelity." });
  const output = { "@context": {}, "@graph": [...nodes.values()].sort((a, b) => String(a["@id"]).localeCompare(String(b["@id"]))) };
  return {
    sourceFormat: "ossie-canonical-graph",
    targetFormat: "jsonld",
    lossless: false,
    mappedCount: triples.length,
    carriedViaAnnotationsCount: 0,
    unconvertibleItems: losses,
    outputArtifacts: [{ fileName: "ontology.jsonld", mediaType: "application/ld+json", content: `${JSON.stringify(output, null, 2)}\n` }]
  };
}
