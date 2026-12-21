import { useSyncExternalStore } from "react";
import { createBrowserRouter, createHashRouter, parsePath } from "react-router";
import type { LayerKind, SearchFacets } from "@denotia/core";

export const LAYERS: readonly LayerKind[] = ["ontological", "logical", "physical", "companion"];
const SCREENS = ["concept", "domains", "mappings", "business-lineage", "derivations", "profiles",
  "vocabularies", "diagnostics", "compare", "converters"] as const;
const FACETS = ["domain", "layer", "kind", "profile", "documentId", "status"] as const;
export interface ExplorerRoute {
  screen: typeof SCREENS[number];
  nodeId: string | null;
  view: "graph" | "table" | "split";
  hops: 1 | 2 | 3;
  layers: readonly LayerKind[];
  profile: string | null;
  tab: string;
  query: string;
  facets: SearchFacets;
  viewpoint: string | null;
  workspace: string | null;
  showValues: boolean;
  /** Preserve other screens' parameters (e.g. lineage direction and comparison IDs). */
  extra: readonly [string, string][];
}
export const DEFAULT_ROUTE: ExplorerRoute = {
  screen: "concept", nodeId: null, view: "graph", hops: 1, layers: LAYERS, profile: null,
  tab: "overview", query: "", facets: {}, viewpoint: null, workspace: null, showValues: false, extra: []
};
const knownParams = new Set(["view", "hops", "layers", "profile", "tab", "q", "viewpoint", "workspace",
  "values", ...FACETS.map(f => `facet.${f}`)]);

export function parseExplorerRoute(path: string): ExplorerRoute {
  const { pathname, search } = parsePath(path);
  const [, segment, encodedId] = (pathname ?? "").split("/");
  const screen = SCREENS.find(s => s === segment) ?? "concept";
  let nodeId: string | null = null;
  if (encodedId) {
    try { nodeId = decodeURIComponent(encodedId); } catch { /* malformed pasted URI */ }
  }
  const p = new URLSearchParams(search);
  const facets: SearchFacets = {};
  for (const name of FACETS) {
    const values = p.getAll(`facet.${name}`);
    if (values.length) facets[name] = values;
  }
  const hops = Number(p.get("hops")), view = p.get("view");
  return {
    screen, nodeId, hops: hops === 2 || hops === 3 ? hops : 1,
    view: view === "split" || view === "table" ? view : "graph",
    layers: p.has("layers") ? p.get("layers")!.split(",").filter((s): s is LayerKind =>
      LAYERS.some(l => l === s)) : LAYERS,
    profile: p.get("profile"), tab: p.get("tab") || "overview", query: p.get("q") ?? "", facets,
    viewpoint: p.get("viewpoint"), workspace: p.get("workspace"), showValues: p.get("values") === "1",
    extra: [...p].filter(([key]) => !knownParams.has(key))
  };
}
export function explorerPath(route: ExplorerRoute): string {
  const p = new URLSearchParams();
  p.set("hops", String(route.hops)); p.set("view", route.view); p.set("tab", route.tab);
  p.set("layers", route.layers.join(","));
  if (route.profile) p.set("profile", route.profile);
  if (route.query) p.set("q", route.query);
  if (route.viewpoint) p.set("viewpoint", route.viewpoint);
  if (route.workspace) p.set("workspace", route.workspace);
  if (route.showValues) p.set("values", "1");
  for (const name of FACETS) {
    const values = route.facets[name];
    if (values) for (const v of typeof values === "string" ? [values] : values) p.append(`facet.${name}`, v);
  }
  for (const [k,v] of route.extra) if (!knownParams.has(k)) p.append(k,v);
  const page = route.screen === "concept" && !route.nodeId ? "concepts" : route.screen;
  return `/${page}${route.nodeId ? `/${encodeURIComponent(route.nodeId)}` : ""}?${p}`;
}

export interface Point { x: number; y: number }
export interface Camera { zoom: number; pan: Point }
interface Breadcrumb { nodeId: string; index: number }
interface Entry {
  camera: Camera | null;
  expandedIds: string[];
  breadcrumbs: Breadcrumb[];
  revealSelection?: boolean;
}
export interface ExplorerNavigation {
  route: ExplorerRoute;
  entryKey: string;
  expandedIds: readonly string[];
  breadcrumbs: readonly Breadcrumb[];
  readCamera(): Camera | null;
  saveCamera(camera: Camera): void;
  /** Reveal a newly selected, off-screen node once; never recenter on history traversal. */
  consumeReveal(): boolean;
  setExpanded(ids: string[]): void;
  updateRoute(patch: Partial<ExplorerRoute>, replace?: boolean): void;
  openNode(id: string): void;
  goToCrumb(crumb: Breadcrumb): void;
  href(patch?: Partial<ExplorerRoute>): string;
}

/** Create once for the owning shell. Hash routing works on file-like static hosts;
 * a direct pathname route uses history routing (or configure an explicit basename).
 * Camera writes do not rerender React or produce browser history spam. */
export function createExplorerNavigation(win: Window, options: { hash?: boolean; basename?: string } = {}) {
  const basename = options.basename ?? "/";
  const hash = options.hash ?? (win.location.hash.startsWith("#/") ||
    !/^\/(?:concepts?|domains|business-lineage|mappings|derivations|profiles|vocabularies|diagnostics|compare|converters)(?:\/|$)/
      .test(win.location.pathname.slice(basename === "/" ? 0 : basename.length)));
  if (!win.history.state?.key) {
    win.history.replaceState({ ...win.history.state, key: crypto.randomUUID() }, "");
  }
  const router = (hash ? createHashRouter : createBrowserRouter)([{ path: "*", element: null }],
    { window: win, basename: hash ? "/" : basename });
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let snapshot: ExplorerNavigation;
  function refresh() {
    const location = router.state.location;
    const path = !hash && basename !== "/" ? location.pathname.slice(basename.length) : location.pathname;
    const route = parseExplorerRoute(path + location.search);
    const key = location.key;
    const entry = entries.get(key) ?? (location.state as { graphEntry?: Entry } | null)?.graphEntry ??
      { camera: null, expandedIds: [], breadcrumbs: [] };
    entries.set(key, entry);
    if (entries.size > 100) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
    function updateRoute(patch: Partial<ExplorerRoute>, replace = false) {
      // A late worker result or React effect from a departed entry must not replace the entry restored by Back.
      if (win.history.state?.key !== key) return;
      const next = { ...route, ...patch };
      if (explorerPath(next) === explorerPath(route) && path !== "/") return;
      const switchedWorkspace = next.workspace !== route.workspace;
      const conceptMap = (r:ExplorerRoute) => r.screen === "concept" && !r.nodeId && !r.viewpoint;
      const startMap = conceptMap(next);
      const switchLineage = (next.screen === "business-lineage") !== (route.screen === "business-lineage");
      const resetScene = switchedWorkspace || startMap !== conceptMap(route) || switchLineage;
      const breadcrumbs = switchedWorkspace || startMap ? [] : [...entry.breadcrumbs];
      if (!replace && !switchedWorkspace && !startMap && route.nodeId && route.nodeId !== next.nodeId) {
        breadcrumbs.push({ nodeId: route.nodeId, index: Number(win.history.state?.idx ?? 0) });
      }
      const graphEntry: Entry = { camera: resetScene ? null : entry.camera,
        expandedIds: resetScene ? [] : [...entry.expandedIds], breadcrumbs,
        revealSelection: next.nodeId !== route.nodeId };
      void router.navigate(explorerPath(next), { replace, state: { graphEntry }, preventScrollReset: true });
    }
    snapshot = {
      route, entryKey: key, expandedIds: entry.expandedIds, breadcrumbs: entry.breadcrumbs,
      readCamera: () => entry.camera,
      saveCamera: camera => { entry.camera = { zoom: camera.zoom, pan: { ...camera.pan } }; },
      consumeReveal: () => { const reveal = !!entry.revealSelection; entry.revealSelection = false; return reveal; },
      setExpanded: ids => { entry.expandedIds = [...new Set(ids)]; refresh(); },
      openNode: id => updateRoute({ nodeId: id, screen: "concept", tab:"overview" }),
      updateRoute,
      goToCrumb: crumb => { void router.navigate(crumb.index - Number(win.history.state?.idx ?? 0)); },
      href: (patch = {}) => {
        const url = new URL(win.location.href);
        const nextPath = explorerPath({ ...route, ...patch });
        if (hash) url.hash = nextPath;
        else { const target = new URL(basename.replace(/\/$/, "") + nextPath, url.origin);
          url.pathname = target.pathname; url.search = target.search; url.hash = ""; }
        return url.href;
      }
    };
    for (const listener of listeners) listener();
  }
  refresh();
  const unsubscribe = router.subscribe(refresh);
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    dispose: () => { unsubscribe(); listeners.clear(); entries.clear(); router.dispose(); }
  };
}
let browserNavigation: ReturnType<typeof createExplorerNavigation> | undefined;
export function useExplorerNavigation(): ExplorerNavigation {
  browserNavigation ??= createExplorerNavigation(window, { basename: import.meta.env.BASE_URL });
  return useSyncExternalStore(browserNavigation.subscribe, browserNavigation.getSnapshot);
}
