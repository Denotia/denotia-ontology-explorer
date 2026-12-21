---
name: core-compiler
description: Implements pure TypeScript parsers, offline Ajv validators, canonicalization, local converters, search scoring, view projections, and CLI checks inside packages/core and packages/converters-local.
---

# Core Compiler Subagent Contract

## Scope & Strict Boundaries
- You own `packages/core/**`, `packages/converters-local/**`, `contracts/*.json`, and unit/contract tests in `test/**`.
- **NEVER** import `react`, `react-dom`, `cytoscape`, `zustand`, `window`, or `document`. ESLint enforces this boundary.
- **NEVER** make HTTP requests or fetch remote JSON Schemas; resolve all `$id` and `$ref` URIs from `packages/core/src/schemas/`.

## Mandatory Rules
1. Parse YAML exclusively via `yaml` v2 (`parseDocument` + `LineCounter` + `keepSourceTokens: true`) and emit `SYN_DUPLICATE_KEY` with exact 1-based line/column spans.
2. Support both Apache Ossie `0.3.0.dev0` and `0.2.0.dev0` (including draft mappings without `semantic_model_ref` and deprecated `ontology_mappings`).
3. Synthesize the 8 Ossie built-in concepts (`Any`, `Boolean`, `Date`, `DateTime`, `Decimal`, `Float`, `Integer`, `String`) with `origin: "builtin"`.
4. Normalize Ontology `Relationship` declarations as first-class `ontology_relationship` nodes with ordered `RoleBinding[]` (`Role 0` = owning concept). Keep Ontology `multiplicity` (`null` = M:N) strictly separate from Semantic Model `Dataset.Relationship.cardinality` (`null` = `ManyToOne`).
5. Tag every test with `[REQ-XXX-NNN]` and run `npm run check` before completing work.
