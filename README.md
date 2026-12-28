# Denotia Ontology Explorer

*Built for Apache Ossie.*

A **100% local-first, open-source browser workbench** for inspecting Apache Ossie ontologies, logical semantic models (`OSSIE_SQL_2026`), mappings, and companion governance declarations. No account, upload service, remote schema registry, or warehouse connection is needed.

Licensed under the [Apache License, Version 2.0](./LICENSE). See [NOTICE](./NOTICE) and [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for Apache Ossie and dependency attributions.

## Quick Start

Use Node.js 24 or newer. From the repository root:

```sh
npm install
npm run dev
```

Open the localhost URL printed by Vite. Choose **Apache Ossie Flights** to explore the ontology, its mappings, and logical/physical bindings, **Property Lease** to explore a domain registry, Polish profile terms, and draft mappings, or **Omnichannel Retail & E-Commerce**, **Corporate Finance, Ledger & Controlling**, and **Retail & Commercial Banking** to explore multi-domain `0.3.0.dev0` ontologies, logical semantic models, mappings, and companion governance packages.

To serve a production build:

```sh
npm run build
npm --workspace @denotia/local-explorer run preview
```

GitHub Pages deploys automatically from `main` via [`.github/workflows/pages.yml`](./.github/workflows/pages.yml). After the first deployment, the explorer is available at <https://denotia.github.io/denotia-ontology-explorer/>. You can also start a deployment manually from the Actions tab.

## Usage

1. Start the local app with `npm run dev`.
2. Open the printed localhost URL.
3. Choose a bundled sample or use **Import** to select YAML/JSON files, a directory, or a ZIP.
4. Use `/` or `Ctrl/Cmd+K` to search concepts, relationships, glossary terms, datasets, fields, and metrics.
5. Select a graph node or search result to open the inspector.
6. Use **Graph / Split / Table** to change the evidence view; use **Definition / Canonical IR** in the inspector for normalized data.
7. Open **Export / Share** to export a projection or agent context bundle.

Import and analysis run in the browser. Source documents are not uploaded, and reopening an imported workspace after reload requires choosing the same files or folder again. Keep workspace folders and ZIPs intact so cross-file references remain resolvable.

For a complete walkthrough, see:

- [Getting Started](./docs/getting-started.md) — first launch, import options, navigation, and exports
- [CLI Manual](./docs/cli.md) — workspace checking, terminal and JSON output, and exit codes
- [Documentation Index](./docs/README.md) — manuals and specification links

## Core Workflows

| Workflow | How to use it |
|---|---|
| Start with the big picture | The **Concept map** shows up to 12 starting concepts and their connections. Choose a circle or a name in the guide, read its definition on the right, and follow a named relationship. **Concept map** starts over; browser **Back** retraces your steps. Search reaches concepts outside the initial map. |
| Inspect your own declarations | Drop files, a directory, or a ZIP, or use the file/folder pickers. Use a folder or ZIP to preserve cross-file paths. Imports accept UTF-8 YAML/JSON, up to 2,000 files and 100 MiB uncompressed. **Diagnostics & Portability** provides the original document, finding location, remediation, and filtered CSV/JSON downloads. |
| Find and inspect evidence | Press `/` or `Ctrl/Cmd+K`. Try `Resource` or `wynajmujacy` in Property Lease. Select a result to inspect its definition, ordered roles, profile supplements, and source, or switch to **Canonical IR**. |
| Explore and compare | Use **Semantic view** for mappings, technical derivations, curated neighborhoods, companion browsers, or **Swimlanes & Comparison**. Pin up to four concepts or import a second snapshot as vB; the active workspace remains vA. Graph and table share one projection. |
| Export and convert | Export the current projection as SVG/PNG or CSV/JSON; open **Agent Context Index** to download the compact or full digest (`llms.txt` / `llms-full.txt`). **Local converters** previews Mermaid, DBML, JSON Schema, ODCS v3.1.0, Ossie SQL DDL, Turtle, or JSON-LD. It also imports a bounded RDF subset and previews the `0.2.0.dev0 → 0.3.0.dev0` upgrade. Review the fidelity report before downloading; unsupported constructs are not evidence of equivalent semantics. |

Deep links contain view state and a workspace identifier, **not uploaded documents**. Reopening an imported workspace in a new tab or after reload requires selecting the same files with the same relative paths. Imported source is kept in memory; the four-concept tray stores pinned IDs locally.

## CLI and Verification

```sh
npm run workspace:check -- fixtures/ossie-flights
npm run workspace:check -- fixtures/property-lease --json
npm run check
npx playwright install chromium # Linux/Windows; macOS uses system Google Chrome automatically
npm run test:e2e
npm run test:perf:browser
```

The CLI exits nonzero for `error`/`fatal` findings. Its JSON output starts with `diagnostics`; its terminal output points into the source file with caret underlines. Browser tests exercise the **built** application: rebuild before rerunning them. See [TRACEABILITY.md](./TRACEABILITY.md) for the tests behind each slice.

On a slow or shared computer, run functional browser acceptance with `npm run test:e2e -- --workers=1 --timeout=90000`.

## Package Layout

```text
packages/
  core/                 # @denotia/core — pure TS parser, offline Ajv validators, canonical graph, search, CLI
  converters-local/     # @denotia/converters-local — browser-safe format converters & fidelity reports
  ui-workbench/         # @denotia/ui-workbench — accessible React + Cytoscape workbench components
apps/
  local-explorer/       # @denotia/local-explorer — zero-egress static SPA (connect-src 'self')
```

## Architectural Scope (Three-Layer Stack + Companion Context)

1. **Ontological Layer:** Concepts (`EntityType`, `ValueType`, 8 built-in primitives), `extends` hierarchies, n-ary & unary `relationships` with roles and multiplicities, human-readable `verbalizes` templates, `identify_by` simple/compound keys, `requires` invariants, `derived_by` rules, QName `prefixes`/`iri`, and `annotations`.
2. **Logical Layer (`OSSIE_SQL_2026`):** Semantic model `datasets`, `fields`, `relationships`, dataset/model-scoped `metrics` (`AGG()`), connected to ontologies via standalone `mapping.json` documents (`object_mappings`, nested `referent_mappings`, recursive `link_mappings` trees) or deprecated embedded `ontology_mappings`.
3. **Physical Layer:** `dataset.source` physical relation bindings (`DATABASE.SCHEMA.TABLE`), engine-specific `nonportable_dialects`, vendor `nonportable_extensions`, and source-field coverage ledgers (`field-status.yaml`).
4. **Companion Governance Context:** Multi-domain `model.yaml` registries, glossaries, open business vocabularies, country/jurisdiction profiles (`pl`, etc.), `descriptive_non_executable` derivations, business rules, external standards, recognition reference data, and semantic gaps.

## Documentation & Reading Order

1. [`AGENTS.md`](./AGENTS.md) & [`.github/copilot-instructions.md`](./.github/copilot-instructions.md) — Normative operating contract and domain pitfall checklist for coding agents and contributors.
2. [`spec/00-product-spec.md`](./spec/00-product-spec.md) — Product vision, boundaries, and core `REQ-*` catalog.
3. [`spec/01-domain-model.md`](./spec/01-domain-model.md) — Canonical ID rules, n-ary relationship representation, and 3-layer + companion node/edge taxonomy.
4. [`spec/02-ux-spec.md`](./spec/02-ux-spec.md) — Screens, URL deep-link state, ValueType decluttering, Business Lineage modes, and WCAG 2.2 AA rules.
5. [`spec/03-architecture.md`](./spec/03-architecture.md) — Pure `src/core` vs. Web Worker vs. UI architecture, library choices, and security constraints.
6. [`spec/04-search-and-ranking.md`](./spec/04-search-and-ranking.md) — Multilingual ASCII-folded tokenization, 4-tier deterministic scoring, and match explanations.
7. [`spec/05-validation-and-import.md`](./spec/05-validation-and-import.md) — Document auto-detection, `0.3.0.dev0` + `0.2.0.dev0` compatibility, and 4-stage diagnostic rule catalog.
8. [`spec/06-testing-strategy.md`](./spec/06-testing-strategy.md) — Test pyramid, lossless/offline/non-inference invariants, and CI release gates.
9. [`spec/07-local-converters.md`](./spec/07-local-converters.md) — Local format converters (`REQ-CNV-001`..`004`) and fidelity reports.
10. [`spec/08-ui-design-system-and-graph-workbench.md`](./spec/08-ui-design-system-and-graph-workbench.md) — Graph-First Spatial Workbench design system tokens and E2E selectors.
11. [`contracts/`](./contracts/) — Draft 2020-12 JSON Schemas and `performance-budgets.json`.
12. [`adr/`](./adr/) — Architecture Decision Records (`ADR-001` through `ADR-006`).
13. [`acceptance/`](./acceptance/) — Executable Gherkin acceptance feature suites.
14. [`backlog/mvp.yaml`](./backlog/mvp.yaml), [`TRACEABILITY.md`](./TRACEABILITY.md), and [`MANIFEST.json`](./MANIFEST.json).

## Contributing & Security

- Please read [CONTRIBUTING.md](./CONTRIBUTING.md) (DCO `Signed-off-by`) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).
- Report security issues privately following [SECURITY.md](./SECURITY.md).
- See [CHANGELOG.md](./CHANGELOG.md) for release notes.

## Attribution

"Apache" and "Apache Ossie" are trademarks of The Apache Software Foundation. Denotia Ontology Explorer is an independent open-source project built for Apache Ossie specifications and is not endorsed by or affiliated with The Apache Software Foundation.
