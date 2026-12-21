/**
 * Cytoscape Semantic Theme & Class Helper (`spec/08-ui-design-system-and-graph-workbench.md`)
 *
 * Replaces monotone `#f2f7fa` boxes in `graph-canvas.tsx` with:
 *   - Circular nodes with kind captions and distinctive borders across layers (`ADR-004`)
 *   - 8 deterministic domain accent colors (`domain-0` .. `domain-7`, inspired by Microsoft Ontology Playground)
 *   - High-contrast `#d946ef` / `#e879f9` hovered & selected edge spotlight (inspired by `datacontract-editor`)
 *   - `.is-dimmed`, `.is-neighbor`, `.is-path-node`, `.is-path-edge` classes for 1-hop spotlight & Path Finder
 */
import type { StylesheetJson } from "cytoscape";
import type { LayerKind, ProjectedNode } from "@denotia/core";

export type CanvasThemeMode = "dark" | "light";

export interface DomainSwatch {
  readonly index: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly className: `domain-${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7}`;
  readonly borderDark: string;
  readonly fillDark: string;
  readonly borderLight: string;
  readonly fillLight: string;
}

export const DOMAIN_PALETTE: readonly DomainSwatch[] = [
  { index: 0, className: "domain-0", borderDark: "#38bdf8", fillDark: "#0c2d48", borderLight: "#0284c7", fillLight: "#f0f9ff" },
  { index: 1, className: "domain-1", borderDark: "#34d399", fillDark: "#063729", borderLight: "#059669", fillLight: "#ecfdf5" },
  { index: 2, className: "domain-2", borderDark: "#fbbf24", fillDark: "#3b2806", borderLight: "#d97706", fillLight: "#fffbeb" },
  { index: 3, className: "domain-3", borderDark: "#a78bfa", fillDark: "#271745", borderLight: "#7c3aed", fillLight: "#f5f3ff" },
  { index: 4, className: "domain-4", borderDark: "#fb7185", fillDark: "#3f1221", borderLight: "#e11d48", fillLight: "#fff1f2" },
  { index: 5, className: "domain-5", borderDark: "#2dd4bf", fillDark: "#083632", borderLight: "#0d9488", fillLight: "#f0fdfa" },
  { index: 6, className: "domain-6", borderDark: "#60a5fa", fillDark: "#102549", borderLight: "#2563eb", fillLight: "#eff6ff" },
  { index: 7, className: "domain-7", borderDark: "#f472b6", fillDark: "#3d1430", borderLight: "#db2777", fillLight: "#fdf2f8" }
] as const;

/**
 * Deterministic FNV-1a hash mapping any `domainId` / namespace string to one of 8 palette slots.
 */
export function resolveDomainSwatch(domainKey: string | null | undefined): DomainSwatch {
  if (!domainKey) return DOMAIN_PALETTE[0]!;
  let hash = 0x811c9dc5;
  for (let i = 0; i < domainKey.length; i++) {
    hash ^= domainKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const slot = (hash >>> 0) % DOMAIN_PALETTE.length;
  return DOMAIN_PALETTE[slot] ?? DOMAIN_PALETTE[0]!;
}

export interface ElementKindSwatch {
  readonly key: "entity" | "connector" | "value" | "builtin" | "dataset" | "physical" | "metric" | "companion";
  readonly label: string;
  readonly darkFill: string;
  readonly darkBorder: string;
  readonly lightFill: string;
  readonly lightBorder: string;
}

export const ELEMENT_KIND_SWATCHES: readonly ElementKindSwatch[] = [
  { key: "entity", label: "Concept (Entity)", darkFill: "#0c4a6e", darkBorder: "#38bdf8", lightFill: "#e0f2fe", lightBorder: "#0284c7" },
  { key: "connector", label: "Relationship", darkFill: "#3b0764", darkBorder: "#c084fc", lightFill: "#f3e8ff", lightBorder: "#9333ea" },
  { key: "value", label: "Value Type", darkFill: "#134e4a", darkBorder: "#2dd4bf", lightFill: "#ccfbf1", lightBorder: "#0d9488" },
  { key: "builtin", label: "Built-In Type", darkFill: "#1e293b", darkBorder: "#94a3b8", lightFill: "#e2e8f0", lightBorder: "#475569" },
  { key: "dataset", label: "Logical Dataset / Field", darkFill: "#064e3b", darkBorder: "#34d399", lightFill: "#d1fae5", lightBorder: "#059669" },
  { key: "physical", label: "Physical Source", darkFill: "#78350f", darkBorder: "#fbbf24", lightFill: "#fef3c7", lightBorder: "#d97706" },
  { key: "metric", label: "Metric / Derivation", darkFill: "#881337", darkBorder: "#fb7185", lightFill: "#ffe4e6", lightBorder: "#e11d48" },
  { key: "companion", label: "Governance / Companion", darkFill: "#312e81", darkBorder: "#818cf8", lightFill: "#e0e7ff", lightBorder: "#4f46e5" }
] as const;

export function resolveNodeVisualColor(
  node: Pick<ProjectedNode, "id" | "kind" | "layer" | "conceptType" | "qualifiedName">,
  domainKey?: string | null,
  mode: CanvasThemeMode = "dark"
): string {
  const dark = mode === "dark";
  if (node.kind === "ontology_relationship") return dark ? "#c084fc" : "#9333ea";
  if (node.conceptType === "BuiltIn") return dark ? "#94a3b8" : "#475569";
  if (node.conceptType === "ValueType") return dark ? "#2dd4bf" : "#0d9488";
  if (node.kind === "concept") {
    const swatch = resolveDomainSwatch(domainKey && domainKey.length > 0 ? domainKey : (node.qualifiedName ?? node.id));
    return dark ? swatch.borderDark : swatch.borderLight;
  }
  if (node.kind === "dataset" || node.kind === "field" || node.kind === "ontology_mapping" || node.kind === "concept_mapping") {
    return dark ? "#34d399" : "#059669";
  }
  if (node.kind === "physical_relation") return dark ? "#fbbf24" : "#d97706";
  if (node.kind === "metric" || node.kind === "descriptive_derivation") return dark ? "#fb7185" : "#e11d48";
  return dark ? "#818cf8" : "#4f46e5";
}

/**
 * Computes the space-delimited Cytoscape class list for a `ProjectedNode`.
 */
export function nodeCytoscapeClasses(
  node: ProjectedNode,
  options: {
    readonly isActive: boolean;
    readonly domainKey?: string | null;
  }
): string {
  const classes: string[] = [`layer-${node.layer}`, `kind-${node.kind}`];
  if (options.isActive) classes.push("active");

  if (node.kind === "ontology_relationship") {
    classes.push("connector");
  } else if (node.conceptType === "BuiltIn") {
    classes.push("value", "builtin");
  } else if (node.conceptType === "ValueType") {
    classes.push("value");
  } else if (node.kind === "concept") {
    const colorKey = options.domainKey && options.domainKey.length > 0
      ? options.domainKey
      : (node.qualifiedName ?? node.id);
    classes.push("entity", resolveDomainSwatch(colorKey).className);
  } else if (node.kind === "dataset" || node.kind === "field" || node.kind === "ontology_mapping" || node.kind === "concept_mapping") {
    classes.push("dataset");
  } else if (node.kind === "metric" || node.kind === "descriptive_derivation") {
    classes.push("metric");
  } else if (node.kind === "physical_relation") {
    classes.push("physical");
  } else if (node.layer === "companion" || node.kind === "domain") {
    classes.push("companion", resolveDomainSwatch(node.qualifiedName ?? node.id).className);
  }

  return classes.join(" ");
}

const LAYER_STROKES: Record<LayerKind, { darkBg: string; darkBorder: string; lightBg: string; lightBorder: string }> = {
  ontological: { darkBg: "#0f2742", darkBorder: "#38bdf8", lightBg: "#f0f9ff", lightBorder: "#0284c7" },
  logical:     { darkBg: "#092e24", darkBorder: "#34d399", lightBg: "#ecfdf5", lightBorder: "#059669" },
  physical:    { darkBg: "#362407", darkBorder: "#fbbf24", lightBg: "#fffbeb", lightBorder: "#d97706" },
  companion:   { darkBg: "#251842", darkBorder: "#a78bfa", lightBg: "#f5f3ff", lightBorder: "#7c3aed" }
};

/**
 * Builds the complete Cytoscape stylesheet for either `"dark"` (Ontology-Playground style spatial stage)
 * or `"light"` (`datacontract-editor` style crisp diagram canvas).
 */
export function createCytoscapeStylesheet(mode: CanvasThemeMode = "dark"): StylesheetJson {
  const dark = mode === "dark";
  const fg = dark ? "#f8fafc" : "#0f172a";
  const edgeLine = dark ? "#64748b" : "#64748b";
  const edgeLabelBg = dark ? "#0f172a" : "#ffffff";
  const edgeLabelFg = dark ? "#e2e8f0" : "#1e293b";
  const selectedAccent = dark ? "#e879f9" : "#c026d3";
  const pathAccent = "#f59e0b";

  const rules: StylesheetJson = [
    {
      selector: "node",
      style: {
        label: "data(caption)",
        shape: "ellipse",
        width: 42,
        height: 42,
        "background-color": dark ? "#1e293b" : "#f8fafc",
        "border-color": dark ? "#475569" : "#334155",
        "border-width": 2,
        color: fg,
        "font-family": "Segoe UI, sans-serif",
        "font-size": 13,
        "font-weight": 600,
        "text-valign": "bottom",
        "text-margin-y": 6,
        "text-outline-width": 2,
        "text-outline-color": edgeLabelBg,
        "text-halign": "center",
        "text-wrap": "wrap",
        "text-max-width": "148px"
      }
    },
    // Layer defaults (`ADR-004`)
    ...(Object.entries(LAYER_STROKES) as [LayerKind, (typeof LAYER_STROKES)[LayerKind]][]).map(([layer, colors]) => ({
      selector: `node.layer-${layer}`,
      style: {
        "background-color": dark ? colors.darkBg : colors.lightBg,
        "border-color": dark ? colors.darkBorder : colors.lightBorder
      }
    })),
    ...DOMAIN_PALETTE.map((swatch) => ({
      selector: `node.entity.${swatch.className}, node.kind-domain.${swatch.className}`,
      style: {
        "background-color": dark ? swatch.fillDark : swatch.fillLight,
        "border-color": dark ? swatch.borderDark : swatch.borderLight,
        "border-width": 3
      }
    })),
    {
      selector: "node.value",
      style: {
        height: 26,
        width: 26,
        "background-color": dark ? "#134e4a" : "#ccfbf1",
        "border-color": dark ? "#2dd4bf" : "#0d9488",
        "border-style": "dashed",
        "border-width": 2,
        "font-size": 11.5
      }
    },
    {
      selector: "node.builtin",
      style: {
        "background-color": dark ? "#1e293b" : "#e2e8f0",
        "border-color": dark ? "#94a3b8" : "#475569",
        "border-style": "dashed"
      }
    },
    {
      selector: "node.connector",
      style: {
        shape: "diamond",
        width: 32,
        height: 32,
        "background-color": dark ? "#3b0764" : "#f3e8ff",
        "border-color": dark ? "#c084fc" : "#9333ea",
        "border-width": 2.5
      }
    },
    {
      selector: "node.dataset",
      style: {
        shape: "round-rectangle",
        width: 44,
        height: 34,
        "background-color": dark ? "#064e3b" : "#d1fae5",
        "border-color": dark ? "#34d399" : "#059669",
        "border-width": 2.5
      }
    },
    {
      selector: "node.physical",
      style: {
        shape: "round-rectangle",
        width: 44,
        height: 34,
        "background-color": dark ? "#78350f" : "#fef3c7",
        "border-color": dark ? "#fbbf24" : "#d97706",
        "border-width": 2.5
      }
    },
    {
      selector: "node.metric",
      style: {
        shape: "hexagon",
        width: 40,
        height: 40,
        "background-color": dark ? "#881337" : "#ffe4e6",
        "border-color": dark ? "#fb7185" : "#e11d48",
        "border-width": 2.5
      }
    },
    {
      selector: "node.companion",
      style: {
        "background-color": dark ? "#312e81" : "#e0e7ff",
        "border-color": dark ? "#818cf8" : "#4f46e5",
        "border-width": 2.5
      }
    },
    // Active / Selected Anchor Node
    {
      selector: "node.active",
      style: {
        width: 58,
        height: 58,
        "border-width": 4,
        "border-color": selectedAccent
      }
    },
    // Hover & Path Finder States
    {
      selector: "node.is-hovered",
      style: {
        "border-width": 3.5,
        "border-color": selectedAccent
      }
    },
    {
      selector: "node.is-path-node",
      style: {
        "border-width": 4,
        "border-color": pathAccent
      }
    },
    {
      selector: "node.is-dimmed",
      style: {
        opacity: 0.2
      }
    },
    {
      selector: "node.is-domain-dimmed",
      style: {
        opacity: 0.2
      }
    },
    // Base Directed Edges
    {
      selector: "edge",
      style: {
        width: 1.5,
        label: "data(caption)",
        color: edgeLabelFg,
        "font-size": 11,
        "line-color": edgeLine,
        "target-arrow-shape": "triangle",
        "target-arrow-color": edgeLine,
        "curve-style": "bezier",
        "text-background-color": edgeLabelBg,
        "text-background-opacity": 0.9,
        "text-background-padding": "3px",
        "text-wrap": "wrap",
        "text-max-width": "152px"
      }
    },
    // Semantic Edge Type Color Coding
    {
      selector: "edge.edge-EXTENDS",
      style: {
        "line-style": "dashed",
        "line-color": dark ? "#818cf8" : "#4f46e5",
        "target-arrow-color": dark ? "#818cf8" : "#4f46e5",
        "target-arrow-fill": "hollow"
      }
    },
    {
      selector: "edge.edge-IDENTIFIED_BY",
      style: {
        "line-color": dark ? "#fbbf24" : "#d97706",
        "target-arrow-color": dark ? "#fbbf24" : "#d97706",
        width: 2
      }
    },
    {
      selector: "edge.edge-MAPS_TO, edge.edge-BINDS_TO",
      style: {
        "line-style": "dashed",
        "line-color": dark ? "#34d399" : "#059669",
        "target-arrow-color": dark ? "#34d399" : "#059669"
      }
    },
    {
      selector: "edge.edge-DERIVES_FROM",
      style: {
        "line-color": dark ? "#fb7185" : "#e11d48",
        "target-arrow-color": dark ? "#fb7185" : "#e11d48"
      }
    },
    // Curated Viewpoint Pinned Waypoint Edges
    {
      selector: "edge.routed",
      style: {
        "curve-style": "segments",
        "edge-distances": "node-position",
        "segment-weights": "data(weights)",
        "segment-distances": "data(distances)"
      }
    },
    // Selected / Hovered Edge Spotlight (`datacontract-editor` fuchsia highlight)
    {
      selector: "edge.is-highlighted-edge, edge.is-selected-edge",
      style: {
        width: 3,
        "line-color": selectedAccent,
        "target-arrow-color": selectedAccent,
        "z-index": 20
      }
    },
    // Shortest Path Finder Chain Highlight
    {
      selector: "edge.is-path-edge",
      style: {
        width: 3.5,
        "line-color": pathAccent,
        "target-arrow-color": pathAccent,
        "z-index": 25
      }
    },
    {
      selector: "edge.is-dimmed",
      style: {
        opacity: 0.16
      }
    }
  ];

  return rules;
}
