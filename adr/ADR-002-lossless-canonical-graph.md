# ADR-002: Lossless Canonical Semantic Graph with N-ary & Provenance Fidelity

- **Status:** Accepted
- **Date:** 2026-12-04

## Context
Apache Ossie ontologies model unary predicates (`Flight.canceled`), binary relationships (`Flight.operated_by`), and ternary/$n$-ary relationships (`Flight.registers_longitude_series`, `Store.ships_to_in_days` with named roles), alongside compound `identify_by` keys, `verbalizes` templates, QName `prefixes`/`iri`, free-form `annotations`, and vendor `nonportable_extensions`. Naive binary `{source, target}` graph normalization silently drops n-ary roles, relationship-level `derived_by`/`requires` constraints, and extension metadata.

## Decision
1. Normalize all imported artifacts into a versioned `CanonicalGraph` (`contracts/canonical-model.schema.json`) where `OntologyRelationship` is a first-class node with ordered `RoleBinding[]` (`position 0..n-1`), `verbalizes`, `multiplicity`, `requires`, and `derived_by`, while binary projections can visually collapse `Concept -> Relationship -> Concept` into a single compound edge without mutating the underlying canonical graph.
2. Preserve exact source text, SHA-256 digests, YAML CST 1-based line/column + offset `SourceLocation` on every fact, and store all `annotations`, `nonportable_extensions`, and unrecognized fields losslessly.
3. Synthesize explicit `builtin:*` nodes (`origin: "builtin"`) for the 8 Apache Ossie built-in concepts (`Any`, `Boolean`, `Date`, `DateTime`, `Decimal`, `Float`, `Integer`, `String`).

## Consequences
- **Positive:** Zero silent semantic loss; faithful representation of unary, binary, and n-ary Ossie relationships; click-to-source provenance on 100% of assertions.
- **Negative / Mitigations:** Slightly higher node/edge count in memory, mitigated by pure view projectors that fold binary relationships and ValueType leaf attributes for clean visual rendering.
