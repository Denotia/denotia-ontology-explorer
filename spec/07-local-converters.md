# 07 — Local Format Converters & Fidelity Reports

This specification defines the **100% browser-local format converters** (`@denotia/converters-local`) and companion read-only multilayer viewer capabilities shipped with **Denotia Ontology Explorer**. All conversions run client-side without external API calls or silent data loss.

---

## 1. Local Viewer Capabilities

1. **5-Strata Multilayer Swimlane Matrix (`Source Contract` ↔ `Ontology` ↔ `Governance & Rules` ↔ `Logical Ossie SQL` ↔ `Physical & Downstream Consumers`):**
   - Synchronized swimlanes tracing how an external field or concept travels across all five layers, highlighting cross-layer threads on hover or selection.
2. **ORM Role-Box & Fact-Type Diagram Mode (alongside Entity-Card Graph):**
   - Visualizes unary flags, binary links, ternary/$n$-ary relationships, `OneToOne` / `ManyToOne` functional uniqueness over roles 1..n-1, and compound `identify_by` reference schemes alongside natural-language `verbalizes` cards.
3. **Inherited Closure vs. Declared-Only Toggle:**
   - Switches between *Declared Locally* and *Effective Inherited Closure*, surfacing inherited `relationships`, `identify_by` keys, `requires` invariants, and companion `BusinessRule` items with `inherited from <Supertype>` badges.
4. **Semantic Model & Ontology Version Diff (`vA ↔ vB` Visual & Structural Diff):**
   - Compares two local workspace snapshots, classifying changes as **Additive (Safe)**, **Editorial (Docs/Labels)**, or **Breaking** (deleted concept/relationship, narrowed multiplicity, changed `identify_by` grain, broken mapping).
5. **Temporal, Amendment & State-Snapshot Lens:**
   - Highlights temporal state evolution patterns (`Base Entity` → `Amendment / Event` → `Parameter Effect` → `Cumulative State Snapshot`).
6. **Domain Readiness & Coverage Scorecard:**
   - Per-domain and per-concept health metrics: definition coverage, glossary coverage, logical mapping coverage, source-field resolution (`MAPPED` vs. `GAP` / `UNRESOLVED`), and blocking semantic gaps count.

---

## 2. Local Converter Requirements (`REQ-CNV`)

All requirements below execute inside the browser or Node.js (`@denotia/converters-local`) with zero network egress:

- **REQ-CNV-001 (OWL / RDF / SKOS ↔ Ossie Ontology):** Import OWL/RDF/SKOS vocabularies (Turtle `.ttl`, JSON-LD, RDF/XML subset) into Ossie `0.3.0.dev0` YAML preserving unmapped predicates in `prefixes` + `annotations` (matching `ossie/examples/foaf_owl_import.yaml`), and export Ossie Ontologies to OWL/Turtle and JSON-LD.
- **REQ-CNV-002 (Ossie ↔ Diagram, Schema & Open Data Contract Formats):** Export any Ossie Ontology or Semantic Model (or focused subgraph) to **Mermaid (`erDiagram` / `classDiagram`)**, **DBML**, **JSON Schema (Draft 2020-12)**, **Open Data Contract Standard (`ODCS v3.x` `*.odcs.yaml`)**, and **Portable SQL DDL / Views (`OSSIE_SQL_2026`)**.
- **REQ-CNV-003 (Version & Structural Upgraders):** Deterministic local converter upgrading Ossie `0.2.0.dev0` documents to `0.3.0.dev0`, and extracting deprecated embedded `ontology_mappings` from an ontology file into standalone `mapping.json` + `ossie-schema.json` files.
- **REQ-CNV-004 (Conversion Fidelity & Loss Report):** Every import/export conversion produces a side-by-side preview (`Input` ↔ `Converted Output`) and a **Conversion Fidelity Report** listing exact 1:1 mapped constructs, constructs carried via `annotations` / `nonportable_extensions`, and any unconvertible constructs—never silently dropping fields.
