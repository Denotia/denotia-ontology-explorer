import { readdirSync, readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { LineCounter, parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import {
  buildCanonicalGraph, compareConcepts, createDiffEvidenceLookup, diffWorkspaces,
  projectSwimlanes, selectSwimlaneThread,
  type CanonicalGraph, type WorkspaceFileInput
} from "@denotia/core";
import projectionSchema from "../../../../contracts/projection-result.schema.json";
import diffSchema from "../../../../contracts/semantic-diff.schema.json";

const ajv = new Ajv2020();
const validProjection = ajv.compile(projectionSchema);
const validDiff = ajv.compile(diffSchema);
const lease = "concept:property.lease.lease";
const rent = "concept:property.lease.rent";

function fixture(name: string): WorkspaceFileInput[] {
  const root = new URL(`../../../../fixtures/${name}/`, import.meta.url);
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map(path => path.replaceAll("\\", "/"))
    .filter(path => path.endsWith(".yaml"))
    .map(relativePath => ({
      relativePath, name: relativePath.split("/").at(-1)!,
      text: readFileSync(new URL(relativePath, root), "utf8")
    }));
}

function build(files: WorkspaceFileInput[], workspaceId = "base", includeExactText = true) {
  return buildCanonicalGraph(files, { workspaceId, includeExactText });
}
const flightsFiles = fixture("ossie-flights");
const enterpriseFiles = fixture("property-lease");

describe("canonical comparison and five-strata projection", () => {
  it("[REQ-VIEW-010] shares one validated node/edge projection with all five lanes and the table", () => {
    const graph = build([...enterpriseFiles, ...flightsFiles]);
    const result = projectSwimlanes(graph);
    const { lanes, projection } = result;
    expect(validProjection(projection), JSON.stringify(validProjection.errors)).toBe(true);
    expect(lanes.map(lane => lane.title)).toEqual([
      "Source Contract", "Ontology", "Governance & Rules", "Logical Ossie SQL", "Physical & Downstream Consumers"
    ]);
    expect(lanes.flatMap(lane => lane.memberIds).sort()).toEqual(projection.nodes.map(n => n.id).sort());
    expect(lanes.find(lane => lane.id === "source")?.memberIds).toContain(
      graph.nodes.find(n => n.kind === "source_field_status")?.id
    );
    expect(lanes.find(lane => lane.id === "physical")?.memberIds).toContain("phys:DATABASE.SCHEMA.RUNWAYS");
    const declared = new Set(graph.edges.filter(e => e.origin === "declared").map(e => e.id));
    expect(projection.edges.length).toBeGreaterThan(0);
    expect(projection.edges.every(e => declared.has(e.id))).toBe(true);
    expect(projection.tableRows.map(r => [r.itemType, r.id])).toEqual([
      ...projection.nodes.map(n => ["node", n.id]), ...projection.edges.map(e => ["edge", e.id])
    ]);
    const thread = selectSwimlaneThread(result, lease);
    const incident = projection.edges.filter(e => e.source === lease || e.target === lease);
    expect(thread.edgeIds.sort()).toEqual(incident.map(e => e.id).sort());
    expect(new Set(thread.nodeIds)).toEqual(new Set([lease, ...incident.flatMap(e => [e.source, e.target])]));
    expect(selectSwimlaneThread(result, "unknown")).toEqual({nodeIds: [], edgeIds: []});
  });

  it("[REQ-VIEW-010] caps both views together without losing the requested anchor or inventing empty-lane members", () => {
    const graph = build([]);
    graph.nodes = Array.from({ length: 510 }, (_, i) => ({
      ...graph.nodes[0]!, id: `test:${i}`, label: `${i}`, kind: "concept"
    }));
    const result = projectSwimlanes(graph, { anchorNodeId: "test:99" });
    expect(result.projection).toMatchObject({ anchorNodeId: "test:99", truncated: true, totalMatchingNodes: 510 });
    expect(result.projection.nodes).toHaveLength(500);
    expect(result.lanes.flatMap(l => l.memberIds)).toContain("test:99");
    expect(result.lanes.find(l => l.id === "source")?.memberIds).toEqual([]);
    expect(result.projection.tableRows).toHaveLength(500);
  });

  it("[REQ-CON-008] aligns seven aspects in pin order with real, separate glossary, profile, role and rule evidence", () => {
    const graph = build(enterpriseFiles);
    const table = compareConcepts(graph, ["unknown", rent, rent, "profile:pl", lease]);
    expect(table.concepts.map(c => c.id)).toEqual([rent, lease]);
    expect(table.rows.map(row => row.aspect)).toEqual([
      "definitions", "supertypes", "identifiers", "relationships", "constraints", "profiles", "mappings"
    ]);
    const texts = (aspect: string, index: number) => table.rows.find(row => row.aspect === aspect)!
      .cells[index]!.entries.map(entry => entry.text).join("\n");
    expect(texts("definitions", 1)).toContain("Contractual agreement under which");
    expect(texts("definitions", 1)).toContain("Contractual agreement granting");
    expect(texts("definitions", 1)).not.toContain("umowa najmu");
    expect(texts("profiles", 1)).toContain("umowa najmu");
    expect(texts("profiles", 1)).not.toContain("Czynsz");
    expect(texts("relationships", 1)).toContain("lessor_legal_entity");
    expect(texts("identifiers", 1)).toContain("lease_id");
    expect(texts("constraints", 0)).toContain("Never infer rent currency");
    expect(texts("supertypes", 1)).toMatch(/Any.*implicit|implicit.*Any/i);
    const ids = new Set([...graph.nodes, ...graph.edges].map(item => item.id));
    for (const row of table.rows) {
      expect(row.cells.map(cell => cell.conceptId)).toEqual([rent, lease]);
      for (const cell of row.cells) for (const entry of cell.entries) {
        expect(entry.evidence.length).toBeGreaterThan(0);
        expect(entry.evidence.every(e => ids.has(e.id) && e.provenance.origin)).toBe(true);
      }
    }
    expect(compareConcepts(graph, graph.nodes.filter(n => n.kind === "concept").map(n => n.id)).concepts).toHaveLength(4);
  });

  it("[REQ-CON-008] follows canonical mapping, field, dataset and physical evidence without guessing an application", () => {
    const graph = build(flightsFiles);
    const table = compareConcepts(graph, ["concept:Flights::Runway", "concept:Flights::CityName", "concept:Flights::RunwayLength"]);
    const mappings = table.rows.find(row => row.aspect === "mappings")!.cells;
    expect(mappings[0]!.entries.map(x => x.text).join("\n")).toContain("DATABASE.SCHEMA.RUNWAYS");
    expect(mappings[1]!.entries).toEqual([]);
    const proofs = mappings[0]!.entries.flatMap(x => x.evidence).map(e => e.id);
    expect(proofs).toContainEqual(expect.stringContaining("BACKED_BY_PHYSICAL"));
    expect(table.rows[0]!.cells[1]!.entries[0]!.text).toBe("No definition declared");
    expect(table.rows[1]!.cells[2]!.entries.map(x => x.text).join("\n")).toContain("Decimal");
  });
});

describe("semantic workspace diff report", () => {
  it("[REQ-VIEW-010] reports only actual changes from reimport, in stable schema-valid order, with per-side evidence", () => {
    const base = build(flightsFiles);
    const head = build(flightsFiles.map(f => ({ ...f, text: f.text
      .replace("Unit of measure for distance in feet", "Revised unit definition")
      .replace("identify_by: [ code ]", "identify_by: [ description ]")
      .replace("multiplicity: OneToOne", "multiplicity: ManyToOne")
      .replace(/ {2}- name: shape\r?\n/, "  - name: added_field\n    expression: {sql: added_field}\n  - name: shape\n")
    })), "head");
    const result = diffWorkspaces(base, head);
    expect(validDiff(result), JSON.stringify(validDiff.errors)).toBe(true);
    expect(result).toMatchObject({ baseWorkspaceId: "base", headWorkspaceId: "head", hasBreakingChanges: true, impactedContracts: [] });
    expect(result.changes.map(c => [c.operation, c.impactClass])).toEqual(expect.arrayContaining([
      ["identify_by_changed","breaking"], ["definition_updated","editorial"],
      ["multiplicity_widened","additive"], ["added","additive"]
    ]));
    expect(diffWorkspaces(head, base).changes.map(c => [c.operation,c.impactClass])).toContainEqual(["multiplicity_narrowed","breaking"]);
    expect(new Set(result.changes.map(c => c.changeId)).size).toBe(result.changes.length);
    const lookups = [base, head].map(createDiffEvidenceLookup);
    for (const c of result.changes) {
      for (const side of c.operation === "added" ? [1] : c.operation === "removed" ? [0] : [0,1]) {
        expect(lookups[side]!.get(c.targetId)?.[0]?.provenance.origin).toBe("source");
      }
    }
    const reversed = (g: CanonicalGraph) => ({...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse()});
    expect(diffWorkspaces(reversed(base), reversed(head))).toEqual(result);
  });

  it("[REQ-VIEW-010] ignores paths, positions, generated mapping/glossary ids, sequence indices and import-only metadata", () => {
    const files = [...enterpriseFiles, ...flightsFiles];
    const base = build(files);
    const head = build(files.map(f => {
      const doc = parseDocument(f.text, {keepSourceTokens:true, lineCounter: new LineCounter()});
      const root = doc.toJS();
      if (root.concept_mappings) root.concept_mappings.reverse();
      if (root.terms) root.terms.reverse();
      if (root.ontology) root.ontology.reverse();
      if (Array.isArray(root.annotations)) root.annotations.reverse();
      return {...f, text: `\n\n${JSON.stringify(root, null, 2)}`};
    }).concat({relativePath:"00-README.yaml", name:"00-README.yaml", text:"note: not a semantic document"}), "head");
    expect(diffWorkspaces(base, head).changes).toEqual([]);
    expect(diffWorkspaces(base, build(files, "no source", false)).changes).toEqual([]);
  });

  it("[REQ-VIEW-010] distinguishes documentation from semantic metadata, profile edits and opaque mapping changes", () => {
    const base = build([...enterpriseFiles, ...flightsFiles]);
    const head = build([...enterpriseFiles, ...flightsFiles].map(f => ({...f, text: f.text
      .replace("In this example, umowa najmu", "In this profile, umowa najmu")
      .replace("expression: RUNWAY.designator", "expression: UPPER(RUNWAY.designator)")
      .replace("Unit of measure for distance in feet\"", "Unit of measure for distance in feet\"\n  ai_context: {synonyms: [Feet]}")
    })));
    const result = diffWorkspaces(base, head);
    expect(result.changes.map(c => [c.kind,c.impactClass,c.operation])).toEqual(expect.arrayContaining([
      ["concept","editorial","definition_updated"], ["profile","editorial","definition_updated"],
      ["concept_mapping","breaking","mapping_changed"]
    ]));
    expect(result.changes.filter(c => c.impactClass === "breaking").every(c => c.operation === "mapping_changed")).toBe(true);
  });

  it("[REQ-VIEW-010] treats a contract correspondence edit as a mapping change without assessing downstream impact", () => {
    const graph = build(enterpriseFiles);
    const head = build(enterpriseFiles.map(f => f.name !== "field-status.yaml" ? f : {
      ...f,text:f.text.replace("lessee_legal_entity.legal_name","lessor_legal_entity.legal_name")
    }));
    const result = diffWorkspaces(graph,head);
    expect(result.impactedContracts).toEqual([]);
    expect(result.changes).toEqual([expect.objectContaining({
      kind:"source_field_status",impactClass:"breaking",operation:"mapping_changed"
    })]);
  });

  it("[REQ-VIEW-010] does not treat an alternative glossary term or query-neutral metadata as a breaking change", () => {
    const base = build([...enterpriseFiles,...flightsFiles]);
    const head = build([...enterpriseFiles,...flightsFiles].map(f => {
      if (f.name === "glossary.yaml") return {...f,text: `${f.text}\n  - term: Lease Contract\n    concept: property.lease.lease\n    definition: Curated term.\n    status: curated\n`};
      if (f.name === "flights.semantic_model.yaml") return {...f,text:f.text
        .replace("  - name: length", "  - name: length\n    display_name: Runway length\n    extended_metadata: {hidden: true}")};
      return f;
    }));
    const result = diffWorkspaces(base,head);
    expect(result.changes.map(c => c.kind)).toContain("field");
    expect(result.changes.map(c => c.kind)).toContain("glossary_term");
    expect(result.changes.every(c => c.impactClass === "editorial")).toBe(true);
  });

  it("[REQ-VIEW-010] respects logical default cardinality and distinguishes a direction flip from narrowing", () => {
    const source = flightsFiles.find(f => f.name === "flights.semantic_model.yaml")!;
    const model = parseDocument(source.text,{lineCounter:new LineCounter(),keepSourceTokens:true}).toJS();
    const relationship = {name:"test_join", from:"RUNWAY", to:"AIRCRAFT", from_columns:["airport_code"], to_columns:["tail_nr"]};
    const variant = (cardinality?: string) => build([{...source,text:JSON.stringify({...model,
      relationships:[{...relationship,...(cardinality ? {cardinality} : {})}]})}]);
    const base = variant();
    expect(diffWorkspaces(base, variant("ManyToOne")).changes).toEqual([]);
    expect(diffWorkspaces(base, variant("OneToOne")).changes).toEqual([
      expect.objectContaining({kind:"dataset_relationship",operation:"multiplicity_narrowed",impactClass:"breaking"})
    ]);
    expect(diffWorkspaces(base, variant("OneToMany")).changes).toEqual([
      expect.objectContaining({kind:"dataset_relationship",operation:"type_changed",impactClass:"breaking"})
    ]);
  });
});
