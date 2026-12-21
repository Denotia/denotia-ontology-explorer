# 06 — Testing Strategy & Quality Gates

## 1. Test Pyramid & Traceability Contract
Every requirement ID (`REQ-*`) in `spec/00-product-spec.md` MUST map to at least one automated test recorded in `TRACEABILITY.md`. Test titles or `describe` blocks MUST include the requirement ID tag in brackets (e.g., `it('[REQ-IMP-004] reports line, column, and ruleId on duplicate YAML keys', ...)`), verified automatically in CI by a traceability lint script.

| Layer | Runner / Tooling | Target Scope | Execution Budget |
|---|---|---|---|
| **1. Schema & Contract Tests** | Vitest + Ajv (`2020-12`) | Validate `CanonicalGraph`, `SearchResult`, and `WorkerProtocol` payloads against `contracts/*.schema.json`; verify zero silent property loss across all fixtures | $< 5\text{ s}$ |
| **2. Core Domain Unit Tests** | Vitest (Node env, zero DOM) | YAML CST source maps, document kind detector, `0.3.0.dev0` & `0.2.0.dev0` validators, canonicalizer, verbalization tokenizer, search ranker, and all view projectors (`Graph` + `Table` parity) | $< 10\text{ s}$ |
| **3. Golden Corpus Characterization Tests** | Vitest | Ingest real Apache Ossie examples (`flights.*`, `sap_business_partner.*`, `foaf_owl_import.yaml`, `tpcds_semantic_model.yaml`, `flights.yaml`) and enterprise companion fixtures (`model.yaml`, `lease`, `pl` profile, `glossary`, `lease-derivations`, `asset-catalog.mapping`) | $< 15\text{ s}$ |
| **4. Component & Accessibility Tests** | Vitest + React Testing Library + `vitest-axe` | Concept Inspector tabs, Verbalization chips, Search Command Palette keyboard UX, Business Lineage mode switcher, Source Provenance drawer, Compare diff table | $< 20\text{ s}$ |
| **5. End-to-End Acceptance Tests** | Playwright + `@axe-core/playwright` | Executable Gherkin scenarios from `acceptance/*.feature`: file/folder import, A→B→C + Browser Back viewport restoration, synonym/Polish search, derivation trace, business lineage non-inference, deep links, SVG/CSV export, CSP & zero-network-egress enforcement | $< 90\text{ s}$ |
| **6. Synthetic Scale & Performance Gate** | Vitest bench + Playwright CDP Performance | Generate deterministic `10,000`-node / `50,000`-edge workspace fixture and assert every threshold in `contracts/performance-budgets.json` | $< 60\text{ s}$ |

---

## 2. Mandatory Invariant & Property Tests

1. **Lossless Round-Trip Accounting Test (`REQ-IMP-002`, `REQ-IMP-005`, `ADR-002`):**
   - For every fixture document, walk every AST leaf scalar/key in the parsed YAML CST and assert that it is accounted for in either a typed `CanonicalGraph` property, `annotations`, `nonportableExtensions`, or `extensions`, with a valid 1-based `SourceLocation` (`startLine <= endLine`, substring at `[startOffset, endOffset]` non-empty).
2. **Offline Isolation Gate (`ADR-001`):**
   - In both Vitest (`vi.stubGlobal('fetch', ...)` rejecting external URLs) and Playwright (`page.route('**/*', ...)` failing on any non-localhost HTTP/HTTPS request), prove that schema validation, font/icon rendering, graph layout, search, and export make **zero external network requests**.
3. **Graph + Table Parity Invariant (`ADR-003`, `REQ-VIEW-005`):**
   - For every projector (`domainMap`, `conceptNeighborhood`, `threeLayerMapping`, `derivationLineage`, `businessLineage`), assert that the set of domain items represented in `projection.tableRows` matches `projection.nodes` / `projection.edges` 1-to-1 under identical filters.
4. **Non-Hallucination / Non-Inference Assertions (`REQ-DEF-004`, `REQ-DER-005`, `REQ-BLIN-006`):**
   - Explicit negative tests verifying that:
     - Concepts without `description` render `No definition declared` (never humanized identifier sentences),
     - Datasets like `AIRPORT` (`source: DATABASE.SCHEMA.AIRPORTS`) without declared application metadata render `Source system not declared` in Business Lineage (never `"DATABASE"` or `"Snowflake"`),
     - Non-portable dialects (`dialect: "SNOWFLAKE"` without `sql`) and `descriptive_non_executable` derivations never claim executable SQL equivalence,
     - Reference data lists with `resolution: unresolved` display explicit non-inference warnings.
5. **Determinism Test (`REQ-SRH-007`):**
   - Shuffling the input file order of a multi-file workspace (e.g., `flights.mapping.yaml` before `flights.ontology.yaml`, or shuffled `model.yaml` domain files) MUST produce byte-identical serialized `CanonicalGraph` (modulo document input order index if sorted by relativePath), identical search rankings, and identical ELK layout coordinates.
6. **Executable Documentation & Transcript Honesty Test (inspired by `open-ontology`'s `test/agent-guide.test.ts` & `apps/site/check.mjs`):**
   - Every YAML/JSON snippet in `AGENTS.md` or user/agent guides tagged as an executable example MUST parse and validate cleanly via `checkWorkspace()`, every quoted `npm run workspace:check --` CLI transcript MUST match actual CLI stdout, and every Markdown relative/repo file link across `README.md`, `AGENTS.md`, `spec/*.md`, and `adr/*.md` MUST resolve to an existing file and heading anchor.

---

## 3. CI Release Quality Gates
A pull request or vertical slice (`S0`..`S5`) cannot be marked complete until all applicable gates pass. `npm run check` runs typecheck, lint, unit tests, catalog verification, harness verification, and the local-explorer build; run the browser E2E and isolated performance gates separately:
- `npm run typecheck` (`tsc --noEmit` with `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`)
- `npm run lint` (ESLint including architectural boundary rule forbidding `src/core/**` from importing `src/ui/**`, `react`, or `cytoscape`)
- `npm run test:unit` (including contract and executable-documentation tests)
- `npm run catalog:check`, `npm run verify:harness`, and `npm run build`
- `npm run workspace:check -- fixtures/` (headless CLI verification across all golden fixtures)
- `npm run test:e2e` (all `acceptance/*.feature` scenarios + zero `axe-core` WCAG 2.2 AA critical/serious violations + zero `console.error` / uncaught page errors)
- `npm run test:perf` (validating `contracts/performance-budgets.json` outside the parallel unit-test run)
- `npm run verify:traceability` (verifying every `REQ-*` in `spec/00-product-spec.md` is mapped in `TRACEABILITY.md` and referenced by at least one test)
