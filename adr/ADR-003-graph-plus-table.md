# ADR-003: Synchronized Graph and Table Parity

- **Status:** Accepted
- **Date:** 2026-12-04

## Context
Canvas/WebGL graph libraries (Cytoscape.js) excel at neighborhood topology but are inherently difficult to navigate via screen readers, inefficient for scanning 200+ rows of attributes or diagnostics, and brittle to assert against in automated tests if business logic lives inside canvas callbacks.

## Decision
1. Every visual projection (`domain_map`, `concept_neighborhood`, `three_layer_mapping`, `derivation_lineage`, `business_lineage`) MUST return a single `ProjectionResult` containing both graph elements (`nodes`, `edges`) and structured `tableRows` / narrative steps.
2. Every graph screen exposes a `Graph | Table | Split` switcher and keyboard-operable table/list representation backed by the exact same `ProjectionResult`.
3. Zero domain logic, filtering, or traversal is permitted inside Cytoscape view components.

## Consequences
- **Positive:** Native WCAG 2.2 AA accessibility; effortless auditing of large enterprise models; fast, deterministic unit and E2E testing against `ProjectionResult` and semantic HTML tables; instant CSV/JSON export parity.
- **Negative:** Requires designing clean tabular/narrative schemas alongside every graph projection.
