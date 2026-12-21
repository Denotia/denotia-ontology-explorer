import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect,it } from "vitest";
import { buildCanonicalGraph, createSearchIndex, parseDocumentData, restoreParsedDocument } from "@denotia/core";
import { checkWorkspacePath } from "@denotia/core/cli";
import { QualifiedText } from "../packages/ui-workbench/src/qualified-text.js";
import { CompanionPanel, ConceptDetail } from "../packages/ui-workbench/src/companion-panel.js";

it("[REQ-IMP-003] retains cloned source pointers and diagnoses cyclic and dangling registry references at the authored paths", () => {
  const text = "model:\n  name: R\n  domains:\n  - {id: A, ontology: a.yaml, depends_on: [B]}\n  - {id: B, ontology: b.yaml, depends_on: [A]}\n";
  const file = {text,relativePath:"registry/model.yaml",name:"model.yaml"};
  const source = restoreParsedDocument(structuredClone(parseDocumentData("D",file.relativePath,file.name,text)));
  const graph = buildCanonicalGraph([file]);
  const cycle = graph.diagnostics.find(d => d.message.includes("Cyclic domain dependency"));
  expect(cycle?.location.path).toBe("/model/domains/1/depends_on/0");
  const at = source.locatePointer(cycle!.location.path);
  expect(text.slice(at.startOffset,at.endOffset)).toBe("A");
  expect(graph.diagnostics.some(d => d.location.path === "/model/domains/1/ontology" && d.ruleId === "CMP_UNRESOLVED_TARGET")).toBe(true);
});

it("[REQ-CON-010] uses the declared primitive chain and incoming role references for a real ValueType", () => {
  const graph = checkWorkspacePath("fixtures/ossie-flights").canonicalGraph;
  const detail = renderToStaticMarkup(createElement(ConceptDetail,{graph,conceptId:"concept:Flights::RunwayLength"}));
  expect(detail).toContain("NrFeet");
  expect(detail).toContain("builtin:Decimal");
  expect(detail).toContain("Incoming role participations");
  expect(detail).toMatch(/Runway[.#][^<]*length/i);
});

it("[REQ-VOC-002] [REQ-DEF-003] [REQ-DEF-005] preserves independent glossary search hits, exact qualified prose links and an empty gap fixture", () => {
  const graph = checkWorkspacePath("fixtures/property-lease").canonicalGraph;
  const index = createSearchIndex(graph);
  for (const kind of ["external_standard","vocabulary","vocabulary_value","glossary_term"] as const) {
    const node = graph.nodes.find(n => n.kind === kind)!;
    expect(index.query(node.label,100,{kind}).map(hit => hit.nodeId)).toContain(node.id);
  }
  const text = "Compare property.lease.lease, not missing.property.";
  const html = renderToStaticMarkup(createElement(QualifiedText,{graph,text,navigate:()=>{}}));
  expect(html).toMatch(/<button[^>]*>property\.lease\.lease<\/button>/);
  expect(html.replace(/<[^>]+>/g,"")).toBe(text);
  const gaps = renderToStaticMarkup(createElement(CompanionPanel,{graph,initialSection:"gaps"}));
  expect(gaps).not.toContain("CORE-001");
  expect(gaps).not.toContain("LA-001");
});
