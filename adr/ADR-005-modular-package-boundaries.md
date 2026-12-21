# ADR-005: Modular Workspace Package Boundaries

- **Status:** Accepted
- **Date:** 2026-12-19

## Context
**Denotia Ontology Explorer** is an open-source, 100% local-first workbench for exploring Apache Ossie ontologies, logical semantic models (`OSSIE_SQL_2026`), mappings, and enterprise semantic companion packages. Without strict package boundaries, DOM, React, Cytoscape, or network dependencies leak into the parsing/canonicalization engine, breaking CLI execution, Web Worker isolation, and air-gapped security guarantees (`ADR-001`).

## Decision
Structure the repository as an npm workspace monorepo with strict unidirectional dependencies:

```text
packages/
  core/                 # @denotia/core (Apache-2.0): Pure TS parser, offline Ajv validators,
                        # CanonicalGraph, search, projections, semantic diff, CLI checker (zero DOM/network)
  converters-local/     # @denotia/converters-local (Apache-2.0): Pure TS browser-safe converters
                        # (OWL/RDF/JSON-LD, Mermaid, DBML, JSON Schema, ODCS v3.1.0, OSSIE_SQL_2026 DDL,
                        # 0.2->0.3 upgrader, llms.txt) + Conversion Fidelity Reports
  ui-workbench/         # @denotia/ui-workbench (Apache-2.0): Shared React + Cytoscape + Accessible
                        # Table components parameterized via capability flags & extension slots
apps/
  local-explorer/       # @denotia/local-explorer (Apache-2.0): Standalone static SPA
                        # (strict CSP: default-src 'self'; connect-src 'self'; script-src 'self')
```

### Dependency Direction Rules
1. `@denotia/core` MUST NOT import `react`, `react-dom`, `cytoscape`, `zustand`, `@denotia/ui-workbench`, `apps/**`, or DOM globals (`window`, `document`). Non-CLI modules must also avoid `node:*` imports so they run identically in Node.js (Vitest/CLI) and browser Web Workers.
2. `@denotia/converters-local` depends only on `@denotia/core` and browser-safe libraries (`yaml`).
3. `@denotia/ui-workbench` depends on `@denotia/core` and `@denotia/converters-local`, exposing clean props/slots so external consumers can embed the workbench without modifying core code.
4. `@denotia/local-explorer` wires the static sample catalog, Web Workers, and strict CSP edge headers (`_headers`, `_redirects`) with zero external network calls.

## Consequences
- **Positive:**
  - Strict air-gapped security (`connect-src 'self'`) and reproducible offline validation.
  - `@denotia/core`, `@denotia/converters-local`, and `@denotia/ui-workbench` can be consumed independently as versioned npm packages.
  - All parsing, canonicalization, search, and projection logic runs identically in Vitest, CLI (`workspace:check`), and Web Workers.
- **Negative / Mitigations:**
  - Requires keeping ESLint `no-restricted-imports` / `no-restricted-globals` gates green on every change.
  - Requires keeping JSON Schemas and standalone Ajv validators synchronized via `npm run schemas:sync` (never compiling schemas at runtime with `unsafe-eval`).
