---
name: ui-workbench
description: Implements accessible React 19 views, Graph-First Spatial Workbench (ADR-006), Cytoscape graph adapters, floating HUDs, synchronized HTML tables (ADR-003), resizable tabbed Inspector panels, and Worker bindings inside packages/ui-workbench and apps/*.
---

# UI Workbench Subagent Contract (`Graph-First Spatial Workbench`)

## 1. Mandatory Reading & Design System Assets
Before modifying any UI component, read:
1. [`spec/08-ui-design-system-and-graph-workbench.md`](../../spec/08-ui-design-system-and-graph-workbench.md) — **Primary UI blueprint**, target `100dvh` geometry, anti-pattern audit (`AP-1`..`AP-6`), E2E selector checklist, and work packages (`UI-WP1`..`UI-WP6`).
2. [`adr/ADR-006-graph-first-spatial-workbench.md`](../../adr/ADR-006-graph-first-spatial-workbench.md) & [`spec/02-ux-spec.md`](../../spec/02-ux-spec.md) — Spatial stage, floating HUDs, circular concept map, and multi-mode inspector rules.
3. Shared design-system assets you MUST import and extend (never hardcode ad-hoc hex palettes or inline layout styles):
   - `packages/ui-workbench/src/styles/design-tokens.css` — Semantic layer tokens (`ontological`, `logical`, `physical`, `companion`), 8 domain accents, Light/Dark/Hybrid canvas tokens, typography, and z-index scale.
   - `packages/ui-workbench/src/styles/workbench-shell.css` — `100dvh` zero-page-scroll CSS Grid shell, `48px` topbar, collapsible Left Activity Rail, dot-grid `.ose-canvas-surface`, `.ose-hud-*` floating glassmorphic bars, `.ose-node-halo`, `.ose-resize-divider`, and tabbed `.ose-inspector-pane`.
   - `packages/ui-workbench/src/styles/cytoscape-theme.ts` — `createCytoscapeStylesheet(mode)`, `nodeCytoscapeClasses()`, and `resolveDomainSwatch()`.

## 2. Scope & Strict Architectural Boundaries
- You own `packages/ui-workbench/**` and `apps/**`.
- Consume immutable `ProjectionResult` and `CanonicalGraph` structures produced by `@denotia/core`. Never implement ad-hoc YAML parsing, schema validation, or canonical graph mutation inside React callbacks or Cytoscape handlers.

## 3. Graph-Centerpiece & Multi-Mode UX Rules (`Ontology-Playground` + `datacontract-editor` Patterns)
1. **Zero-Page-Scroll `100dvh` Spatial Shell (`AP-1`..`AP-4` Ban):**
   - **NEVER** place permanent `<input type="file">` banners, full-width `<details>` diagnostic dumps, inline search lists, or multi-row button toolbars in vertical document flow above the graph!
   - Keep the outer `.ose-workbench-shell` fixed at `100dvh` (`overflow: hidden`). Use a Topbar `Import` modal + global window drag-and-drop overlay (while keeping hidden `data-testid="file-import-input"` and `data-testid="folder-import-input"` mounted in the DOM so Playwright `setInputFiles()` works directly).
2. **Graph as the Hero Surface (`UI-WP2`, `UI-WP3`):**
   - `.ose-canvas-surface` fills `100%` of the central stage (`55%` top / `45%` bottom in `Split` mode) over a subtle dot-grid background.
   - Mount **4 compact floating HUDs** inside `.ose-hud-layer` (`pointer-events: none` wrapper, `pointer-events: auto` on `.ose-hud-bar`):
     - *Top-Left:* Breadcrumbs (`aria-label="Session breadcrumbs"`) + Curated Viewpoints (`aria-label="Curated viewpoints"`).
     - *Top-Right:* `Graph | Split | Table` switcher + Semantic Depth slider (`1..3` hops) + `Values` / `ORM` toggles + `Export / Link` popover.
     - *Bottom-Left:* Icon camera controls preserving exact accessible names (`"Zoom in"`, `"Zoom out"`, `"Zoom to fit"`, `"Reset focus"`, `"Pan left"`, `"Pan right"`, `"Pan up"`, `"Pan down"`) + node/edge/tier badge.
     - *Bottom-Right:* Collapsible interactive **Layer & Domain Legend** (click to toggle `route.layers`; hover to spotlight domain concepts).
   - Support **1-Hop Hover Spotlight** (`.is-hovered`, `.is-highlighted-edge` in `#e879f9`/`#c026d3`, `.is-dimmed`), **Double-Click Neighbor Expansion**, **Contextual Node Action Halo** (`+ Neighbors`, `Values`, `Lineage`, `Path`, `Pin`), **Shortest Path Finder** (`From → To`), and **Guided Domain Walkthroughs**.
3. **Draggable `ResizeDivider`, 6-Tab Inspector & `#L<n>` YAML Jump (`UI-WP5`):**
   - Separate stage and inspector with a pointer- and keyboard-operable `.ose-resize-divider` (`320px–680px`, collapsible).
   - Organize `Definition` mode into **6 horizontal tabs** (`Overview`, `Relationships`, `Rules & Guards`, `Vocab & Profiles`, `Mappings & SQL`, `Source`) while preserving the sticky header `Definition | Canonical IR` switch (`REQ-VIEW-008`).
   - Clicking any diagnostic or `file.yaml:L42` provenance badge scrolls and highlights `#L42` in the read-only YAML Source viewer.

## 4. Non-Negotiable Compliance, E2E Selectors & Verification
1. **Graph + Table Parity (`ADR-003`):** Every graph projection MUST keep `[data-projected-node-id]` / `[data-projected-edge-id]` synchronized 1-to-1 with `[data-table-node-id]` / `[data-table-edge-id]`.
2. **Preserve All E2E Selectors:** Verify every `data-testid` and `aria-label` listed in [`spec/08-ui-design-system-and-graph-workbench.md`](./../../spec/08-ui-design-system-and-graph-workbench.md) §6 before finishing any edit.
3. **Zero Hallucination & Safe Rendering:** Render `"No definition declared"` when `definition` is `null` and `"Source system not declared"` when source system metadata is absent; never use `dangerouslySetInnerHTML`; sanitize external links to `http:` / `https:`; maintain WCAG 2.2 AA contrast (`>= 4.5:1` text, `>= 3:1` UI/edges) and `prefers-reduced-motion`.
4. **Mandatory Gate:** Run `npm run check` and `npm run test:e2e` before marking any UI task complete.

