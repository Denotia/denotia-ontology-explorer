# 03 — Target Architecture

## 1. Architectural Overview
Denotia Ontology Explorer is a **100% local-first, static-hostable Single Page Application (`ADR-001`)** built in strict TypeScript. Heavy CPU work—archive unpacking, YAML CST parsing, offline JSON Schema validation, cross-file canonicalization, search indexing, and ELK graph layout—executes off the browser main thread inside dedicated **Web Workers** so the UI remains responsive within the budgets in `contracts/performance-budgets.json`.

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                           Browser Main Thread (UI)                           │
│  ┌──────────────────┐  ┌─────────────────────────┐  ┌─────────────────────┐  │
│  │ React Router URL │◄─┤ Zustand Workspace Store │─►│ Synchronized Views  │  │
│  │ State & History  │  │ (Immutable Projections) │  │ • Cytoscape Canvas  │  │
│  └──────────────────┘  └───────────▲─────────────┘  │ • Accessible Table  │  │
│                                    │                │ • Concept Inspector │  │
│                                    │ Typed RPC      │ • Source CST Drawer │  │
│                                    ▼                └─────────────────────┘  │
├──────────────────────────────────────────────────────────────────────────────┤
│                        Dedicated Web Worker Pipeline                         │
│  ┌────────────────┐  ┌──────────────────┐  ┌───────────────┐  ┌───────────┐  │
│  │ 1. File/Folder │─►│ 2. YAML/JSON CST │─►│ 3. Offline    │─►│ 4. Loss-  │  │
│  │ & ZIP Unpacker │  │ + SourceMap Gen  │  │ Ajv + Semantic│  │ less Graph│  │
│  └────────────────┘  └──────────────────┘  │ Validators    │  │ Builder   │  │
│                                            └───────────────┘  └─────┬─────┘  │
│  ┌────────────────┐  ┌──────────────────┐  ┌───────────────┐        │        │
│  │ 7. ELK Layout  │◄─┤ 6. Pure View     │◄─┤ 5. Local      │◄───────┘        │
│  │ Engine Worker  │  │ Projectors       │  │ Search Index  │                 │
│  └────────────────┘  └──────────────────┘  └───────────────┘                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Proposed Repository & Module Structure
Coding agents MUST enforce strict dependency boundaries (`core` modules MUST NOT import `react`, `cytoscape`, or DOM APIs):

```text
src/
  contracts/              # Runtime Zod schemas + generated/validated JSON Schema types
  schemas/                # Vendored offline JSON Schemas:
    ossie/0.3.0.dev0/     #   ossie-schema.json, ontology.json, mapping.json
    ossie/0.2.0.dev0/     #   0.2.0.dev0 compatibility schema variants
    companion/            #   model, glossary, business-vocabularies, country-profile,
                          #   derivations, business-rules, external-standards,
                          #   reference-data, field-status, semantic-gaps schemas
  core/                   # Pure TypeScript (zero React/DOM imports; 100% unit-testable in Node)
    import/               # File, folder relativePath, and ZIP archive ingestion
    parser/               # `yaml` CST/Document parser with LineCounter & duplicate-key checks
    detect/               # Deterministic document kind & schema version classifier
    validation/           # Offline Ajv Draft 2020-12 registry + semantic cross-reference rules
    canonicalizer/        # AST -> CanonicalGraph normalizer (Ontological, Logical, Physical, Companion)
    expressions/          # Safe OSSIE_SQL_2026 / dot-path reference extractor & verbalizes tokenizer
    search/               # Deterministic tokenizer, ASCII/diacritic normalizer, scorer, highlighter
    projections/          # Pure functions: CanonicalGraph + ViewQuery -> GraphAndTableProjection
      domainMap.ts
      curatedViewpoint.ts
      conceptNeighborhood.ts
      threeLayerMapping.ts
      derivationLineage.ts
      businessLineage.ts
      conceptDiff.ts
    export/               # Deterministic CSV, JSON, llms.txt / llms-full.txt, and deep-link serializers
  cli/                    # Headless Node CLI (`npm run workspace:check -- <dir|file> [--json]`) reusing src/core/**
  workers/                # Web Worker entrypoints & Comlink / typed RPC message handlers
    workspace.worker.ts   # Parse -> Validate -> Canonicalize -> Index -> Project
    layout.worker.ts      # Off-main-thread ELK layout computation with deterministic seeds
  state/                  # Thin Zustand slices (workspace metadata, active query, history viewports, compare tray)
  ui/                     # React components (Presentation only; consumes projections)
    shell/
    graph/                # Cytoscape adapter + semantic zoom + viewport cache
    table/                # Accessible table/narrative equivalents (ADR-003)
    inspector/            # Concept, Relationship, Mapping, Rule, Profile, Source tabs
    search/               # Keyboard-first Command Palette
    views/                # Route-level screens
```

---

## 3. Core Technical Decisions & Library Pinning

1. **YAML/JSON Parsing & Source Maps (`yaml` v2):**
   - Use the standard `yaml` npm package (`parseDocument(text, { keepSourceTokens: true, uniqueKeys: false })` with `LineCounter`) rather than `js-yaml`.
   - Explicitly walk YAML map items to emit deterministic `YAML_DUPLICATE_KEY` errors with exact line/column locations (matching Apache Ossie's `UniqueKeyLoader` behavior in `ossie/python/src/ossie/_loading.py`).
   - Store raw document strings in an indexed `DocumentTextStore` inside the worker and transfer only needed source excerpts or metadata to the main thread to avoid duplicating multi-megabyte strings across `postMessage` boundaries.

2. **Offline JSON Schema Draft 2020-12 Validation (`ajv/dist/2020`):**
   - Pre-register all official Apache Ossie schemas (`https://github.com/apache/ossie/core-spec/ossie-schema.json`, `https://raw.githubusercontent.com/apache/ossie/main/core-spec/ossie-schema.json`, `ontology.json`, `mapping.json`) and companion schemas in a local in-memory Ajv schema map.
   - **Never** resolve `$ref` URLs over HTTP (`ADR-001`; mirrors `test_ontology_schema_references_resolve_offline` in `ossie/validation/tests/test_ontology.py`).

3. **Projection Architecture (`GraphAndTableProjection`):**
   - Every visual view is computed by a pure projector function:
     ```ts
     export interface ProjectionResult<TRow = ProjectionRow> {
       viewType: ViewType;
       anchorNodeId: string | null;
       nodes: ProjectedNode[];
       edges: ProjectedEdge[];
       tableRows: TRow[];          // Drives ADR-003 accessible table & CSV export
       truncated: boolean;         // True if capped at maxVisibleGraphNodes (500)
       totalMatchingNodes: number;
       appliedFilters: FilterSummary;
       warnings: string[];
     }
     ```
   - Neither React components nor Cytoscape event handlers traverse or mutate `CanonicalGraph` directly.

4. **Graph Rendering & Deterministic Layout (`cytoscape` + `elkjs`):**
   - Compute node coordinates asynchronously in `layout.worker.ts` using `elkjs` (`elk.direction = "RIGHT"` for lineage/mappings, `"DOWN"` or radial/layered for concept hierarchies) with fixed random seeds and sorted input arrays so identical subgraphs always produce identical coordinates.
   - Enforce `maxVisibleGraphNodes = 500` (`contracts/performance-budgets.json`). When a user requests an expansion exceeding 500 nodes, summarize overflow branches as `+N more concepts (Switch to Table or narrow filter)` badges rather than freezing the canvas.
   - Cache `{ zoom, pan, expandedBranchIds }` keyed by `history.state.key` in session memory so Browser `Back`/`Forward` restores the exact prior viewport (`REQ-CON-005`, `REQ-CON-006`).

5. **Expression & Verbalization Parsing Strategy (`src/core/expressions/`):**
   - **Verbalizations:** Deterministic single-pass parser extracting `{Concept}` and `{Concept:roleName}` placeholders plus constraint-verbalization hyphenation tokens (`word- `).
   - **Ossie Ontology `derived_by` & `requires`:** Lightweight lexical/dot-path recognizer matching `<Concept>.<relationship>` chains, role variables, and `AGG[...]` / `COUNT[...]` constructs against known ontology scope; if ambiguous or unparseable, mark `parseStatus: "opaque"` while retaining raw text (`REQ-DER-005`).
   - **Logical `OSSIE_SQL_2026` & Mapping Expressions:** Tokenize qualified `DATASET.field` and `AGG(dataset.metric)` / `AGG(source.measure)` identifiers following `ossie/core-spec/expression_language.md` quoting rules (double-quoted delimited identifiers vs. case-insensitive unquoted identifiers). Any non-portable dialect (`nonportable_dialects` without `sql`) is flagged `Opaque` without guessing lineage edges.

5. **Headless CLI Checker & Agent Context Generator (`src/cli/check-workspace.ts`, `REQ-VIEW-009`):**
   - Directly inspired by `open-ontology`'s `scripts/check-model.ts` (`pnpm model:check <file> [--json]`): because `src/core/**` has zero browser/DOM imports, the exact same ingestion, validation, and canonicalization pipeline runs from Node CLI (`npm run workspace:check -- <path> [--json]`).
   - In human mode, prints `file:line:col: severity [ruleId]: message` with source-line + `^^^` caret underlines and a deterministic 1-line-per-declaration summary (`concept`, `rel`, `dataset`, `metric`, `mapping`, `vocab`, `profile`, `derivation`, `rule`).
   - In `--json` mode, emits `{ ok, diagnostics, summary, stats, canonicalGraph }` with **`diagnostics` serialized first** so truncated agent/CI reads always see errors and warnings before the full IR payload.
   - `export/llmsGuide.ts` compiles any loaded `CanonicalGraph` into `llms.txt` (compact domain/concept index) and `llms-full.txt` (complete plain-text semantic specification of the loaded ontology, verbalizations, mappings, derivations, rules, and known gaps) for downstream AI/agent consumption.

---

## 4. Security, Privacy & Deployment Constraints
- **Zero Telemetry & Zero Network Egress:** Enforce a strict Content Security Policy (`default-src 'self'; connect-src 'self'; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'`) in `index.html`.
- **Untrusted Input Safety:** Treat all imported YAML/JSON strings, descriptions, IRIs, `annotations`, and `url` fields as untrusted user input:
  - Never use `dangerouslySetInnerHTML` for markdown/descriptions or SVG node labels.
  - Validate external `iri` / `url` schemes (`http:`, `https:`) before rendering clickable external anchor links (blocking `javascript:`, `data:`, `vbscript:`).
  - Enforce ZIP bomb / memory guards during `.zip` import (max uncompressed workspace size configurable, default `100 MB`, max file count `2,000`, path-traversal `..` rejection).
- **Static Hosting Ready:** `npm run build` outputs a purely static `dist/` bundle deployable to GitHub Pages, S3/CloudFront, Azure Static Web Apps, nginx, or air-gapped enterprise intranets without a backend server.
