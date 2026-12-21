# ADR-004: Three-Layer Ossie Stack plus Companion Artifact Separation

- **Status:** Accepted
- **Date:** 2026-12-04

## Context
Apache Ossie separates the **Ontological Layer** (`ontology/ontology.json`), the **Logical Layer** (`core-spec/ossie-schema.json` using `OSSIE_SQL_2026` plus `ontology/mapping.json`), and the **Physical Layer** (`dataset.source` and database-native `nonportable_dialects`). In addition, real-world enterprise semantic repositories maintain **Companion Artifacts** (`model.yaml` domain registries, glossaries, shared business vocabularies, country profiles, descriptive non-executable derivations, business rules, external standards, reference data, field-status ledgers, and semantic gaps) that are intentionally outside core Apache Ossie schemas.

## Decision
1. Tag every canonical node and edge with `layer: "ontological" | "logical" | "physical" | "companion"`.
2. Support both upstream Apache Ossie `0.3.0.dev0` and enterprise `0.2.0.dev0` workspaces (including draft mappings without `semantic_model_ref` and deprecated embedded `ontology_mappings` with explicit diagnostics).
3. Enforce strict semantic boundaries in both canonicalization and UI:
   - Country `Profile` annotations supplement concepts/relationships with local definitions and labels without overwriting base ontology definitions.
   - `descriptive_non_executable` companion derivations are visually and structurally distinguished from executable/formal `OSSIE_SQL_2026` and `derived_by` expressions.
   - Business Lineage connects Ontological concepts to Logical datasets/fields and Physical tables strictly through evidenced mappings—never inferring source applications from physical table names.

## Consequences
- **Positive:** Coding agents will not confuse Apache Ossie native schemas with enterprise companion YAML schemas; business and technical users see an accurate 3-layer bridge (`Ontological ↔ Logical ↔ Physical`) enriched by companion governance context.
- **Negative:** Ingestion must maintain clear modular adapters per artifact kind (`src/schemas/ossie/*` vs. `src/schemas/companion/*`).
