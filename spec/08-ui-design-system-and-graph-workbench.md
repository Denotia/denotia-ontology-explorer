# 08 — UI Design System, Graph-First Stage & Coding-Agent Blueprint

## 1. Purpose & Reference Inspirations
This specification translates [`spec/02-ux-spec.md`](./02-ux-spec.md) and [`adr/ADR-006-graph-first-spatial-workbench.md`](../adr/ADR-006-graph-first-spatial-workbench.md) into concrete layout geometry, visual tokens, component responsibilities, and step-by-step refactoring instructions for coding agents working in `packages/ui-workbench/**` and `apps/**`.

The EDP ontology viewer supplies the core interaction: a circle map, one selected concept and its immediate connections, and a side panel of evidence. Borrow interaction patterns, not EDP data or inferred relationships. Two further references inform the shell:
1. **[Microsoft Ontology Playground](https://github.com/microsoft/Ontology-Playground) *(Graph-First Exploration)*:**
   - Full-viewport spatial canvas (`100dvh`) with a subtle dot/grid background where the graph is the primary hero surface—never pushed down by stacked utility bars.
   - Distinct, high-saturation domain/category node colors paired with icons, clean curved directional edges with inline verb labels (`operates`, `ships to`, `governed by`), and an interactive **Bottom-Right Legend Card**.
   - Lightweight floating **Bottom-Left Camera Controls** (`+`, `-`, `Fit`, `Reset`), a **Semantic Depth Slider** (`1..3` hops), a **Shortest-Path Finder** (`From Concept A → To Concept B`), **1-Hop Hover Spotlight** (dimming unrelated nodes), a **Contextual Node Action Pill** floating beside the selected node, and collapsible **Guided Exploration Walkthroughs** on the left.
2. **[Data Contract Editor (`datacontract-editor`)](https://github.com/datacontract/datacontract-editor) *(Multi-Mode Precision)*:**
   - Use structured attribute lists and identifier evidence in the inspector. Do not copy schema-card shapes onto the business canvas.
   - High-contrast **Selected/Hovered Edge Highlighting** (`#d946ef` / `--ose-edge-selected`) so incident relationships visually pop out from dense schemas.
   - Seamless **Multi-Mode Workbench** (`Graph | Split | Table` + synchronized **YAML Source Drawer**) separated by a smooth draggable **`ResizeDivider`**, tabbed right-hand inspection, and **1-Click Diagnostic-to-Line (`#L<n>`) Navigation**.

---

## 2. Root-Cause Audit of Current UI Anti-Patterns (What Agents MUST Fix)

Coding agents MUST eliminate the following six anti-patterns present in the baseline `S0/S1` shell:

| # | Anti-Pattern in Current Code | Exact Location | Required Replacement |
|---|---|---|---|
| **AP-1** | Permanent dashed file-picker banner above `.ose-topbar` with two raw `<input type="file">` controls consuming `~95px` vertically | `apps/local-explorer/src/main.tsx` + `workspace-import-controls.tsx` | Move import into a **Topbar `Import` button + Modal Dropzone** AND a **full-window drag-and-drop overlay** (`onDragEnter`/`onDrop` on shell). Keep hidden `<input data-testid="file-import-input">` and `<input data-testid="folder-import-input">` mounted in DOM so automated Playwright `setInputFiles()` calls continue to work without opening a modal! |
| **AP-2** | Full-width `<WorkspaceReport>` (`<details>`) and inline `<SearchPalette>` stacked between header and `<main>` | `packages/ui-workbench/src/index.tsx` | Trigger Diagnostics from the Topbar **`Diagnostics` status pill** (opening a slide-over drawer or dedicated `/diagnostics` view) and keep Search as a compact **Topbar search bar / `Ctrl+K` Command Palette** (`data-testid="global-search"`). |
| **AP-3** | Primary view switching hidden inside `<select id="projection-kind-select">` | `packages/ui-workbench/src/index.tsx` | Render a persistent **Left Icon + Label Activity Rail** (`52px` collapsed / `228px` expanded) for instant 1-click view switching while retaining an accessible/hidden or synced `data-testid="projection-kind-select"` control if needed by legacy tests. |
| **AP-4** | Five stacked `.ose-graph-toolbar` rows + 8 raw text pan/zoom buttons above a `50vh` white canvas | `packages/ui-workbench/src/graph-stage.tsx` & `graph-stage.css` | Expand `.ose-graph-stage` to fill `100%` height of `<main>` (`calc(100dvh - 48px)`) and convert toolbars into **4 compact floating glassmorphic HUD bars** overlaid on the canvas (`pointer-events: none` wrapper, `pointer-events: auto` controls). |
| **AP-5** | Monotone `#f2f7fa` Cytoscape rectangles with zero layer/domain colors, zero hover spotlight, and neighbor expansion buried in a `<details>` list below the canvas | `packages/ui-workbench/src/graph-canvas.tsx` | Apply `createCytoscapeStylesheet()` (`styles/cytoscape-theme.ts`), add **1-hop hover spotlight dimming**, double-click neighbor toggle, **Floating Node Action Halo**, **Interactive Legend**, and **Semantic Path Finder**. |
| **AP-6** | Fixed `400px` right inspector rendering all sections in one endless un-tabbed vertical scroll | `packages/ui-workbench/src/index.tsx` & `apps/local-explorer/src/styles.css` | Add a draggable **`ResizeDivider`** (`320px–680px`, collapsible) and organize `Definition` mode into **6 clean horizontal tabs** (`Overview`, `Relationships`, `Rules & Guards`, `Vocab & Profiles`, `Mappings & SQL`, `Source`) plus the persistent header `Definition | Canonical IR` switch. |

---

## 3. Target Spatial Shell Geometry (`100dvh` Zero-Page-Scroll)

```text
┌──────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [◆ Ossie Explorer] [Workspace: Flights ▾] [Import ↑]   [🔍 Search concepts, terms… (Ctrl+K)]        │ 48px
│                                               [Profile: Global ▾] [⚠ 2 Diagnostics] [Export ▾] [◐] │ Topbar
├──────┬───────────────────────────────────────────────────────────────┬─┬─────────────────────────────┤
│      │  ┌─ Breadcrumbs: Lease › Asset › Category ── [Lens: Core ▾] ─┐│ │ Category                 [✕]   │
│ [🧭] │  └───────────────────────────────────────────────────────────┘│ │ [EntityType] [example.asset]│
│Overvw│                                               ┌─[Graph|Split|Table] [Depth ●─ 1] [Values]─┐   │
│      │              ·   ·   ·   ·   ·   ·   ·   ·    └───────────────────────────────────────────┘   │
│ [🕸] │                                                               │R│ [Definition] [Canonical IR] │
│Concep│                                                               │e├─────────────────────────────┤
│      │                 ● ───────── category ─────────► ◎             │s│ Overview│Rels(2)│Rules│Map  │
│ [🔀] │              Asset                         Category           │i├─────────────────────────────┤
│Lineag│                 ▲                                             │z│ DEFINITION                  │
│      │                 │                                             │e│ A named group of assets     │
│      │                 │ asset                                       │ │ with similar functions.     │
│Mapngs│                 │                                             │D│ [asset.ontology.yaml:L25]   │
│      │                 ●                                             │i│                             │
│ [ ∑ ]│               Lease                                           │ │                             │
│      │                                                               │v│ IDENTIFY BY                  │
│ [ 📖 ]│                                         ┌─ LAYER & DOMAIN LEGEND ─┐│ 🔑 category_id → String     │
│Vocab │                                         │ ● Ontological (12)      ││                             │
│      │  ┌─ Camera HUD ──────────────┐          │ ● Logical SQL (4)       ││                             │
│ [ ⚖ ]│  │ [+] [−] [⊡ Fit] [◎] │ 16n │          │ ● Physical (2)          ││ SOURCE EXCERPT (#L25)       │
│Profil│  └───────────────────────────┘          │ ● Companion (5)         ││  25│ - concept: example...    │
│      │                                         └─────────────────────────┘│                             │
│ [ 🛤 ]│  ┌─ Pinned Compare Tray (2/4): [Lease ✕] [Category ✕] [Compare ➔] ─┐  │                             │
│Path  │  └──────────────────────────────────────────────────────────────┘  │                             │
└──────┴───────────────────────────────────────────────────────────────┴─┴─────────────────────────────┘
 56px /                     1fr Central Graph Stage                    6px     360px–640px Resizable
 228px                     (100% height, dot-grid)                   Splitter   Tabbed Inspector
```

### 3.1 Viewport & Responsive Rules
- **Desktop (`>= 1024px`):** `height: 100dvh; overflow: hidden` CSS Grid (`grid-template-rows: 48px minmax(0, 1fr)` and `grid-template-columns: auto minmax(0, 1fr) auto auto`). Only internal scroll containers (`.ose-stage`, `.ose-inspector-scroll`, `.ose-table-scroll`, `.ose-drawer-scroll`) scroll vertically; the central `.ose-stage` scrolls only when non-graph content (comparison evidence, journeys) exceeds the viewport, while the graph keeps a `24rem` minimum height.
- **Split View (`view=split`):** Divides the Central Stage horizontally (`55%` Interactive Graph Canvas on top, draggable horizontal splitter, `45%` Synchronized Accessible HTML Table on bottom) so graph and table remain simultaneously visible without pushing the canvas off-screen.
- **Tablet / Mobile (`< 1024px`):** Collapses the Left Rail and Right Inspector into a bottom tab bar (`Graph | Explore | Table | Inspector | Search`), matching `Ontology-Playground`'s `.mobile-panel-tabs` pattern.

---

## 4. Graph-Centerpiece Interaction Specification

### 4.1 Semantic Visual Encoding (`packages/ui-workbench/src/styles/cytoscape-theme.ts`)
All graph nodes are **circles**, including technical declarations, clusters and relationship connectors. Use `ellipse` with identical width and height in Cytoscape; SVG and PNG exports preserve that silhouette.

| What the user needs to distinguish | Encoding |
|---|---|
| Current concept vs. its neighbors | Larger circle with a strong outline. Keep the preferred label below the circle, not in it. |
| Business entity vs. attribute or flag | Entity circle with domain accent when declared; compact dashed circle for an explicitly revealed value. Summarize attributes and flags alongside the definition. |
| Binary vs. multi-role relationship | Named directed edge for a binary fact; small double-bordered circle captioned “Relationship” and ordered role legs for an n-ary fact. Never invent pairwise links. |
| Logical, physical and companion items | Layer accents and readable kind captions; use the table/inspector for full names, source and types. Color is supplementary. |

The concept map remains at overview level regardless of camera zoom. Use the same projected IDs and edges in Graph, Split and Table. Once focused, retain the established semantic zoom, history and curated viewpoint behavior.

### 4.2 Interactive Canvas Affordances (Mandatory for `ui-workbench` Agents)
1. **1-Hop Hover Spotlight & Edge Highlight (`Ontology-Playground` + `datacontract-editor`):**
   - On Cytoscape `mouseover` of node $u$: add class `.is-hovered` to $u$, `.is-neighbor` to adjacent nodes/edges, `.is-highlighted-edge` (`#d946ef` / `width: 3px`) to incident edges, and `.is-dimmed` (`opacity: 0.2`) to all other elements when total visible nodes $> 6$. Clear classes on `mouseout`.
   - Selecting node $v$ highlights incident edges with `.is-selected-edge` so incoming vs. outgoing roles are immediately legible.
2. **Contextual Floating Node Action Halo (`useNodeHaloPosition`):**
   - When a node is selected on the canvas (`focusControls === true`), render an absolutely positioned HTML toolbar (`role="toolbar" aria-label="Selected node actions"`) tracking the selected Cytoscape node's `renderedBoundingBox()` on `pan zoom position`:
     - `+ Neighbors` / `− Neighbors` (calls existing `toggle(selectedId)`),
     - `Values (N)` pill when collapsed `ValueType` attributes exist (calls `toggle(attributeGroupId(selectedId))`),
     - `Lineage` (navigates to `screen: "business-lineage", nodeId: selectedId`),
     - `Path from here` (seeds the Path Finder `From` input),
     - `Pin` (adds/removes concept in the Comparison Tray).
   - **Double-Click Gesture:** Double-tapping/double-clicking an `EntityType` node toggles its 1-hop neighbor expansion directly on the canvas.
3. **Semantic Depth Slider & Quick Filter Pills (Top-Right HUD):**
   - Replace the `<select>` hop dropdown with an accessible `1 — 2 — 3` **Semantic Depth Slider / Segmented Control** (`aria-label="Hop depth"`), alongside compact toggle pills: `Values`, `Inherited`, and `ORM Boxes`.
4. **Interactive Layer & Domain Legend Card (Bottom-Right HUD):**
   - Floating collapsible card displaying active layers (`Ontological`, `Logical`, `Physical`, `Companion`) and detected workspace domains with colored swatches and node counts.
   - Clicking a layer checkbox/pill updates `route.layers` (`nav.updateRoute({ layers })`); hovering a domain row spotlights that domain's concepts on the canvas.
5. **Shortest Semantic Path Finder (Left Drawer `Path` Tab):**
   - Provides `From` and `To` searchable node selectors + `Find Path` and `Clear` buttons.
   - Runs deterministic BFS over `stage.projection.edges` (with toggle `Directed` vs. `Any direction`), displays the hop chain (`Flight —[operated_by]→ Carrier`) as clickable pills, and applies `.is-path-node` / `.is-path-edge` spotlight classes on the Cytoscape canvas.
6. **Guided Exploration Walkthroughs ("Explore" Drawer Tab):**
   - Auto-generates an interactive Domain Walkthrough for any loaded workspace (supplemented by `CuratedViewpoint` entries when `views.yaml` is present):
     1. *Core Hub Concepts* (top 3 highest-degree `EntityType` nodes),
     2. *Compound & Simple Identifiers* (concepts with `identify_by`),
     3. *Unary & N-ary Verbalizations* (`arity !== 2` relationships),
     4. *Three-Layer Grounding* (`ConceptMapping` → `Dataset` → `PhysicalRelation`),
     5. *Derivations, Rules & Semantic Gaps*.
   - Clicking any step focuses the target node/viewpoint on the central graph and explains what semantic invariant is being demonstrated.

---

## 5. Multi-Mode Right Inspector, ResizeDivider & YAML Source Drawer

### 5.1 Draggable `ResizeDivider`
- Between `.ose-stage-pane` and `.ose-inspector-pane`, render `<div role="separator" aria-orientation="vertical" aria-label="Resize inspector" tabIndex={0} className="ose-resize-divider" />`:
  - Pointer drag adjusts inspector width smoothly between `320px` and `680px` (persisted in `sessionStorage` under `ose:inspector-width`).
  - Keyboard `ArrowLeft` / `ArrowRight` adjusts width by `24px`; `Enter` or collapse button toggles collapsed (`0px`) vs. open (`420px`).

### 5.2 Structured Inspector Header & 6 Tabs (`Definition` Mode)
Instead of rendering all panels vertically at once, the Inspector MUST render:
1. **Sticky Inspector Header:**
   - Kind + Layer pill (`EntityType · Ontological`), Domain chip, Close/Collapse button,
   - Primary Title (`preferredLabel`) + copyable monospace `qualifiedName` subtitle,
   - Quick Action Strip: `[Pin to Compare]`, `[Business Lineage]`, `[Source: file.yaml:L14]` (opens YAML Source Drawer scrolled to line `14`),
   - **`Definition | Canonical IR` Segmented Control** (`data-testid="inspector-definition-btn"` and `data-testid="inspector-ir-btn"`).
2. **Horizontal Tab Bar (when `inspectorMode === "definition"`):**
   - `Overview` (`tab=overview`, default) — Definition box (`data-testid="inspector-definition-panel"`, `data-testid="inspector-definition-text"`), Glossary preferred term/synonyms, `ai_context`, Active Country Profile Supplement box (`[PL]`), `extends` supertypes/subtypes, and `identify_by` keys (`🔑`).
   - `Relationships (N)` (`tab=relationships`) — `Inherited closure` toggle (`data-testid="relationship-closure-toggle"`), `ORM role-box notation` toggle, *Declared*, *Incoming*, and *Inherited* `RelationshipCard`s with clickable `{Concept:role}` verbalization chips.
   - `Rules & Guards (N)` (`tab=rules`) — `requires` invariants, companion `BusinessRule`s, `ExternalStandard` alignments, `SemanticGap` alerts, and the **3-Valued Precondition Readiness Checklist**.
   - `Vocab & Profiles (N)` (`tab=vocab`) — Governing `Vocabulary` value tables (`exhaustive: false` open-set notice), `ReferenceDataList` cards, and multilingual `Profile` translations.
   - `Mappings & SQL (N)` (`tab=mappings`) — `ConceptMapping` (`object_mappings`, `referent_mappings`, `link_mappings`), `Dataset.Field` bindings, `derived_by` / `OSSIE_SQL_2026` / `DescriptiveDerivation` cards, and `field-status` dispositions.
   - `Source & Agent` (`tab=source`) — Full syntax-numbered read-only YAML/JSON document viewer scrolled to the active node's `startLine..endLine` highlight, `annotations` / `nonportable_extensions`, and `Agent Context Index (llms.txt)` download actions.

> **Backward-Compatibility Note for Existing E2E Tests:** Inspect `e2e/smoke.spec.ts` and `e2e/phase1-workflows.spec.ts`: `smoke.spec.ts` expects `details.ose-source-disclosure` and `details.ose-agent-preview` to be reachable after clicking a concept when `tab=overview` (or in a persistent footer disclosure inside the inspector). Keep a compact `Source provenance` (`details.ose-source-disclosure`) and `Agent Context Index` (`details.ose-agent-preview`) accessible in the inspector footer or `Overview` tab, OR ensure all existing Playwright specs pass without modification!

---

## 6. Mandatory E2E & Accessibility Contract Checklist (DO NOT BREAK)

When refactoring `packages/ui-workbench` and `apps/local-explorer`, coding agents **MUST preserve** these exact test selectors and ARIA landmarks verified by `npm run test:e2e`:

1. **Topbar & Import:**
   - Heading: `role="heading"` with name `"Denotia Ontology Explorer"`
   - Workspace switcher: `data-testid="workspace-select"` (including `__external__` value when local files are imported)
   - Diagnostics badge: `data-testid="diagnostics-count"`
   - Hidden or modal-accessible file inputs: `data-testid="workspace-import-controls"`, `data-testid="file-import-input"`, `data-testid="folder-import-input"`
   - Search trigger & input: `data-testid="global-search"`, button `"Open search palette"`, dialog `"Search workspace"`, button `"Close search"`
2. **Graph Stage & ADR-003 Table Parity (`e2e/harness.ts` & `graph-navigation.ts`):**
   - Stage region: `role="region"` with `aria-label="Graph workspace"`
   - Breadcrumbs: `role="navigation"` with `aria-label="Session breadcrumbs"`
   - Curated viewpoints group: `role="group"` with `aria-label="Curated viewpoints"` and `aria-label="Viewpoint caption"`
   - View mode buttons: `data-testid="toggle-graph-view"`, `data-testid="toggle-table-view"`, `data-testid="toggle-split-view"`
   - Graph container: `data-testid="graph-projection-view"` and Cytoscape host `data-testid="graph-viewport"` exposing `data-layout="Layout ready"`, `data-zoom`, `data-pan-x`, `data-pan-y`
   - Camera controls accessible by exact button names: `"Zoom in"`, `"Zoom out"`, `"Zoom to fit"`, `"Reset focus"`, `"Pan left"`, `"Pan right"`, `"Pan up"`, `"Pan down"` (tip: use crisp SVG icon buttons with exact `aria-label="Zoom in"`, etc.!)
   - Export buttons accessible by exact names: `"Copy deep link"`, `"Export SVG"`, `"Export PNG"`, `"Export table CSV"`, `"Export table JSON"`
   - Synchronized parity attributes: `[data-projected-node-id]`, `[data-projected-edge-id]` in Graph mode (may reside inside a collapsible HUD drawer `<details className="ose-stage-items">`), and `[data-table-node-id]`, `[data-table-edge-id]` in Table/Split mode!
3. **Inspector & Workflows:**
   - Representation switch: `data-testid="inspector-definition-btn"`, `data-testid="inspector-ir-btn"`, `data-testid="inspector-definition-panel"`, `data-testid="inspector-definition-text"`, `data-testid="inspector-ir-panel"`
   - Inherited closure toggle: `data-testid="relationship-closure-toggle"` and `"ORM role-box notation"` button
   - Source & Agent disclosures: `details.ose-source-disclosure` (`pre.ose-source-excerpt`) and `details.ose-agent-preview` (`"Download llms.txt"`).

---

## 7. Sequenced Work Packages for Coding Agents (`UI-WP1` → `UI-WP6`)

Coding agents (`ui-workbench`) should execute the UI overhaul in six atomic, verifiable work packages, running `npm run check && npm run test:e2e` after each package:

- **`UI-WP1` — Design Tokens & `100dvh` Spatial Shell (`apps/local-explorer` + `ExplorerWorkbenchShell`):**
  - Import `packages/ui-workbench/src/styles/design-tokens.css` and `workbench-shell.css`.
  - Replace the document-scroll layout with the `48px` Topbar + Collapsible Left Activity Rail + `1fr` Full-Bleed Central Stage + Draggable `ResizeDivider` + Collapsible Right Inspector.
  - Convert `WorkspaceImportControls` into a Topbar `Import` modal + window drag-and-drop overlay (preserving `data-testid="file-import-input"` and `folder-import-input` in DOM).
  - Convert `WorkspaceReport` into a slide-over Diagnostics & Source Drawer triggered from the Topbar `data-testid="diagnostics-count"` pill.
- **`UI-WP2` — Floating Canvas HUDs & Full-Bleed Dot-Grid Stage (`graph-stage.tsx`):**
  - Remove stacked `.ose-graph-toolbar` rows above the canvas; expand `.ose-graph-canvas` to `100%` height of the stage (`Split` mode = `55% / 45%` resizable vertical split).
  - Mount the 4 floating HUDs (Top-Left Breadcrumbs + Viewpoints, Top-Right View Switcher + Semantic Depth Slider + Filter/Export popover, Bottom-Left Icon Camera Bar with exact `aria-label`s, Bottom-Right Interactive Layer & Domain Legend).
- **`UI-WP3` — Rich Cytoscape Theme, Hover Spotlight & Contextual Node Halo (`graph-canvas.tsx`):**
  - Wire `createCytoscapeStylesheet()` from `packages/ui-workbench/src/styles/cytoscape-theme.ts` with Dark/Light canvas theme support.
  - Add 1-hop hover spotlighting (`.is-hovered`, `.is-highlighted-edge`, `.is-dimmed`), double-click neighbor toggle, and the floating HTML **Selected Node Action Halo** (`+ Neighbors`, `Values`, `Lineage`, `Path`, `Pin`).
- **`UI-WP4` — Shortest Path Finder & Guided Domain Walkthroughs (`Left Drawer`):**
  - Implement `PathFinderPanel` (`From` → `To` BFS path highlight on canvas) and `GuidedWalkthroughPanel` (hub concepts, compound keys, n-ary verbalizations, 3-layer mappings, gaps) + **Workspace Summary Modal**.
- **`UI-WP5` — Tabbed Right Inspector & Click-Diagnostic-to-YAML-Line (`index.tsx`):**
  - Split the single-column inspector dump into the 6 horizontal tabs (`Overview`, `Relationships`, `Rules & Guards`, `Vocab & Profiles`, `Mappings & SQL`, `Source`) while keeping `smoke.spec.ts` / `phase1-workflows.spec.ts` assertions green.
  - Wire provenance badges and diagnostic rows to open the syntax-numbered YAML Source Drawer scrolled and highlighted at `#L<startLine>`.
- **`UI-WP6` — Visual Polish, Dark/Light Theme Parity & WCAG 2.2 AA Verification:**
  - Verify `>= 4.5:1` text contrast and `>= 3:1` UI/edge contrast in both Light and Dark themes via `@axe-core/playwright`, verify `prefers-reduced-motion: reduce`, and capture updated visual smoke checks.
