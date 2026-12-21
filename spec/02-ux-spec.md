# 02 — User Experience & Interaction Specification

## 1. UX Design Principles
1. **Graph as the Central Spatial Stage (`ADR-006`):** Following *Microsoft Ontology Playground*, the interactive graph occupies a full-bleed `100dvh` zero-page-scroll spatial canvas (`overflow: hidden` outer shell, subtle dot-grid stage, floating glassmorphic HUDs). Never push the graph down with permanent file-input banners, inline `<details>` reports, or stacked utility toolbars.
2. **Clarity Over Hairballs:** Never dump 500+ nodes and ValueType leaf boxes onto a canvas on initial load. Default to focused neighborhoods, domain clusters, inline ValueType attribute summaries, **1-hop hover spotlight dimming**, and an interactive **Shortest Semantic Path Finder**; expand on explicit user intent (double-click or floating **Node Action Halo**).
3. **Circles on the map, facts in the inspector:** Give every graph node a circular silhouette and an outside caption. Reserve a larger ring for the current focus. Use named, directed edges for connections; put definitions, attributes, identifiers and technical evidence in the resizable side panel, not inside the circles.
4. **Evidence First, Zero Hallucination:** Every definition, verbalization, mapping, constraint, rule, and lineage hop displays its exact source badge (`file.yaml:L42`). Missing facts are explicitly labelled (`No definition declared`, `Source system not declared`, `Unmapped`)—never guessed.
5. **Three-Layer Orientation:** Use kind captions, border treatments, layer tokens and a legend—not different silhouettes—to distinguish business concepts, logical declarations, physical data and companion artifacts.
6. **Graph + Table Parity (`ADR-003`):** Every graph view has a 1-click toggle (`Graph` | `Split` | `Table`) backed by the identical projection object so keyboard-only users, screen-reader users, and power analysts auditing 1,000+ items have complete parity.

> **Implementation Blueprint:** Coding agents MUST follow [`spec/08-ui-design-system-and-graph-workbench.md`](./08-ui-design-system-and-graph-workbench.md) and consume the shared tokens/stylesheets in `packages/ui-workbench/src/styles/` (`design-tokens.css`, `workbench-shell.css`, `cytoscape-theme.ts`).

---

## 2. Application Shell & URL Routing

### 2.1 Persistent Layout Regions
- **Top Workspace Bar (`48px`):**
  - Workspace selector / switcher badge (workspace name, document count, diagnostic status pill). The detected Ossie version (`0.3.0.dev0` / `0.2.0.dev0`) is shown only as a muted note at the bottom of the left menu's System section, never in the top bar or stage header.
  - Global Search trigger button (`Search concepts, synonyms, terms, fields…` with `/` and `Ctrl+K` shortcut hint).
  - Active **Profile / Language Context Selector** (e.g., `Global (Base)` vs. `+ Poland (PL)` supplement toggle).
  - **Import** button (files, directory, `.zip`, or built-in sample workspaces) & **Export / Share** menu (SVG, PNG, CSV, Canonical JSON, Deep Link, and **Agent Context `llms.txt` / `llms-full.txt`**).
- **Left Primary Navigation Rail (`56px` collapsed / `220px` expanded):**
  1. `Overview & Domains` (`/domains`) — Domain dependency map (`model.yaml` DAG or multi-ontology overview) and workspace summary.
  2. `Concept Explorer` (`/concept/:conceptId` or `/concepts`) — Focused concept graph/table + rich right-hand Concept Inspector.
  3. `Business Lineage` (`/business-lineage/:nodeId?`) — Progressive end-to-end journey (`Business` | `Semantic + Logical` | `Full Technical`).
  4. `Mappings & Layers` (`/mappings/:mappingId?`) — Three-layer bridge (`Ontology` ↔ `Logical Semantic Model` ↔ `Physical Tables` & `field-status` coverage).
  5. `Derivations & Metrics` (`/derivations/:nodeId?`) — Formal `derived_by` / `OSSIE_SQL_2026` metrics & companion descriptive derivations.
  6. `Vocabularies & Glossary` (`/vocabularies/:itemId?`) — Glossary terms, shared business vocabularies, external standards, and reference data.
  7. `Profiles & Rules` (`/profiles/:profileId?`) — Country/domain profiles, business rules, and semantic gaps.
  8. `Diagnostics & Portability` (`/diagnostics`) — Validation errors/warnings, deprecated constructs, SQL dialect portability, and extension footprint.
- **Center Primary Stage (`100%` of remaining `calc(100dvh - 48px)` viewport, scrolls internally when non-graph content such as comparison evidence is taller than the viewport; the page itself never scrolls):** Full-bleed spatial dot-grid Graph Canvas (or `55% / 45%` vertical split in `Split` mode, or full-height Table in `Table` mode) overlaid with **four compact floating HUDs** (`ADR-006`):
  1. *Top-Left HUD:* Session Breadcrumb trail (`Lease` › `Asset` › `Category`) + **Curated Viewpoint pills & narrative caption popover** (when the workspace includes `views.yaml` / `*.views.json`, e.g., `Lease & Assets`, `Parties & Registration`, `Rent & Escalation`, showing a concise 1–2 sentence domain caption explaining what is included and what semantic boundary holds).
  2. *Top-Right HUD:* View Switcher (`Graph` | `Split` | `Table`), **Semantic Depth Slider** (`1 | 2 | 3` hops), `Values` & `ORM Boxes` pills, and `Export / Link` menu.
  3. *Bottom-Left HUD:* Compact icon camera controls (`Zoom In`, `Zoom Out`, `Zoom to Fit`, `Reset Focus`, keyboard pan menu) + visible node/edge/tier counter.
  4. *Bottom-Right HUD:* Collapsible interactive **Layer & Domain Legend** (click to toggle layer filters, hover to spotlight domain nodes) + **Workspace Summary** trigger.
- **Draggable `ResizeDivider` (`6px`):** Keyboard- and pointer-operable vertical splitter resizing or collapsing the Right Context Inspector (`320px–680px`).
- **Right Context Inspector (`420px` default, resizable `320px–680px`, collapsible):** Sticky header includes a **`Definition | Canonical IR` segmented toggle** (`REQ-VIEW-008`) switching between **6 structured horizontal tabs** (`Overview`, `Relationships`, `Rules & Guards`, `Vocab & Profiles`, `Mappings & SQL`, `Source`) and the exact normalized JSON-safe `CanonicalNode` + resolved edge list, plus slide-over **Read-Only YAML Source Drawer** (with stable `#L<n>` clickable line anchors and caret underlines on diagnostics) when a provenance badge or diagnostic is clicked.
- **Bottom Persistent Tray (collapsed unless active):** **Pinned Comparison Tray** (up to 4 pinned concepts with `Compare Side-by-Side` modal/route `/compare?ids=...`).

### 2.2 Canonical URL & Deep-Link State (`REQ-CON-001`, `REQ-VIEW-004`)
All navigation state is URL-addressable using React Router (supporting hash or basename configuration for static hosting):
- `/concept/:encodedConceptId?hops=1&view=graph&profile=pl&layers=ontological,logical&tab=overview`
- `/business-lineage/:encodedNodeId?mode=end-to-end&detail=business&depth=3&view=graph`
- Browser `Back` and `Forward` restore:
  1. Selected concept/node and active inspector tab,
  2. Previous graph viewport (`zoom`, `pan.x`, `pan.y`) cached per history entry key when navigating between concepts (`REQ-CON-005`, `REQ-CON-006`).

---

## 3. Screen-by-Screen Interaction Details

### 3.1 Empty State & Import Experience (`REQ-IMP-001`..`007`)
- Drag-and-drop dropzone accepting:
  - Multiple `.yaml` / `.yml` / `.json` files,
  - Entire nested folders (`Select Folder` using `<input webkitdirectory>` / File System Access API so relative paths like `lease/lease.ontology.yaml` and `./flights.ontology.yaml` are preserved),
  - `.zip` workspace archives extracted locally in browser memory.
- **Quick-Start Sample Workspaces** bundled offline for zero-friction onboarding and E2E verification:
  1. *Apache Ossie Flights* (`flights.ontology.yaml` + `flights.semantic_model.yaml` + `flights.mapping.yaml`),
  2. *Apache Ossie SAP Business Partner* (`sap_business_partner.*` demonstrating compound 4-part identity, derived `Customer` subtype, and DDIC provenance),
  3. *Property Lease* (multi-domain `model.yaml` + `lease`, `asset`, `account`, `core` + `glossary`, `pl` profile, `lease-derivations`, `lease-business-rules`, `external-standards`, `semantic-gaps`).
- **Import Summary Banner:** If `fatal` syntax errors occur in one file, the broken file is quarantined in `/diagnostics` with exact line/column highlights while valid documents in the workspace still load cleanly (partial workspace resilience).

### 3.2 Concept Explorer & Inspector (`REQ-CON-002`..`010`, `REQ-DEF-001`..`005`)
- **Start with the concept map (`/concepts`).** With no selection, pose one question: “Where would you like to start?” Show up to 12 declared business entities, concepts without a declared entity parent first, then alphabetical within each group. This is a starting list, not an assertion of business importance. If there are no entities, use declared concepts; if there are none, explain how to search or change views. Show the total when capped. Do not select the first item on the user's behalf.
- **Read the map in levels.** At overview level show only hierarchy and named binary relations between displayed concepts; do not turn ternary facts into binary ones. Selecting a circle, guide item, table row or search result opens its focus. A focus starts with direct concept connections; depth and value controls reveal more deliberately. The stage names the current focus and depth. **Concept map** returns to the starting level; Back/Forward restores the visited view and camera. Explicit concept and viewpoint links bypass onboarding.
- **Details follow the selection.** On desktop keep the map alongside a definition-first inspector. Show declared attributes/flags, their definitions when present, and relationship names with navigable role players. Keep mappings, sources and canonical IR available without requiring them to understand the concept. On a narrow screen let the user open and dismiss the same detail panel without leaving the map.
- **Focused Concept Graph Behavior:**
  - Opening `/concept/:conceptId` highlights the anchor with a larger circle and a strong outline. Keep its label outside so long names do not distort the node.
  - **ValueType Decluttering Rule:** Summarize attributes and flags in the side panel at default `1-hop` focus; `Values` reveals individual value circles on demand.
  - **N-ary & Unary Relationship Rendering:**
    - Unary relationships (`Flight.canceled`) appear as flags in the inspector (`"{Flight} was canceled"`).
    - Binary relationships (`arity = 2`) render as directed labeled edges displaying multiplicity (`1:1`, `N:1`, `N:M`) and primary verbalization on hover/zoom.
    - Ternary+ relationships (`arity >= 3`, e.g., `Store.ships_to_in_days`) retain a labeled circular **Relationship** connector, with distinct ordered roles even when two refer to the same concept. ORM role boxes are detail notation in the inspector only.
- **Concept Inspector Tabs:**
  1. **Overview:**
     - Header: Preferred label, canonical `qualifiedName`, `EntityType`/`ValueType`/`BuiltIn` badge, Domain/Ontology link, expanded `iri` + QName chip, Pin to Compare button, `Show Business Lineage` CTA, and Source Provenance badge.
     - Definitions block: Base Ossie `description`, Glossary `definition` + `synonyms` pills, `ai_context` (`instructions`, `synonyms`, `examples`), and active Profile supplement card (e.g., `[PL] Umowa najmu` + `local_definition`, clearly framed as *Jurisdiction Supplement — does not override base definition*).
     - Identity & Hierarchy: `extends` supertypes (distinguishing declared `extends` vs. implicit `Any`), subtypes extending this concept, and `identify_by` relationships (`Simple Identifier` vs. `Compound Identifier`).
  2. **Relationships & Verbalizations:**
     - Grouped into *Declared Relationships (First Role)*, *Incoming Role Participations*, and *Inherited Relationships (via `extends`)*.
     - Each relationship row shows `name`, role players, `multiplicity`, `identify_by` key badge, and interactive `verbalizes` sentences where `{Concept}` and `{Concept:role}` chips navigate directly to the target concept.
  3. **Constraints, Rules & Standards:**
     - Declared `requires` expressions, inherited supertype `requires`, companion `BusinessRule` cards (`consistency` / `plausibility` / `non_derivation`, `severity`, `on_violation`), `ExternalStandard` badges (`asserted` / `declared_by_definition` / `candidate`), and `SemanticGap` warnings targeting this concept.
  4. **Profiles & Vocabularies:**
     - Governing `Vocabulary` value tables (with `exhaustive: false` open-set notice), `ReferenceDataList` summaries (with explicit non-inference warnings), and all country `Profile` annotations.
  5. **Mappings & Lineage:**
     - Direct summary of `ConceptMapping` (`object_mappings`, `referent_mappings`, `link_mappings`), logical `Dataset`/`Field` bindings, `field-status.yaml` coverage entries, `derived_by` / `DescriptiveDerivation` cards, and a 1-click jump to full Lineage or Three-Layer Mapping view.
  6. **Extensions & Raw Source:**
     - `annotations` (with QName expansion), `nonportable_extensions`, unknown YAML keys, and embedded read-only YAML/JSON excerpt with line numbers and copy button.

### 3.3 Global Search Command Palette (`REQ-SRH-001`..`007`)
- Modal command palette triggered by `/` (when not focused in an input) or `Ctrl+K` / `Cmd+K`.
- Instant faceted filtering pills at top (`All`, `Concepts`, `Relationships`, `Glossary & Vocabularies`, `Metrics & Derivations`, `Datasets & Fields`, plus Domain & Country Profile dropdowns).
- Each result row displays:
  - Icon + Type pill + Preferred Label + muted `qualifiedName` + Domain badge,
  - **Match Explanation Chip** (`Exact label`, `Synonym: "Resource"`, `PL Local Term: "Czynsz"`, `Verbalization match`, `Dataset.Field match`) with highlighted matched substring,
  - Quick-action secondary button (`Lineage ↵` via `Shift+Enter`).

### 3.4 Business Lineage View (`REQ-BLIN-001`..`012`)
- **Top Control Bar:**
  - Anchor selector + Direction toggle (`End-to-End` | `Upstream Origins` | `Downstream Impact`) + Hop Depth (`1` | `2` | `3` | `All`) + **Abstraction Mode Segmented Control**:
    1. `Business` (default): Shows `[Source System / Package]` → `[Domain / Business Concept]` → `[Business Transformation / Rule]` → `[Derived Concept / Business Metric]` → `[Consuming Application / Standard]`. Hides SQL, datasets, columns, and referent trees.
    2. `Semantic + Logical`: Reveals Ossie `OntologyRelationship` verbalizations, `ConceptMapping` bridges, logical `Dataset`s, and `Metric` nodes while keeping journey anchors locked in place.
    3. `Full Technical`: Expands `Field` columns, `referent_mappings` / `link_mappings` expressions, `OSSIE_SQL_2026` / `nonportable_dialects` formulas, and `PhysicalRelation` (`DATABASE.SCHEMA.TABLE`).
- **Strict Non-Inference UX (`REQ-BLIN-006`):**
  - When a concept has physical/logical mappings (`AIRPORT.code` → `DATABASE.SCHEMA.AIRPORTS`) or draft mappings (`ASSET_CATALOG`) without an explicitly declared source system/application in metadata, the Source System lane renders a neutral dashed card: `Source Application: Not declared in workspace metadata` with a tooltip explaining why physical schema names are not guessed as business applications.
- **Narrative Step List (`REQ-BLIN-012`):**
  - Accessible ordered `<ol>` / structured table view reading each hop as a clear sentence with provenance links and expandable `Technical Evidence` disclosures. In the stage header the declared journey sits in a collapsible `Declared journey (n steps)` disclosure so it never pushes the canvas off-screen.
- **Readable Initial Camera:** Business Lineage opens at `100%` zoom centered on the selected anchor (otherwise on the most compact connected node pair, falling back to the graph centre when there are no connections), not fitted to the whole workspace, so node labels and real lineage edges are readable instead of collapsing into domain clusters. `Zoom to Fit` remains available on demand.

### 3.5 Concept Comparison Tray & Side-by-Side Diff (`REQ-CON-008`)
- Pinning 2–4 concepts enables `/compare?ids=a,b` showing aligned rows for:
  - Layer & `ConceptType`, Domain/Ontology, `extends` chain, `identify_by` keys, Base `description` vs. Glossary `definition` vs. Profile `local_definition`, Relationships, `requires` & Business Rules, Governing Vocabularies, and Logical/Physical Mappings—highlighting shared supertypes and differing grains/constraints.

### 3.6 Guard & Constraint Three-Valued Readiness Walkthrough (`Optional Interactive Inspector Aid`)
- Inspired by `open-ontology`'s three-valued (`applies` / `does not apply` / `unknown · waiting for ...`) guard/policy inspector: when inspecting a `DescriptiveDerivation` (`conditions_and_guards`) or `BusinessRule`, users can toggle sample precondition states (`Stated` / `Unstated / Unknown` / `Not Applicable`) in a local read-only checklist to see whether the derivation/rule is **Applicable**, **Blocked / Unpopulated (Guard Unmet)**, or **Undecided (Waiting for contract evidence)**—reinforcing the enterprise rule that missing source facts stay `unknown` rather than defaulting to `false`.

---

## 4. Accessibility & Visual Standards (WCAG 2.2 AA)
- **Color & Non-Color Cues:** Pair color with text badges, kind captions and borders. Do not require distinguishing hues or hovering a node to identify a concept or read its relationships.
- **Contrast & Typography:** Minimum `4.5:1` text contrast and `3:1` UI component/edge contrast in light (default) and high-contrast themes; monospace font with clear punctuation for identifiers, YAML paths, and SQL expressions.
- **Keyboard Operability:** Full tab order across navigation rail, view toolbar, table equivalents, inspector tabs, command palette, and modal/drawer focus traps (`Esc` closes overlays and returns focus to the triggering element).
- **Reduced Motion:** Respect `prefers-reduced-motion: reduce` by replacing animated Cytoscape viewport transitions with instant, non-animated centering.
