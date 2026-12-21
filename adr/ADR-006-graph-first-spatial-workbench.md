# ADR-006: Graph-First Spatial Workbench & Multi-Mode Editor Shell

- **Status:** Accepted
- **Date:** 2026-12-10

## Context
Early `Slice S0/S1` UI implementations rendered Denotia Ontology Explorer as a vertically scrolling HTML document: a permanent dashed file-import box at the top of the page, followed by a header bar, a full-width `<details>` diagnostics dump, an inline search box, a `<select>` dropdown for switching screens, five stacked `.ose-graph-toolbar` rows (including 8 raw text zoom/pan buttons), a cramped `50vh` white Cytoscape rectangle with monotone blue-gray boxes, and a fixed `400px` un-tabbed right sidebar dumping every inspector section into a single scroll column.

While functionally compliant with `ADR-001` (offline isolation) and `ADR-003` (Graph + Table parity), this layout undermines discoverability and spatial comprehension:
1. Over `420px` of vertical chrome pushes the graph below the fold on standard laptop viewports (`900px` height).
2. Nodes across `Ontological`, `Logical`, `Physical`, and `Companion` layers look identical on the canvas, with no hover spotlighting, path finding, legend filtering, or direct on-canvas expansion.
3. Users cannot fluidly pivot between visual diagramming, structured inspection, tabular auditing, and line-anchored YAML source inspection.

Two open-source reference tools demonstrate proven interaction patterns that directly solve these issues:
- **[Microsoft Ontology Playground](https://github.com/microsoft/Ontology-Playground):** Makes the interactive graph the unmistakable `100dvh` centerpiece on a high-contrast dot-grid spatial stage, surrounded by lightweight floating HUDs (compact camera controls, semantic depth slider, interactive bottom-right Entity/Layer Legend, contextual floating node action pill, shortest-path finder, and collapsible guided exploration quests).
- **[Data Contract Editor (`datacontract-editor`)](https://github.com/datacontract/datacontract-editor):** Combines structured schema-card nodes (`🔑` primary/identifying keys, right-aligned type badges, high-contrast `#d946ef` hovered/selected edge routing) with a clean top mode switcher (`Diagram | Split | Table | YAML`), a draggable `ResizeDivider`, tabbed right-hand inspection, and 1-click diagnostic-to-YAML-line (`#L<n>`) navigation.

## Decision
1. **Zero-Page-Scroll `100dvh` Spatial Shell:**
   - `ExplorerWorkbenchShell` (`packages/ui-workbench`) and `apps/local-explorer` MUST use a fixed `100dvh` viewport grid (`overflow: hidden` on the outer shell):
     - `48px` Top Header Bar (Brand, Workspace/Sample Switcher + `Import` modal trigger, Global `Ctrl+K` Search pill, Profile selector, Diagnostics status pill, Export/Share menu, Theme toggle),
     - `52px` collapsed / `240px` expanded Left Activity Rail (primary semantic views + collapsible **Explore / Walkthroughs** & **Path Finder** drawer),
     - `1fr` Full-Bleed Central Stage (`height: calc(100dvh - 48px)`),
     - Resizable (`320px–680px`, collapsible) Tabbed Right Inspector + Slide-over YAML Source Drawer separated by a keyboard-accessible `ResizeDivider`.
   - Global drag-and-drop file/folder/`.zip` import works anywhere over the window via a drop overlay, eliminating permanent raw `<input type="file">` banners from the main layout flow.

2. **Graph as the Central Interactive Exploration Surface:**
   - In `Graph` and `Split` modes, the Cytoscape canvas fills `100%` of its stage pane over a subtle dot/grid spatial background (supporting both **Dark Canvas** and **Light Canvas** themes via CSS tokens in `packages/ui-workbench/src/styles/design-tokens.css` and `cytoscape-theme.ts`).
   - Replace stacked above-canvas HTML toolbars with **four compact floating HUDs** anchored inside the canvas container:
     1. **Top-Left HUD:** Session breadcrumbs + Curated Viewpoint (`views.yaml`) lens pills.
     2. **Top-Right HUD:** View switcher (`Graph | Split | Table`), `Semantic Depth` slider (`1..3` hops), `Values` pill toggle, `ORM Role-Box` pill toggle, and `Export / Link` menu.
     3. **Bottom-Left HUD:** Compact icon camera bar (`Zoom In`, `Zoom Out`, `Zoom to Fit`, `Reset Focus`, and keyboard/accessible pan menu) + live node/edge/tier counter pill.
     4. **Bottom-Right HUD:** Collapsible interactive **Layer & Domain Legend** (clicking a layer or domain pill toggles visibility or spotlights matching nodes).
   - **Direct Canvas Manipulation:**
     - **Hover Spotlight:** Hovering a node or edge highlights its 1-hop neighborhood and connected edges (`--ose-edge-selected`) while dimming non-incident elements (`opacity: 0.22`).
     - **Contextual Node Action Halo:** Selecting a node positions a floating HTML action pill beside its rendered bounding box (`+ Neighbors`, `Values (N)`, `Path from here`, `Lineage`, `Pin to Compare`), complemented by double-click to expand/collapse 1-hop neighbors.
     - **Semantic Path Finder:** Users can pick any two nodes (`From` → `To`) to highlight shortest connecting paths across ontological relationships and 3-layer mappings directly on the canvas.

3. **Circular Concept Map, Tabbed Inspector & Diagnostic-to-YAML Jump (amended 2026-12-14):**
   - Open an unanchored workspace on business concepts and relationships, not an arbitrary first declaration. Selecting a concept drills into its neighborhood with side-by-side details. Use circles throughout the graph and its exports: layer/domain accents, kind captions, border treatment and a larger focus circle replace the former shape taxonomy. Structured cards and ORM role notation belong in the inspector, not on the canvas.
   - Enforce the 6 horizontal tabs in the Right Inspector (`Overview`, `Relationships`, `Rules & Guards`, `Vocab & Profiles`, `Mappings & SQL`, `Source / IR`) while keeping the header `Definition | Canonical IR` segmented switch (`REQ-VIEW-008`) always accessible.
   - Clicking any diagnostic in the Diagnostics drawer or any `file.yaml:L42` provenance pill opens/scrolls the YAML Source Drawer to `#L42` with highlighted offending lines.

4. **Non-Negotiable Preservation of Existing Architectural & E2E Contracts:**
   - `packages/core` remains 100% pure TypeScript (zero DOM/React/Cytoscape imports).
   - `ADR-003` (`Graph | Table | Split` 1-to-1 projection parity) remains mandatory: the accessible node/edge inventory and `Table` view continue to bind to `[data-projected-node-id]`, `[data-projected-edge-id]`, `[data-table-node-id]`, and `[data-table-edge-id]`.
   - All existing Playwright E2E `data-testid` and accessible role/name contracts documented in [`spec/08-ui-design-system-and-graph-workbench.md`](../spec/08-ui-design-system-and-graph-workbench.md) MUST be preserved during UI refactoring.

## Consequences
- **Positive:** Transforms Denotia Ontology Explorer from a form-heavy prototype into an intuitive, graph-centric semantic playground and contract workbench without sacrificing offline security (`ADR-001`), lossless semantics (`ADR-002`), or accessibility (`ADR-003`).
- **Negative / Mitigations:** Floating HUDs and Cytoscape node overlays require careful `z-index` management, pointer-event pass-through (`pointer-events: none` on HUD wrappers, `pointer-events: auto` on interactive pills), and WCAG 2.2 AA contrast verification in both Light and Dark canvas themes.
