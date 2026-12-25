# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Business analysts and domain consumers** explore declared concepts, plain-language definitions, synonyms, verbalizations, and business lineage.
- **Data stewards and ontology owners** audit definitions, governance supplements, standards, semantic gaps, diagnostics, and source provenance.
- **Data architects and analytics engineers** inspect identifiers, n-ary relationships, mappings, semantic models, physical bindings, and derivations.
- **AI and agent engineers** inspect machine-readable context and deterministic graph structure for agent consumption.

## Product Purpose

Denotia Ontology Explorer is a 100% local-first, open-source browser workbench for inspecting Apache Ossie ontologies, logical semantic models, mappings, companion governance artifacts, and their source provenance. It helps users discover and trace business concepts and technical evidence without uploading source documents or requiring a server, account, warehouse connection, or remote schema registry.

## Positioning

The product preserves and exposes a lossless, three-layer semantic model—ontological meaning, logical Ossie SQL realization, and physical data grounding—alongside companion governance context in one navigable workspace. It is distinctively source-grounded: missing definitions, undeclared source systems, unmapped declarations, and non-executable derivations remain explicit rather than being inferred or fabricated.

## Operating Context

The app runs in a modern browser and is served locally or as a static SPA. Users may open bundled sample workspaces or import YAML, JSON, nested folders, and ZIP archives. Analysis is performed locally, including parsing, validation, canonicalization, search, projections, and format conversion. Deep links restore view state but require the same local workspace files to be imported again after reload.

## Capabilities and Constraints

- Explore concepts, relationships, domains, mappings, lineage, glossary terms, profiles, rules, standards, reference data, diagnostics, and local format conversions.
- Support Apache Ossie 0.3.0.dev0 and 0.2.0.dev0 declarations, including n-ary relationships and synthesized built-in concepts.
- Keep ontological, logical, physical, and companion semantics distinct.
- Preserve exact source text, relative file paths, document provenance, and 1-based source locations.
- Represent missing facts explicitly and never infer source applications, parent hierarchies, currencies, units, definitions, or cross-dialect SQL equivalence.
- Provide Graph, Split, and Table projections backed by the same projection data, with a keyboard-accessible HTML table alternative.
- Keep the application zero-egress for imported and bundled workspace analysis.
- Do not mutate local source files or provide hosted multi-tenant, collaborative authoring, SSO/RBAC, or warehouse mutation workflows.

> Inferred from repository evidence: the primary workflow and audience descriptions above.

## Brand Commitments

- **Name:** Denotia Ontology Explorer
- **License:** Apache License, Version 2.0
- **Voice:** Technical, evidence-oriented, explicit about uncertainty, and non-hallucinatory.
- **Existing identity:** The repository commits to the Apache Ossie brand ecosystem and the Graph-First Spatial Workbench direction.
- No confirmed external brand assets, house palette, typography choices, or visual reference were supplied during initialization.

## Evidence on Hand

- Product overview and usage documentation: `README.md`
- Normative product scope: `spec/00-product-spec.md`
- UX and workbench requirements: `spec/02-ux-spec.md`
- Graph-First visual system: `spec/08-ui-design-system-and-graph-workbench.md`
- Architecture constraints: `spec/03-architecture.md`
- Architecture decision records: `adr/`
- Acceptance scenarios: `acceptance/`
- Bundled workspace fixtures: `fixtures/`
- Browser acceptance coverage: `e2e/`

## Product Principles

- **Discover before interpreting:** prioritize bounded concept maps and deterministic search over dumping raw enterprise graphs.
- **Evidence has precedence:** every assertion and lineage hop should retain exact source provenance.
- **Preserve semantic boundaries:** never collapse ontology, logical model, physical relation, or companion context into one ambiguous node or edge.
- **Make uncertainty visible:** missing and draft information must remain identifiable and never become false confidence.
- **Keep exploration local and reversible:** browser-only processing, URL-addressable state, and no source-file mutation.

## Accessibility & Inclusion

The product is required to meet WCAG 2.2 AA, use text badges and non-color cues, preserve keyboard navigation, support reduced motion, and provide graph plus table parity. The workbench shell must remain fixed at `100dvh` with internal scrolling only.
