import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCanonicalGraph,
  detectDocumentKind,
  OSSIE_BUILTIN_NAMES,
  projectBusinessLineageSteps,
  projectConceptNeighborhood,
  projectConceptOverview,
  projectDerivationLineage,
  projectDomainMap,
  projectThreeLayerMapping,
  searchCanonicalGraph
} from "@denotia/core";
import {
  checkWorkspacePath,
  loadWorkspaceInputsFromPath
} from "@denotia/core/cli";
import {
  exportAgentContextBundle,
  exportToMermaid,
  upgradeYamlDocumentTo03
} from "@denotia/converters-local";
import { validateAgainstSchema } from "../packages/core/src/schema-test-utils.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

const readJsonContract = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(root, "contracts", name), "utf8")) as Record<string, unknown>;

describe("Slice S0 — Core Contracts, Multi-Version Ossie, Mistake Oracles & Parity", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("[REQ-IMP-006] deterministically auto-detects all Ossie and companion document kinds without a kind field", () => {
    expect(detectDocumentKind({ version: "0.3.0.dev0", name: "x", ontology: [] }).kind).toBe(
      "ossie_ontology"
    );
    expect(detectDocumentKind({ version: "0.3.0.dev0", name: "m", datasets: [] }).kind).toBe(
      "ossie_semantic_model"
    );
    expect(
      detectDocumentKind({
        version: "0.3.0.dev0",
        name: "map",
        ontology_ref: { name: "x" },
        concept_mappings: []
      }).kind
    ).toBe("ossie_mapping");
    expect(detectDocumentKind({ model: { name: "ent", version: "0.6.0", domains: [] } }).kind).toBe(
      "companion_model_registry"
    );
    expect(detectDocumentKind({ terms: [] }).kind).toBe("companion_glossary");
    expect(detectDocumentKind({ vocabularies: [] }).kind).toBe("companion_vocabularies");
    expect(detectDocumentKind({ profile_id: "pl", annotations: [] }).kind).toBe(
      "companion_profile"
    );
    expect(detectDocumentKind({ registry_id: "d", derivations: [] }).kind).toBe(
      "companion_derivations"
    );
    expect(detectDocumentKind({ registry_id: "r", rules: [] }).kind).toBe(
      "companion_business_rules"
    );
    expect(detectDocumentKind({ registry_id: "s", standards: [] }).kind).toBe(
      "companion_external_standards"
    );
    expect(detectDocumentKind({ reference_data_id: "ref", lists: [] }).kind).toBe(
      "companion_reference_data"
    );
    expect(detectDocumentKind([{ gap_id: "CORE-001" }]).kind).toBe("companion_semantic_gaps");
    expect(detectDocumentKind([{ source_field: "f", status: "MAPPED" }]).kind).toBe(
      "companion_field_status"
    );
    expect(detectDocumentKind([{ source_vocabulary: "v", status: "SHARED" }]).kind).toBe(
      "companion_vocabulary_status"
    );
    expect(detectDocumentKind([], "gaps/semantic-gaps.yaml").kind).toBe(
      "companion_semantic_gaps"
    );
    expect(detectDocumentKind({ viewpoints: [] }).kind).toBe("companion_viewpoints");
  });

  it("[REQ-VIEW-009] skips node_modules when loading a workspace directory", () => {
    const directory = mkdtempSync(resolve(tmpdir(), "ose-workspace-check-"));
    try {
      mkdirSync(resolve(directory, "node_modules", "nested"), { recursive: true });
      mkdirSync(resolve(directory, "src"), { recursive: true });
      writeFileSync(resolve(directory, "node_modules", "nested", "ignored.json"), "{}");
      writeFileSync(resolve(directory, "src", "kept.yaml"), "name: kept\n");
      expect(loadWorkspaceInputsFromPath(directory).map((file) => file.relativePath)).toEqual([
        "src/kept.yaml"
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("[REQ-IMP-007] validates both Apache Ossie 0.3.0.dev0 trios and 0.2.0.dev0 enterprise workspaces completely offline", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("ADR-001 violation: fetch() must never be called during validation");
    });

    const flightsCheck = checkWorkspacePath(resolve(root, "fixtures/ossie-flights"));
    expect(flightsCheck.ok).toBe(true);
    expect(flightsCheck.canonicalGraph.ossieVersionsDetected).toEqual(["0.3.0.dev0"]);

    const enterpriseCheck = checkWorkspacePath(
      resolve(root, "fixtures/property-lease")
    );
    expect(enterpriseCheck.ok).toBe(true);
    expect(enterpriseCheck.canonicalGraph.ossieVersionsDetected).toEqual(["0.2.0.dev0"]);
    expect(
      enterpriseCheck.diagnostics.some((d) => d.ruleId === "SCH_LEGACY_VERSION")
    ).toBe(true);
    expect(
      enterpriseCheck.diagnostics.some(
        (d) => d.ruleId === "SCH_DRAFT_MAPPING_NO_SEMANTIC_MODEL"
      )
    ).toBe(true);

    // Validate CanonicalGraph output against contracts/canonical-model.schema.json
    const canonicalSchema = readJsonContract("canonical-model.schema.json");
    expect(validateAgainstSchema(canonicalSchema, flightsCheck.canonicalGraph)).toEqual(
      []
    );
    expect(
      validateAgainstSchema(canonicalSchema, enterpriseCheck.canonicalGraph)
    ).toEqual([]);
  });

  it("[REQ-IMP-008] synthesizes all 8 Apache Ossie built-in concepts and models n-ary relationships + non-inference rules", () => {
    const flights = checkWorkspacePath(resolve(root, "fixtures/ossie-flights")).canonicalGraph;
    const builtinNodes = flights.nodes.filter((n) => n.conceptType === "BuiltIn");
    expect(builtinNodes.map((n) => n.localName).sort()).toEqual([...OSSIE_BUILTIN_NAMES].sort());

    // Ternary relationship Flight.registers_longitude_series has arity 3
    const ternary = flights.nodes.find(
      (n) =>
        n.kind === "ontology_relationship" &&
        n.qualifiedName === "Flight.registers_longitude_series"
    );
    expect(ternary).toBeDefined();
    expect(ternary?.roles?.length).toBe(3);

    // Unary flag Flight.canceled has arity 1 and null multiplicity (unconstrained set semantics)
    const unary = flights.nodes.find(
      (n) => n.kind === "ontology_relationship" && n.qualifiedName === "Flight.canceled"
    );
    expect(unary?.roles?.length).toBe(1);
    expect(unary?.multiplicity).toBeNull();

    // Non-inference rule (REQ-BLIN-006): Airport maps to DATABASE.SCHEMA.AIRPORTS without fabricating an app name
    const airportNode = flights.nodes.find((n) => n.localName === "Airport");
    expect(airportNode).toBeDefined();
    const lineageSteps = projectBusinessLineageSteps(flights, airportNode!.id);
    expect(lineageSteps[0]?.label).toBe("Source system not declared");

    // Synchronized Graph + Table projection contract validation (ADR-003)
    const projSchema = readJsonContract("projection-result.schema.json");
    const projection = projectConceptNeighborhood(flights, {
      anchorNodeId: airportNode!.id,
      hops: 2
    });
    expect(validateAgainstSchema(projSchema, projection)).toEqual([]);
    expect(projection.tableRows.filter((r) => r.itemType === "node").length).toBe(
      projection.nodes.length
    );
  });

  it("[REQ-IMP-004] [REQ-SRH-001] [REQ-VIEW-009] verifies mistake oracles, search, converter, and agent-bundle contracts", () => {
    const mistakesCatalog = JSON.parse(
      readFileSync(resolve(root, "fixtures/mistakes.json"), "utf8")
    ) as {
      mistakes: {
        id: string;
        file: string;
        expectedRuleId: string;
        expectedSeverity: string;
        expectedLine: number;
      }[];
    };

    for (const m of mistakesCatalog.mistakes) {
      const res = checkWorkspacePath(resolve(root, m.file));
      const matched = res.diagnostics.find((d) => d.ruleId === m.expectedRuleId);
      expect(
        matched,
        `Mistake "${m.id}" (${m.file}) did not emit ${m.expectedRuleId}. Got: ${JSON.stringify(res.diagnostics)}`
      ).toBeDefined();
      expect(matched?.severity).toBe(m.expectedSeverity);
      expect(matched?.location.startLine).toBe(m.expectedLine);
    }

    // Determinism under shuffled file input order
    const entFiles = loadWorkspaceInputsFromPath(
      resolve(root, "fixtures/property-lease")
    );
    const reversedGraph = buildCanonicalGraph([...entFiles].reverse(), {
      workspaceId: "workspace:property-lease"
    });
    const forwardGraph = buildCanonicalGraph(entFiles, {
      workspaceId: "workspace:property-lease"
    });
    expect(reversedGraph.nodes.map((n) => n.id)).toEqual(forwardGraph.nodes.map((n) => n.id));

    // Search synonym & Polish ASCII-folded profile term contract check
    const searchSchema = readJsonContract("search-result.schema.json");
    const synonymHits = searchCanonicalGraph(forwardGraph, "Resource");
    expect(synonymHits[0]?.label).toBe("Asset Unit");
    expect(synonymHits[0]?.matches[0]?.explanation).toContain("Matched synonym: Resource");
    expect(
      validateAgainstSchema(searchSchema, synonymHits[0])
    ).toEqual([]);

    const polishHits = searchCanonicalGraph(forwardGraph, "wynajmujacy");
    expect(polishHits.length).toBeGreaterThan(0);
    expect(polishHits[0]?.matches[0]?.explanation).toContain(
      "Matched profile term [pl]: Wynajmujący"
    );

    // Converter Fidelity Report & llms.txt bundle check
    const convSchema = readJsonContract("conversion-report.schema.json");
    const mermaidReport = exportToMermaid(forwardGraph);
    expect(validateAgainstSchema(convSchema, mermaidReport)).toEqual(
      []
    );
    const upgraded = upgradeYamlDocumentTo03(
      "lease.ontology.yaml",
      entFiles.find((f) => f.name === "lease.ontology.yaml")!.text
    );
    expect(validateAgainstSchema(convSchema, upgraded)).toEqual([]);
    expect(upgraded.outputArtifacts[0]?.content).toContain("version: 0.3.0.dev0");

    const bundle = exportAgentContextBundle(forwardGraph);
    expect(bundle.llmsTxt).toContain("Concepts:");
    expect(bundle.llmsFullTxt).toContain("Asset Unit");
  });

  it("[REQ-IMP-007] [REQ-MAP-001] [REQ-DER-001] [REQ-VIEW-001] validates Retail, Finance, and Banking bundled workspaces across schemas, projections, and search", () => {
    const canonicalSchema = readJsonContract("canonical-model.schema.json");
    const projSchema = readJsonContract("projection-result.schema.json");
    const searchSchema = readJsonContract("search-result.schema.json");

    const workspaces = [
      {
        dir: "fixtures/retail-ecommerce",
        expectedDomains: ["domain:catalog", "domain:commerce_finance", "domain:inventory", "domain:web_tracking"],
        searchQuery: "WebSession"
      },
      {
        dir: "fixtures/finance-controlling",
        expectedDomains: ["domain:controlling", "domain:ledger", "domain:reporting"],
        searchQuery: "JournalEntry"
      },
      {
        dir: "fixtures/banking",
        expectedDomains: ["domain:lending_risk", "domain:party_accounts", "domain:payments"],
        searchQuery: "CreditFacility"
      }
    ] as const;

    for (const ws of workspaces) {
      const check = checkWorkspacePath(resolve(root, ws.dir));
      expect(check.ok).toBe(true);
      expect(check.diagnostics).toEqual([]);
      expect(check.canonicalGraph.ossieVersionsDetected).toEqual(["0.3.0.dev0"]);
      expect(validateAgainstSchema(canonicalSchema, check.canonicalGraph)).toEqual([]);

      const overview = projectConceptOverview(check.canonicalGraph);
      const domains = projectDomainMap(check.canonicalGraph);
      const threeLayer = projectThreeLayerMapping(check.canonicalGraph);
      const derivations = projectDerivationLineage(check.canonicalGraph);

      for (const proj of [overview, domains, threeLayer, derivations]) {
        expect(validateAgainstSchema(projSchema, proj)).toEqual([]);
        expect(proj.nodes.length).toBeGreaterThan(0);
        expect(proj.edges.length).toBeGreaterThan(0);
        expect(proj.tableRows.length).toBe(proj.nodes.length + proj.edges.length);
      }

      expect(domains.nodes.map((n) => n.id)).toEqual([...ws.expectedDomains]);
      expect(threeLayer.truncated).toBe(false);

      const hits = searchCanonicalGraph(check.canonicalGraph, ws.searchQuery);
      expect(hits.length).toBeGreaterThan(0);
      expect(validateAgainstSchema(searchSchema, hits[0])).toEqual([]);
    }
  });
});
