# AGENTS.md — Coding Agent Operating Contract

## 1. Mission
Implement and maintain **Denotia Ontology Explorer**, a 100% local-first open-source browser workbench for exploring Apache Ossie ontologies, logical semantic models (`OSSIE_SQL_2026`), mappings, and semantic companion packages.

The specifications (`spec/`), Architecture Decision Records (`adr/`), machine-readable schemas (`contracts/`), and acceptance scenarios (`acceptance/`) in this repository are **normative**. Never invent semantics, silently drop fields, or fabricate missing metadata.

---

## 2. Mandatory Reading Order Before Writing Code
1. `spec/00-product-spec.md` — Product goals, out-of-scope boundaries, and all `REQ-*` IDs.
2. `spec/01-domain-model.md` & `contracts/canonical-model.schema.json` — Lossless 3-layer + companion canonical graph.
3. `spec/05-validation-and-import.md` — Document auto-detection, multi-version Ossie (`0.3.0.dev0` & `0.2.0.dev0`), and validation rule IDs.
4. `spec/03-architecture.md` & `contracts/worker-protocol.schema.json` — Strict `src/core` vs. `src/workers` vs. `src/ui` separation.
5. `spec/02-ux-spec.md`, `spec/08-ui-design-system-and-graph-workbench.md`, `adr/ADR-006-graph-first-spatial-workbench.md` & `spec/04-search-and-ranking.md` — `100dvh` Graph-First Spatial Workbench, floating canvas HUDs, circular concept map (`packages/ui-workbench/src/styles/`), URL state, verbalizations, search scoring, and WCAG 2.2 AA rules.
6. `spec/06-testing-strategy.md`, `spec/07-local-converters.md`, `adr/ADR-005-modular-package-boundaries.md`, `acceptance/*.feature`, `TRACEABILITY.md`, and `backlog/mvp.yaml`.

---

## 3. Execution Workflow (Slices `S0` → `S4_LOCAL_CONVERTERS`)
1. Respect the modular npm workspace boundaries (`@denotia/core`, `@denotia/converters-local`, `@denotia/ui-workbench`, `@denotia/local-explorer`) defined in `adr/ADR-005-modular-package-boundaries.md` and keep the app strictly offline (`connect-src 'self'`, zero server dependencies).
2. **Test-First / Contract-First Rule:** For every `REQ-*` ID you touch:
   - Write or update unit/contract/component/E2E tests whose test title includes `[REQ-XXX-NNN]`.
   - Update `TRACEABILITY.md` with exact file paths to implementation and tests.
   - Do not mark a requirement or change done until `typecheck`, `lint`, `test:unit`, `test:e2e`, and `axe-core` accessibility checks pass.
3. Keep `packages/core/src/**` and `packages/converters-local/src/**` 100% pure TypeScript with **zero** imports from `react`, `react-dom`, `cytoscape`, `zustand`, or browser DOM globals so all parsing, validation, canonicalization, search, and projection logic runs identically in Node (Vitest/CLI) and Web Workers.
4. Regenerate `packages/core/src/schemas/compiled-validators.js` with `npm run schemas:sync` whenever editing `scripts/sync-schemas.mjs` or `packages/core/src/schemas/`; never edit `compiled-validators.js` manually.

---

## 4. Ten Domain & Technical Traps You MUST Avoid

1. **No `kind` field exists in Apache Ossie files:** Classify documents deterministically by root shape (`ontology`, `datasets`, `concept_mappings` + `ontology_ref`, `model.domains`, `terms`, `vocabularies`, `profile_id`, `derivations`, `rules`, `standards`, `reference_data_id`, `gap_id[]`, `source_field[]`) per `spec/05-validation-and-import.md`.
2. **Support BOTH `0.3.0.dev0` and `0.2.0.dev0`:** Upstream Apache Ossie pins `const: "0.3.0.dev0"`, while active enterprise ontologies use `"0.2.0.dev0"` and draft mappings that omit `semantic_model_ref`. Select the matching vendored schema profile, emit `SCH_LEGACY_VERSION` / `SCH_DRAFT_MAPPING_NO_SEMANTIC_MODEL` diagnostics, and never hard-fail valid `0.2.0.dev0` workspaces.
3. **Ossie Relationships are N-ary (`arity >= 1`), NOT binary-only edges:**
   - The concept containing `relationships[]` implicitly plays **Role `0`**.
   - `roles` omitted/empty = **unary** flag relationship (`Flight.canceled`).
   - 1 additional role = **binary**; 2+ additional roles = **ternary / $n$-ary** (`Flight.registers_longitude_series`, `Store.ships_to_in_days` with named role `destination`).
   - Always normalize relationships as `ontology_relationship` nodes with ordered `RoleBinding[]`; collapse binary relationships visually only inside view projectors.
4. **Different Default Multiplicities Across Layers:**
   - In an **Ontology** `Relationship`, omitted `multiplicity` means **unconstrained many-to-many set semantics** (`null`).
   - In a **Logical Semantic Model** `Dataset.Relationship`, omitted `cardinality` defaults to **`ManyToOne`**. Never conflate the two!
5. **Synthesize the 8 Built-in Ossie Concepts:** Every workspace implicitly includes `Any`, `Boolean`, `Date`, `DateTime`, `Decimal`, `Float`, `Integer`, and `String` (`origin: "builtin"`). Every `EntityType` implicitly extends `Any`; every `ValueType` must directly or transitively extend a built-in value type.
6. **Separate Native Ossie Constructs from Companion Artifacts (`ADR-004`):**
   - Native Ossie = `ontology.json`, `ossie-schema.json`, `mapping.json`.
   - Companion = `model.yaml`, `glossary.yaml`, `business-vocabularies.yaml`, `profile.yaml`, `derivations/*.yaml`, `rules/*.yaml`, `standards/*.yaml`, `reference-data/*.yaml`, `field-status.yaml`, `semantic-gaps.yaml`.
   - Country `Profile` annotations **supplement** base concepts (`local_definition`, `labels`, `local_terms`) and MUST NEVER overwrite base definitions.
7. **Strict Non-Hallucination & Non-Inference Boundaries:**
   - Missing description → render `"No definition declared"`.
   - Missing source/target system in Business Lineage → render `"Source system not declared"` (NEVER guess `"Snowflake"` or `"CRM"` from `DATABASE.SCHEMA.TABLE`).
   - `status: descriptive_non_executable` derivations and non-portable SQL dialects → badge clearly (`Descriptive / Non-Executable` or `Opaque Expression`); NEVER claim executable SQL equivalence.
8. **Use `yaml` v2 CST Parser + Offline Ajv Draft 2020-12:**
   - Parse YAML with `yaml` (`parseDocument` + `LineCounter`), check duplicate keys (`SYN_DUPLICATE_KEY`), and capture 1-based line/column + offset `SourceLocation` on every node, edge, and diagnostic.
   - Register all `$id` / `$ref` URIs in an offline pre-compiled Ajv `2020-12` bundle—**zero network requests** (`connect-src 'self'`).
9. **Off-Main-Thread Workers & Viewport Preservation:**
   - Run file/ZIP import, parsing, validation, canonicalization, search indexing, and `elkjs` layout inside Web Workers (`mainThreadLongTaskMaxMs <= 200`, `maxVisibleGraphNodes <= 500`).
   - Cache `{ zoom, pan, expandedIds }` per `history.state.key` so Browser `Back` / `Forward` restores exact graph state (`REQ-CON-005`, `REQ-CON-006`).
10. **Graph-First Spatial Workbench (`ADR-006`), Graph + Table Parity (`ADR-003`), `Definition | Canonical IR` Toggle & Safe Untrusted Rendering:**
    - Make the interactive dot-grid graph the full-bleed `100dvh` centerpiece (`spec/08-ui-design-system-and-graph-workbench.md`) with 4 floating HUDs, domain/layer-coded circles (`cytoscape-theme.ts`), 1-hop hover spotlight, floating Node Action Halo, Shortest Path Finder, draggable `ResizeDivider`, and a 6-tab Inspector—never bury the canvas under stacked form banners or multi-row button bars.
    - Every graph view MUST share a single `ProjectionResult` with an accessible HTML table/narrative list, and the Inspector MUST offer a `Definition | Canonical IR` toggle (`REQ-VIEW-008`).
    - Expose `packages/core` via a headless `npm run workspace:check -- <path> [--json]` CLI (`diagnostics` serialized first in `--json` output, caret `^^^` underlines in terminal mode) and keep docs/guide outputs verified by automated tests (`REQ-VIEW-009`).
    - Never use `dangerouslySetInnerHTML` on imported YAML text; sanitize external `iri`/`url` links to `http:`/`https:` only.

---

## 5. Target Stack & Tooling Standards
- **Runtime & UI:** TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`), React 19, Vite, React Router, CSS tokens with WCAG 2.2 AA contrast.
- **Parsing & Validation:** `yaml` (v2 CST), `ajv` (`ajv/dist/2020` + `ajv-formats` pre-compiled standalone), `fflate` (safe client-side `.zip` extraction).
- **Graph & Search:** `cytoscape`, `elkjs` (inside `layout.worker.ts`), deterministic scorer in `workspace.worker.ts` adhering to `spec/04-search-and-ranking.md`.
- **Testing & Quality:** Vitest, `@testing-library/react`, Playwright, `@axe-core/playwright`, ESLint (`no-restricted-imports` / `no-restricted-globals` enforcing `packages/core` purity).

---

## 6. Definition of Done
A task or pull request is complete **only** when:
1. All targeted `REQ-*` behaviors are implemented with zero silent data loss and 100% provenance links.
2. Automated unit, contract, golden-corpus, component, Playwright E2E, and `axe-core` accessibility tests pass (`npm run check && npm run test:e2e`).
3. Performance budgets in `contracts/performance-budgets.json` are respected.
4. `TRACEABILITY.md` is updated with requirement-to-test mappings and `MANIFEST.json` is refreshed via `npm run manifest:update` when tracked docs change.
