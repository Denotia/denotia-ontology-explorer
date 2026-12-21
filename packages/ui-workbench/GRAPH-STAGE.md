# Mounting the graph stage

The host provides an immutable `CanonicalGraph` and the workspace worker's current `ProjectionResult`. The stage does not import files, parse documents, or own the inspector.

```tsx
import { GraphStage } from "./graph-stage.js";
import { useExplorerNavigation } from "./navigation.js";

const navigation = useExplorerNavigation();
// Request the projection for navigation.route.screen, .nodeId, .hops and .showValues.
// Pass the same navigation to the stage; do not mount a second graph/table switcher.
return <GraphStage graph={graph} projection={projection} navigation={navigation} />;
```

- Inspector and search-result selections call `navigation.openNode(canonicalId)`. Other screens use `navigation.updateRoute({ screen, nodeId })`. Pass `true` as the second argument to **replace**, rather than push, a location (e.g. search input changes).
- Addressable state includes workspace, selected ID, view mode, hops, layers, profile, tab, query, repeated facets, and viewpoint. `navigation.href(patch?)` returns a self-contained link. Local files must be available to the host; the link contains no source documents.
- Entry-local state (camera, expanded nodes/groups, breadcrumbs) is separate from route state. Browser Back/Forward restores it by React Router history key. A new tab opens the same projection, not the sender's pan position.
- `createExplorerNavigation(window, { hash, basename })` is the lower-level store factory. The shared hook uses hash routing on static entry pages and history routing when opened at a direct explorer path.
- ELK is bundled in a local worker. Missing authored coordinates use deterministic layout; complete pins do not require a layout pass. The canvas, browsable item list, table, and CSV/JSON exports share the bounded stage projection (500 nodes / 2,000 edges). Warnings explain truncation. SVG/PNG export the entire rendered graph, independent of pan.
- Run `npm run build` then `npm run test:e2e -- graph-navigation` to exercise the mounted production worker, navigation, downloads, and accessibility. Unit tests live beside `navigation.ts`, `stage-projection.ts`, and `graph-layout.ts`.
