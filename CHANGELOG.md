# Changelog

All notable changes to **Denotia Ontology Explorer** are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-19

### Added
- Initial public open-source release under the **Apache License, Version 2.0** (`@denotia/*`).
- Pure TypeScript core engine (`@denotia/core`): YAML v2 CST parser with line/column
  provenance, deterministic document auto-detection, offline pre-compiled Ajv 2020-12
  schema validators (Apache Ossie `0.3.0.dev0` & `0.2.0.dev0` + companion schemas),
  n-ary canonical graph builder, projections, multilingual ASCII-folded search,
  semantic diff (`vA ↔ vB`), and `workspace:check` CLI.
- Browser-local format converters (`@denotia/converters-local`): OWL/RDF/Turtle/JSON-LD,
  Mermaid, DBML, JSON Schema (Draft 2020-12), ODCS v3.1.0, `OSSIE_SQL_2026` DDL,
  `0.2.0.dev0 → 0.3.0.dev0` CST upgrader, `llms.txt` / `llms-full.txt`, and explicit
  Conversion Fidelity Reports.
- Accessible Graph-First Spatial Workbench (`@denotia/ui-workbench`) and standalone
  offline SPA (`@denotia/local-explorer`) with strict `connect-src 'self'` CSP,
  synchronized Graph + Table parity, `Definition | Canonical IR` toggle, and WCAG 2.2 AA compliance.
- Bundled sample workspaces (`ossie-flights`, `ossie-sap-bp`, `ossie-foaf`,
  `ossie-embedded`, `property-lease`, `retail-ecommerce`, `finance-controlling`, `banking`).
