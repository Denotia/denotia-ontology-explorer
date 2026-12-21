import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { buildCanonicalGraph } from "@denotia/core";
import { validateAgainstSchema } from "../packages/core/src/schema-test-utils.js";
import {
  exportToJsonLd,
  exportToTurtle,
  importRdfToOssie,
  type ConversionReport,
  type RdfInputFormat
} from "@denotia/converters-local";

const reportContract = JSON.parse(readFileSync("contracts/conversion-report.schema.json", "utf8")) as Record<string, unknown>;

const assertReport = (report: ConversionReport): void => {
  expect(validateAgainstSchema(reportContract, report)).toEqual([]);
};

const ontologyYaml = [
  'version: "0.3.0.dev0"',
  "name: RDF_test",
  "prefixes:",
  "  ex: https://example.test/",
  "ontology:",
  "  - concept: Parent",
  "    type: EntityType",
  "    iri: ex:Parent",
  "  - concept: Child",
  "    type: EntityType",
  "    extends: [Parent]",
  "    iri: ex:Child",
  "    relationships:",
  "      - name: relatedTo",
  "        verbalizes: ['{Child} related to {Parent}']",
  "        roles:",
  "          - concept: Parent",
  ""
].join("\n");

const graph = buildCanonicalGraph(
  [{ relativePath: "test.ontology.yaml", name: "test.ontology.yaml", text: ontologyYaml }],
  { workspaceId: "rdf-test" }
);

const validTurtle = [
  "@prefix ex: <https://example.test/> .",
  "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
  "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
  "@prefix skos: <http://www.w3.org/2004/02/skos/core#> .",
  "ex:Parent a owl:Class ; rdfs:label \"Parent\"@en ; rdfs:comment \"A parent class.\" .",
  "ex:Child a owl:Class ; rdfs:label \"Child\" ; rdfs:subClassOf ex:Parent ; skos:altLabel \"Junior\" ; skos:definition \"A child class.\" .",
  "ex:relatedTo a owl:ObjectProperty ; rdfs:domain ex:Child ; rdfs:range ex:Parent ; rdfs:label \"related to\" .",
  "ex:VocabEntry skos:prefLabel \"Vocabulary entry\"@en ; skos:altLabel \"Term\" ; skos:definition \"A SKOS concept.\" .",
  "ex:opaque ex:custom \"retained evidence\" .",
  ""
].join("\n");

describe("offline RDF conversion [REQ-CNV-001, REQ-CNV-004]", () => {
  it("[REQ-CNV-001] imports supported Turtle classes, labels, subclass links, simple object properties, and SKOS metadata", () => {
    const report = importRdfToOssie(validTurtle, "turtle", "sample.ttl");
    const artifact = report.outputArtifacts[0]!;
    expect(artifact.fileName).toBe("sample.ontology.yaml");
    expect(artifact.content).toContain("version: 0.3.0.dev0");
    expect(artifact.content).toContain("preferred_label: Child");
    expect(artifact.content).toContain("skos_alt_labels:");
    expect(artifact.content).toContain("relatedTo");
    expect(artifact.content).toContain("type: ValueType");
    expect(artifact.content).toContain("Vocabulary entry");
    expect(artifact.content).toContain("unmapped_triples:");
    expect(report.lossless).toBe(false);
    expect(report.carriedViaAnnotationsCount).toBeGreaterThan(0);
    expect(report.unconvertibleItems.some((item) => item.reason.includes("OWL inference"))).toBe(true);
    const reordered = [
      ...validTurtle.split("\n").slice(0, 4),
      ...validTurtle.split("\n").slice(4, -1).reverse(),
      ""
    ].join("\n");
    expect(importRdfToOssie(reordered, "turtle", "sample.ttl").outputArtifacts).toEqual(report.outputArtifacts);
    const importedGraph = buildCanonicalGraph(
      [{ relativePath: artifact.fileName, name: artifact.fileName, text: artifact.content }],
      { workspaceId: "imported-rdf" }
    );
    expect(importedGraph.diagnostics.filter((diagnostic) => diagnostic.stage === "schema" && diagnostic.severity === "error")).toEqual([]);
    assertReport(report);
  });

  it("[REQ-CNV-001] accepts inline JSON-LD contexts and creates stable Ossie YAML", () => {
    const input = JSON.stringify({
      "@context": {
        ex: "https://example.test/",
        owl: "http://www.w3.org/2002/07/owl#",
        rdfs: "http://www.w3.org/2000/01/rdf-schema#",
        label: "rdfs:label"
      },
      "@graph": [
        { "@id": "ex:Thing", "@type": "owl:Class", label: "Thing" },
        { "@id": "ex:Other", "@type": "owl:Class", "rdfs:subClassOf": { "@id": "ex:Thing" } }
      ]
    });
    const first = importRdfToOssie(input, "jsonld");
    expect(importRdfToOssie(input, "jsonld").outputArtifacts).toEqual(first.outputArtifacts);
    expect(first.outputArtifacts[0]?.content).toContain("Thing");
    expect(first.outputArtifacts[0]?.content).toContain("extends:");
    assertReport(first);
  });

  it("[REQ-CNV-001] rejects remote JSON-LD contexts without resolving or fetching them", () => {
    const report = importRdfToOssie(
      JSON.stringify({ "@context": "https://remote.example/context.jsonld", "@id": "https://example.test/C" }),
      "jsonld"
    );
    expect(report.unconvertibleItems[0]?.reason).toContain("Remote JSON-LD context");
    expect(report.outputArtifacts[0]?.content).toContain("status: rejected");
    assertReport(report);
    const importedContext = importRdfToOssie(
      JSON.stringify({ "@context": { "@import": "https://remote.example/context.jsonld" }, "@id": "https://example.test/C" }),
      "jsonld"
    );
    expect(importedContext.unconvertibleItems[0]?.reason).toContain("@import is outside the inline-only context subset");
    assertReport(importedContext);
  });

  it("[REQ-CNV-001] imports a safe RDF/XML subset and rejects external-entity declarations", () => {
    const xml = [
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"',
      '         xmlns:owl="http://www.w3.org/2002/07/owl#"',
      '         xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#">',
      '  <owl:Class rdf:about="https://example.test/XmlClass">',
      "    <rdfs:label>XML class</rdfs:label>",
      "  </owl:Class>",
      "</rdf:RDF>"
    ].join("\n");
    const report = importRdfToOssie(xml, "rdfxml");
    expect(report.outputArtifacts[0]?.content).toContain("XmlClass");
    assertReport(report);

    const malicious = importRdfToOssie(
      '<!DOCTYPE rdf:RDF [<!ENTITY x SYSTEM "file:///private">]><rdf:RDF/>',
      "rdfxml"
    );
    expect(malicious.unconvertibleItems[0]?.reason).toContain("DOCTYPE and entity declarations are disabled");
    assertReport(malicious);
  });

  it("[REQ-CNV-001] ignores RDF/XML comments and bounds nested same-name elements with explicit loss reports", () => {
    const xml = [
      '<!-- <owl:Class rdf:about="https://example.test/CommentOnly"/> -->',
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"',
      '         xmlns:owl="http://www.w3.org/2002/07/owl#"',
      '         xmlns:ex="https://example.test/">',
      '  <owl:Class rdf:about="https://example.test/XmlClass"/>',
      '  <rdf:Description rdf:about="https://example.test/Parent">',
      '    <ex:related><rdf:Description rdf:about="https://example.test/Child"/></ex:related>',
      '  </rdf:Description>',
      '</rdf:RDF>'
    ].join("\n");
    const report = importRdfToOssie(xml, "rdfxml");
    const output = report.outputArtifacts[0]!.content;
    expect(output).toContain("XmlClass");
    expect(output).not.toContain("CommentOnly");
    expect(report.unconvertibleItems.some((item) => item.sourcePath === "/rdfxml/nested-content")).toBe(true);
    assertReport(report);
  });

  it("[REQ-CNV-001] decodes Turtle Unicode escapes while preserving standard string escapes", () => {
    const source = [
      "@prefix ex: <https://example.test/> .",
      "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
      "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
      'ex:Escaped a owl:Class ; rdfs:label "Caf\\u00E9 \\U0001F600 line\\nquote\\" slash\\\\" .'
    ].join("\n");
    const report = importRdfToOssie(source, "turtle");
    const label = parseDocument(report.outputArtifacts[0]!.content)
      .getIn(["ontology", 0, "annotations", "rdf_import", "preferred_label"]);
    expect(label).toBe('Café 😀 line\nquote" slash\\');
    assertReport(report);
  });

  it("[REQ-CNV-004] returns schema-valid reports for malformed inputs and reports bounded-parser limitations", () => {
    const malformedCases: [string, RdfInputFormat][] = [
      ["@prefix ex: <https://example.test/> . ex:Bad ex:predicate", "turtle"],
      ["{not-json", "jsonld"],
      ["<rdf:RDF><rdf:Description></rdf:RDF>", "rdfxml"]
    ];
    for (const [source, format] of malformedCases) {
      const report = importRdfToOssie(source, format);
      expect(report.lossless).toBe(false);
      expect(report.unconvertibleItems.length).toBeGreaterThan(0);
      const importedGraph = buildCanonicalGraph(
        [{ relativePath: report.outputArtifacts[0]!.fileName, name: report.outputArtifacts[0]!.fileName, text: report.outputArtifacts[0]!.content }],
        { workspaceId: "rejected-import" }
      );
      expect(importedGraph.diagnostics.filter((diagnostic) => diagnostic.stage === "schema" && diagnostic.severity === "error")).toEqual([]);
      assertReport(report);
    }
  });

  it("[REQ-CNV-001] exports deterministic Turtle and JSON-LD with graph-evidence loss reports", () => {
    const turtle = exportToTurtle(graph);
    const jsonld = exportToJsonLd(graph);
    expect(exportToTurtle(graph).outputArtifacts).toEqual(turtle.outputArtifacts);
    expect(turtle.outputArtifacts[0]?.content).toContain("owl#");
    expect(JSON.parse(jsonld.outputArtifacts[0]!.content)).toHaveProperty("@graph");
    expect(turtle.lossless).toBe(false);
    expect(jsonld.unconvertibleItems.some((item) => item.reason.includes("metadata"))).toBe(true);
    assertReport(turtle);
    assertReport(jsonld);
  });
});
