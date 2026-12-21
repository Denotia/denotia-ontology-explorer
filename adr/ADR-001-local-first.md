# ADR-001: Local-First Browser Core & Offline Schema Registry

- **Status:** Accepted
- **Date:** 2026-12-04

## Context
Enterprise ontologies and semantic models contain proprietary domain concepts, contractual rules, and physical warehouse table schemas (`DATABASE.SCHEMA.TABLE`). Uploading YAML/JSON artifacts to third-party servers or fetching remote JSON Schemas (`https://raw.githubusercontent.com/...`) violates enterprise security and air-gapped deployment policies.

## Decision
1. All workspace ingestion, archive unpacking, YAML/JSON CST parsing, JSON Schema Draft 2020-12 validation, semantic cross-checking, canonical graph construction, local search indexing, and ELK graph layout run 100% locally inside the user's browser using Web Workers.
2. Official Apache Ossie JSON Schemas (`0.3.0.dev0` and `0.2.0.dev0` compatibility profiles) and enterprise companion schemas are vendored offline in the bundle and resolved via an in-memory Ajv schema registry with zero HTTP fetches.
3. Enforce a strict Content-Security-Policy (`connect-src 'self'`) and verify zero external network egress in Playwright E2E tests.

## Consequences
- **Positive:** Zero backend infrastructure required; static hosting anywhere; complete data confidentiality; deterministic offline execution.
- **Negative / Mitigations:** Browser memory and main-thread responsiveness require offloading parsing, indexing, and ELK layout to Web Workers, keeping full source strings in a worker-side `DocumentTextStore`, and capping rendered graph nodes at `500` (`contracts/performance-budgets.json`).
