import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode
} from "react";
import {
  formatProvenanceLabel,
  compareConcepts,
  GraphLookup,
  projectBusinessLineageSteps,
  type CanonicalGraph,
  type CanonicalNode,
  type ProjectionResult,
  type CompanionEnrichment,
  type DerivationLineageDirection,
  type SearchFacets,
  type SearchResultItem,
  type WorkspaceFileInput
} from "@denotia/core";
import { exportAgentContextBundle } from "@denotia/converters-local";
import { WorkspaceReport, downloadArtifact } from "./workspace-report.js";
export { downloadArtifact } from "./workspace-report.js";
import { TechnicalDetail } from "./technical-detail.js";
import { SearchPalette } from "./search-palette.js";
import { ConceptDetail, CompanionPanel, type CompanionSection } from "./companion-panel.js";
import { ComparisonPanel } from "./comparison-panel.js";
import type { ConverterPanelProps } from "./converter-panel.js";
import { DescriptionEvidence, type ReadSourceSpan } from "./description-evidence.js";
import { QualifiedText } from "./qualified-text.js";
import { serializeCanonicalNodeIR } from "./canonical-ir.js";
import { SourceDisclosure, sourceDisclosureKey } from "./source-disclosure.js";
import type { SourceExcerptRequest } from "./source-disclosure.js";
import { readLocalStorage, readSessionStorage, writeLocalStorage, writeSessionStorage } from "./safe-storage.js";
import { Icon } from "./icons.js";
export { Icon, type IconName } from "./icons.js";
import { OnboardingTour, ONBOARDING_STEPS, ONBOARDING_STORAGE_KEY } from "./onboarding-tour.js";
import { resolveNodeVisualColor } from "./styles/cytoscape-theme.js";
export { useExplorerWorkspace } from "./explorer-workspace.js";
export type { ExplorerWorkspaceClient, ActiveExplorerWorkspace } from "./explorer-workspace.js";
const LazyConverterPanel = lazy(async () => {
  const module = await import("./converter-panel.js");
  return { default: module.ConverterPanel };
});
const LazyGraphStage = lazy(async () => {
  const module = await import("./graph-stage.js");
  return { default: module.GraphStage };
});

export function ConverterPanel(props: ConverterPanelProps): ReactElement {
  return (
    <Suspense fallback={<p role="status">Loading local converters…</p>}>
      <LazyConverterPanel {...props} />
    </Suspense>
  );
}

export type { ConverterPanelProps };
export { ComparisonPanel, type ComparisonPanelProps } from "./comparison-panel.js";
import { useExplorerNavigation } from "./navigation.js";
export { useExplorerNavigation } from "./navigation.js";
import { getConceptRelationshipGroups, tokenizeVerbalization } from "./relationship-inspector.js";
import "./styles/design-tokens.css";
import "./styles/workbench-shell.css";

export interface SampleWorkspaceOption {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly files: readonly WorkspaceFileInput[];
}

export type { SourceExcerptRequest } from "./source-disclosure.js";

export interface ExplorerShellProps {
  readonly samples: readonly SampleWorkspaceOption[];
  /** Use a graph prepared by the host (for example, a Phase 1 worker). */
  readonly canonicalGraph: CanonicalGraph;
  readonly companionEvidence: CompanionEnrichment;
  /** Load an excerpt when the graph document does not retain exactText. */
  readonly onRequestSourceExcerpt?: (
    request: SourceExcerptRequest
  ) => Promise<string | null>;
  readonly onSearch: (query: string, limit: number, facets?: SearchFacets) => Promise<SearchResultItem[]>;
  readonly onImportComparison: (files: File[]) => Promise<CanonicalGraph>;
  readonly onReadSourceSpan: ReadSourceSpan;
  readonly onRequestProjection: (options: {
    viewType: WorkspaceProjectionKind | "concept_overview";
    anchorNodeId: string | null;
    hops: number;
    includeValueTypes: boolean;
    direction?: DerivationLineageDirection;
  }) => Promise<ProjectionResult>;
  readonly externalWorkspaceLabel?: string;
  readonly activeSampleId: string;
  readonly onSelectSample?: (sampleId: string) => void;
  readonly workspaceBusy?: boolean;
  /** Optional back/home link rendered at the start of the topbar (for example `<- Back` to website). */
  readonly backLink?: { readonly href: string; readonly label?: string } | null | undefined;
  /** Host-provided workspace/import controls rendered inside the Left Menu Workspace section. */
  readonly sidebarActions?: ReactNode;
  /** Host-provided status badges or quick actions rendered at the right of the topbar. */
  readonly topbarActions?: ReactNode;
  readonly embedMode?: boolean | undefined;
  readonly externalComparisonGraph?: CanonicalGraph | null | undefined;
  readonly externalComparisonLabel?: string | undefined;
  readonly comparisonControls?: ReactNode;
  readonly converterExtension?: ReactNode;
}

type WorkspaceProjectionKind =
  | "concept_neighborhood"
  | "domain_map"
  | "three_layer_mapping"
  | "derivation_lineage";

function ConceptButton({
  graph,
  conceptId,
  onNavigate,
  children
}: {
  readonly graph: CanonicalGraph;
  readonly conceptId: string;
  readonly onNavigate: (conceptId: string) => void;
  readonly children: ReactNode;
}): ReactElement | null {
  const concept = GraphLookup.for(graph).nodes.get(conceptId);
  if (!concept) return null;
  return (
    <button
      type="button"
      className="ose-link-btn"
      data-concept-id={conceptId}
      onClick={() => onNavigate(conceptId)}
    >
      {children}
    </button>
  );
}

function RelationshipCard({
  graph,
  relationship,
  participationLabel,
  onNavigate,
  onRequestSourceExcerpt
}: {
  readonly graph: CanonicalGraph;
  readonly relationship: CanonicalNode;
  readonly participationLabel: string;
  readonly onNavigate: (conceptId: string) => void;
  readonly onRequestSourceExcerpt?: ExplorerShellProps["onRequestSourceExcerpt"];
}): ReactElement {
  const roles = [...(relationship.roles ?? [])].sort((a, b) => a.position - b.position);
  const arity =
    typeof relationship.attributes?.["arity"] === "number"
      ? relationship.attributes["arity"]
      : roles.length;
  const multiplicity =
    relationship.multiplicity ?? "Unconstrained set semantics (null; many-to-many)";

  return (
    <article className="ose-relationship-card">
      <h4>{relationship.label}</h4>
      <p>
        <strong>{participationLabel}:</strong>{" "}
        {arity === 1 ? "Unary flag relationship" : arity === 2 ? "Binary relationship" : `${arity}-ary relationship`}
        {" · "}
        <strong>Multiplicity:</strong> {multiplicity}
      </p>
      <p>
        <strong>Ordered roles:</strong>
      </p>
      <ol>
        {roles.map((role) => {
          const roleConcept = GraphLookup.for(graph).nodes.get(role.conceptId);
          const roleLabel = role.roleName
            ? `Role ${role.position} [${role.roleName}]`
            : `Role ${role.position}`;
          return (
            <li key={`${relationship.id}:${role.position}`}>
              {roleLabel}:{" "}
              <ConceptButton
                graph={graph}
                conceptId={role.conceptId}
                onNavigate={onNavigate}
              >
                {roleConcept?.label ?? role.conceptId}
              </ConceptButton>
              {role.implicitFirstRole ? " (implicit first role)" : ""}
            </li>
          );
        })}
      </ol>
      {relationship.verbalizes && relationship.verbalizes.length > 0 && (
        <div>
          <strong>Verbalizations:</strong>
          <ul>
            {relationship.verbalizes.map((verbalization, index) => (
              <li key={`${relationship.id}:verbalization:${index}`}>
                {tokenizeVerbalization(verbalization, relationship, graph).map((part, partIndex) =>
                  part.type === "concept" ? (
                    <ConceptButton
                      key={`${part.value}:${partIndex}`}
                      graph={graph}
                      conceptId={part.conceptId}
                      onNavigate={onNavigate}
                    >
                      {part.value}
                    </ConceptButton>
                  ) : (
                    <span key={`${part.value}:${partIndex}`}>{part.value}</span>
                  )
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <SourceDisclosure
        key={sourceDisclosureKey(graph, relationship)}
        graph={graph}
        provenance={relationship.provenance}
        onRequestSourceExcerpt={onRequestSourceExcerpt}
      />
    </article>
  );
}

export function ExplorerWorkbenchShell({
  samples,
  canonicalGraph: graph,
  companionEvidence,
  onRequestSourceExcerpt,
  onSearch,
  onImportComparison,
  onReadSourceSpan,
  onRequestProjection,
  externalWorkspaceLabel,
  activeSampleId: selectedSampleId,
  onSelectSample,
  workspaceBusy = false,
  backLink,
  sidebarActions,
  topbarActions,
  embedMode = false,
  externalComparisonGraph,
  externalComparisonLabel,
  comparisonControls,
  converterExtension
}: ExplorerShellProps): ReactElement {
  const nav = useExplorerNavigation();
  const {route} = nav;
  const projectionKind: WorkspaceProjectionKind = route.screen === "domains" ? "domain_map" : route.screen === "mappings" ? "three_layer_mapping" : route.screen === "derivations" || route.screen === "business-lineage" ? "derivation_lineage" : "concept_neighborhood";
  const inspectorMode = route.tab === "ir" ? "ir" : "definition";
  const selectedNodeId = route.nodeId;
  const isMap = route.screen === "concept" && !selectedNodeId && !route.viewpoint;
  const requestKind = isMap ? "concept_overview" : projectionKind;
  const openMap = () => nav.updateRoute({screen:"concept",nodeId:null,viewpoint:null,tab:"overview",hops:1,showValues:false});
  const setInspectorMode = (tab: string) => nav.updateRoute({tab}, true);
  const isCompanion = route.screen === "profiles" || route.screen === "vocabularies";
  const isComparison = route.screen === "compare";
  const isConverter = route.screen === "converters";
  const isBusiness = route.screen === "business-lineage";
  const params = new URLSearchParams([...route.extra]);
  const dir = params.get("direction");
  const direction = dir === "upstream" || dir === "downstream" ? dir : "both";
  const sectionName = params.get("section");
  const sections: CompanionSection[] = ["profiles","vocabularies-glossary","rules","standards","reference-data","gaps"];
  const section = sections.find(s => s === sectionName) ?? (route.screen === "profiles" ? "profiles" : "vocabularies-glossary");
  const setParam = (key: string, value: string) => {
    params.set(key,value);
    nav.updateRoute({extra:[...params]});
  };
  const [includeInherited, setIncludeInherited] = useState(false);
  const [inspectorWidth,setInspectorWidth] = useState(()=>{
    const stored=Number(readSessionStorage("ose:inspector-width"));
    return Number.isFinite(stored) && stored>=320 && stored<=680 ? stored : 420;
  });
  const inspectorWidthRef = useRef(inspectorWidth);
  // Screens without a graph stage still honour the theme chosen from the canvas HUD.
  useEffect(()=>{document.documentElement.dataset.theme=readSessionStorage("ose:canvas-theme")==="light" ? "light" : "dark";},[]);
  const [inspectorCollapsed,setInspectorCollapsed] = useState(()=>window.matchMedia("(max-width: 1023px)").matches);
  const inspectorTab = route.tab;
  const [railExpanded,setRailExpanded] = useState(()=>
    !window.matchMedia("(max-width: 1023px)").matches && readSessionStorage("ose:rail-expanded") !== "false"
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(() => !embedMode && readLocalStorage(ONBOARDING_STORAGE_KEY) !== "1");
  const [tourStep, setTourStep] = useState(0);

  const toggleRail = () => {
    const next = !railExpanded;
    setRailExpanded(next);
    writeSessionStorage("ose:rail-expanded", String(next));
  };
  const dismissTour = () => {
    setTourOpen(false);
    writeLocalStorage(ONBOARDING_STORAGE_KEY, "1");
  };
  const startTour = () => {
    setTourStep(0);
    setTourOpen(true);
  };

  function maxInspectorForViewport(): number {
    const railPx = railExpanded ? 256 : 56;
    const available = typeof window !== "undefined" ? window.innerWidth - railPx - 480 : 680;
    return Math.min(680, Math.max(320, available));
  }

  function resizeInspector(width:number, persist=true) {
    const next=Math.max(320,Math.min(maxInspectorForViewport(),width));
    setInspectorWidth(next);
    inspectorWidthRef.current=next;
    if (persist) writeSessionStorage("ose:inspector-width",String(next));
  }

  const [workerProjection, setWorkerProjection] = useState<ProjectionResult | null>(null);
  const [projectionError, setProjectionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setProjectionError(null);
    void onRequestProjection({
      viewType: requestKind,
      anchorNodeId: selectedNodeId,
      hops: route.hops,
      includeValueTypes: route.showValues,
      ...(projectionKind === "derivation_lineage" ? {direction} : {})
    }).then(
      (result) => {
        if (active) setWorkerProjection(result);
      },
      (error: unknown) => {
        if (active) {
          setProjectionError(error instanceof Error ? error.message : String(error));
        }
      }
    );
    return () => {
      active = false;
    };
  }, [graph, onRequestProjection, requestKind, projectionKind, selectedNodeId, route.hops, route.showValues, direction]);

  const projection = workerProjection ?? {viewType: projectionKind, anchorNodeId:null, nodes:[], edges:[], tableRows:[], truncated:false, totalMatchingNodes:0, warnings:[]};

  const graphLookup = useMemo(() => GraphLookup.for(graph), [graph]);
  const activeNode = useMemo(() => {
    const targetId = selectedNodeId ?? (isMap ? null : projection.anchorNodeId);
    return targetId ? graphLookup.nodes.get(targetId) ?? null : null;
  }, [graphLookup, selectedNodeId, isMap, projection.anchorNodeId]);
  const canonicalIR = useMemo(
    () => activeNode ? serializeCanonicalNodeIR(graphLookup, activeNode) : "",
    [graphLookup, activeNode]
  );
  const businessSteps = useMemo(() => isBusiness && activeNode ? projectBusinessLineageSteps(graph,activeNode.id) : [], [graph,isBusiness,activeNode]);

  const [showIndex, setShowIndex] = useState(false);
  const agentBundle = useMemo(() => showIndex ? exportAgentContextBundle(graph) : null, [graph, showIndex]);

  const relationshipGroups = useMemo(
    () =>
      activeNode?.kind === "concept"
        ? getConceptRelationshipGroups(graph, activeNode.id)
        : { declared: [], incoming: [], inherited: [] },
    [graph, activeNode]
  );
  const mappings = useMemo(() => inspectorTab==="mappings" && activeNode?.kind==="concept" ?
    compareConcepts(graph,[activeNode.id]).rows.find(r=>r.aspect==="mappings")?.cells[0]?.entries ?? [] : [],
  [graph,activeNode,inspectorTab]);

  const navigateToConcept = (conceptId: string): void => {
    const node = GraphLookup.for(graph).nodes.get(conceptId);
    const dest:Partial<Record<CanonicalNode["kind"],CompanionSection>> = {
      profile:"profiles", glossary_term:"vocabularies-glossary", vocabulary:"vocabularies-glossary", vocabulary_value:"vocabularies-glossary",
      business_rule:"rules", external_standard:"standards", reference_data_list:"reference-data", semantic_gap:"gaps"
    };
    const targetSection = node && dest[node.kind];
    if (targetSection) nav.updateRoute({screen:targetSection === "vocabularies-glossary" ? "vocabularies" : "profiles", nodeId:conceptId, extra:[["section",targetSection]], query:""});
    else nav.updateRoute({nodeId:conceptId, ...(isCompanion || route.screen==="domains" ? {screen:"concept"} : {}), tab:"overview", query:""});
  };


  const activeNodeColor = activeNode
    ? resolveNodeVisualColor(
        {
          id: activeNode.id,
          kind: activeNode.kind,
          layer: activeNode.layer,
          conceptType: activeNode.conceptType ?? null,
          qualifiedName: activeNode.qualifiedName ?? null
        },
        activeNode.domainId,
        "dark"
      )
    : null;
  const railWidthPx = railExpanded ? 256 : 56;
  const tourFocusId = tourOpen ? ONBOARDING_STEPS[Math.min(ONBOARDING_STEPS.length - 1, tourStep)]?.id : undefined;

  return (
    <div
      className="ose-app ose-workbench-shell"
      data-embed={embedMode ? "true" : undefined}
      data-tour-focus={tourFocusId}
      style={{ ["--ose-current-rail" as string]: `${railWidthPx}px` }}
    >
      <header className="ose-topbar">
        <div className="ose-brand">
          <button
            type="button"
            className="ose-mobile-menu-btn"
            aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            <Icon name="sidebar" size={16} />
          </button>
          {backLink && (
            <a className="ose-back-link" href={backLink.href} data-testid="topbar-back-link">
              {backLink.label ?? "← Back"}
            </a>
          )}
          <h1>Denotia Ontology Explorer</h1>
        </div>

        <SearchPalette graph={graph} query={route.query} facets={route.facets}
          onQueryChange={query => nav.updateRoute({query}, true)}
          onFacetsChange={facets => nav.updateRoute({facets}, true)}
          onSearch={onSearch}
          onSelect={(nodeId, lineage) => lineage ? nav.updateRoute({nodeId,screen:"business-lineage",query:""}) : navigateToConcept(nodeId)}/>

        <div className="ose-topbar-actions">
          {topbarActions}
          {!embedMode && (
            <button
              type="button"
              className="ose-guide-trigger"
              data-testid="open-tour-btn"
              onClick={startTour}
            >
              <Icon name="guide" size={15} />
              <span className="ose-guide-trigger-label">Guide</span>
            </button>
          )}
        </div>
      </header>

      <main
        className="ose-main"
        style={{ gridTemplateColumns: `${railWidthPx}px minmax(0,1fr) 6px ${inspectorCollapsed ? "0px" : `${inspectorWidth}px`}` }}
      >
        <nav
          className="ose-activity-rail"
          aria-label="Primary navigation"
          data-expanded={railExpanded}
          data-mobile-open={mobileMenuOpen ? "true" : undefined}
        >
          <div className="ose-rail-header">
            <span className="ose-rail-title">Navigation</span>
            <button
              type="button"
              className="ose-rail-toggle"
              aria-label={railExpanded ? "Collapse left menu" : "Expand left menu"}
              aria-expanded={railExpanded}
              onClick={toggleRail}
            >
              <Icon name="sidebar" size={16} />
            </button>
          </div>

          <section className="ose-rail-section" aria-label="Workspace">
            <div className="ose-rail-section-title">Workspace</div>
            {!embedMode && (
              <div className="ose-rail-field">
                <label htmlFor="workspace-select" className="ose-label">Workspace</label>
                <select
                  id="workspace-select"
                  data-testid="workspace-select"
                  value={externalWorkspaceLabel ? "__external__" : selectedSampleId}
                  disabled={workspaceBusy}
                  onChange={(e) => {
                    setIncludeInherited(false);
                    onSelectSample?.(e.target.value);
                  }}
                >
                  {externalWorkspaceLabel && (
                    <option value="__external__">{externalWorkspaceLabel}</option>
                  )}
                  {samples.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="ose-rail-field">
              <label htmlFor="profile-select" className="ose-label">Profile</label>
              <select id="profile-select" value={route.profile ?? ""} onChange={e => nav.updateRoute({profile:e.currentTarget.value || null}, true)}>
                <option value="">Global</option>
                {GraphLookup.for(graph).kinds.get("profile")?.map(n => (
                  <option key={n.id} value={n.qualifiedName ?? n.id}>{n.label}</option>
                ))}
              </select>
            </div>
            {sidebarActions && <div className="ose-rail-import-group">{sidebarActions}</div>}
          </section>

          <section className="ose-rail-section" aria-label="Explore">
            <div className="ose-rail-section-title">Explore</div>
            <button type="button" className="ose-rail-btn" title="Concept map" aria-current={route.screen==="concept" ? "page" : undefined}
              onClick={()=>{openMap(); setMobileMenuOpen(false);}}>
              <Icon name="concept" /><span className="ose-rail-label">Concept map</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Overview & Domains" aria-current={route.screen==="domains" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"domains",nodeId:null}); setMobileMenuOpen(false);}}>
              <Icon name="domains" /><span className="ose-rail-label">Overview &amp; Domains</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Mappings & Layers" aria-current={route.screen==="mappings" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"mappings",nodeId:null,viewpoint:null}); setMobileMenuOpen(false);}}>
              <Icon name="mappings" /><span className="ose-rail-label">Mappings &amp; Layers</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Derivations & Metrics" aria-current={route.screen==="derivations" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"derivations",nodeId:activeNode?.id ?? null}); setMobileMenuOpen(false);}}>
              <Icon name="derivations" /><span className="ose-rail-label">Derivations &amp; Metrics</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Business Lineage" aria-current={route.screen==="business-lineage" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"business-lineage",nodeId:activeNode?.id ?? null}); setMobileMenuOpen(false);}}>
              <Icon name="lineage" /><span className="ose-rail-label">Business Lineage</span>
            </button>
          </section>

          <section className="ose-rail-section" aria-label="Governance & Tools">
            <div className="ose-rail-section-title">Governance &amp; Tools</div>
            <button type="button" className="ose-rail-btn" title="Vocabularies & Glossary" aria-current={route.screen==="vocabularies" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"vocabularies",nodeId:null}); setMobileMenuOpen(false);}}>
              <Icon name="vocab" /><span className="ose-rail-label">Vocabularies &amp; Glossary</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Profiles & Rules" aria-current={route.screen==="profiles" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"profiles",nodeId:null}); setMobileMenuOpen(false);}}>
              <Icon name="profiles" /><span className="ose-rail-label">Profiles &amp; Rules</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Swimlanes & Comparison" aria-current={route.screen==="compare" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"compare",nodeId:null}); setMobileMenuOpen(false);}}>
              <Icon name="compare" /><span className="ose-rail-label">Swimlanes &amp; Comparison</span>
            </button>
            <button type="button" className="ose-rail-btn" title="Format Converters" aria-current={route.screen==="converters" ? "page" : undefined}
              onClick={()=>{nav.updateRoute({screen:"converters",nodeId:activeNode?.id ?? null}); setMobileMenuOpen(false);}}>
              <Icon name="converters" /><span className="ose-rail-label">Format Converters</span>
            </button>
          </section>

          <section className="ose-rail-section ose-rail-footer" aria-label="System">
            <div className="ose-rail-section-title">System</div>
            {!embedMode && onRequestSourceExcerpt ? (
              <WorkspaceReport graph={graph} read={onRequestSourceExcerpt}/>
            ) : (
              <span className="ose-badge" data-testid="diagnostics-count">
                {graph.diagnostics.length} diagnostic(s)
              </span>
            )}
            <small className="ose-rail-label ose-muted">Ossie {graph.ossieVersionsDetected.join(", ") || "companion"}</small>
          </section>
        </nav>

        <section className="ose-stage" aria-labelledby="stage-heading" tabIndex={0}>
          {projectionError && <p role="alert">{projectionError}</p>}
          <div className="ose-stage-toolbar">
            <div>
              <h2 id="stage-heading">
                {isBusiness ? "Business Lineage" : isConverter ? "Format conversion" : isComparison ? "Swimlanes & Comparison" : isCompanion ? (route.screen === "profiles" ? "Profiles & Rules" : "Vocabulary & Glossary") : projectionKind === "concept_neighborhood"
                  ? isMap ? "Concept map" : "Concept focus"
                  : projectionKind === "domain_map"
                    ? "Domain Map"
                    : projectionKind === "three_layer_mapping"
                      ? "Three-Layer Mapping"
                      : "Derivation Lineage"}
              </h2>
              {route.screen === "derivations" && <label className="ose-label"> Lineage direction <select value={direction} onChange={e => setParam("direction", e.currentTarget.value)}>
                <option value="both">Both directions</option><option value="upstream">Upstream</option><option value="downstream">Downstream</option>
              </select></label>}
              {route.screen==="concept" && <p className="ose-caption">{isMap ? "Choose a concept to see what it means and how it connects." :
                `Exploring ${activeNode?.label ?? "concept"} · ${route.viewpoint ? "Curated viewpoint" : route.hops===1 ? "Direct connections" : `Within ${route.hops} steps`}`}</p>}
              {isBusiness && (businessSteps.length ? <details aria-label="Business lineage steps">
                <summary>Declared journey ({businessSteps.length} steps)</summary>
                <ol>{businessSteps.map(step => <li key={step.hopIndex}><strong>{step.label}</strong> · {step.summary} <small>{step.provenanceLabel}</small></li>)}</ol>
              </details> : <span className="ose-muted">Select a concept, rule, or metric to see its journey.</span>)}
            </div>
            {route.screen==="concept" && !isMap && <button type="button" onClick={openMap}>Concept map</button>}
            {inspectorCollapsed && <button type="button" onClick={()=>setInspectorCollapsed(false)}>{isMap ? "Show guide" : "Show details"}</button>}
          </div>

          {isCompanion && <CompanionPanel evidence={companionEvidence} key={route.screen} graph={graph} profileId={route.profile} selectedItemId={selectedNodeId} selectedConceptId={activeNode?.kind === "concept" ? activeNode.id : null}
            {...(onRequestSourceExcerpt ? {onRequestSourceExcerpt} : {})}
            selectedSection={section} onSectionChange={s => setParam("section",s)} onNavigate={navigateToConcept}/>}
          {isComparison && <ComparisonPanel graph={graph} onImportComparison={onImportComparison}
            {...(externalComparisonGraph !== undefined ? {externalHeadGraph: externalComparisonGraph} : {})}
            {...(externalComparisonLabel !== undefined ? {externalHeadLabel: externalComparisonLabel} : {})}
            {...(comparisonControls !== undefined ? {extraControls: comparisonControls} : {})}/>}
          {isConverter && <ConverterPanel graph={graph} focusIds={projection.nodes.map(n => n.id)}
            {...(converterExtension !== undefined ? {extraSection: converterExtension} : {})}/>}
          {!isCompanion && !isComparison && !isConverter && workerProjection?.viewType===requestKind && <Suspense fallback={<p role="status">Loading graph workspace…</p>}><LazyGraphStage graph={graph} projection={workerProjection} navigation={nav}/></Suspense>}
        </section>

        <div className="ose-resize-divider" role="separator" aria-orientation="vertical" aria-label="Resize inspector"
          aria-valuemin={320} aria-valuemax={680} aria-valuenow={inspectorWidth} tabIndex={0}
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);e.currentTarget.dataset.dragging="true";}}
          onPointerMove={e=>{if(e.buttons===1) resizeInspector(window.innerWidth-e.clientX,false);}}
          onPointerUp={e=>{e.currentTarget.dataset.dragging="false";writeSessionStorage("ose:inspector-width",String(inspectorWidthRef.current));}}
          onKeyDown={e=>{if(e.key==="ArrowLeft")resizeInspector(inspectorWidth+24);if(e.key==="ArrowRight")resizeInspector(inspectorWidth-24);
            if(e.key==="Enter")setInspectorCollapsed(!inspectorCollapsed);}}/>
        <aside className="ose-inspector ose-inspector-pane" aria-labelledby="inspector-heading" data-collapsed={inspectorCollapsed}>
          <div className="ose-inspector-head">
            <div><small className="ose-eyebrow">{isMap ? "Exploration guide" : "Declaration details"}</small>
              <h2 id="inspector-heading">{isMap ? "Where would you like to start?" : activeNode ? activeNode.label : "No declaration selected"}</h2>
              {activeNode && (
                <p className="ose-inspector-meta">
                  <code>{activeNode.qualifiedName ?? activeNode.id}</code>
                  <span className="ose-kind-pill">
                    <span className="ose-kind-dot" aria-hidden="true" style={{ background: activeNodeColor ?? "#38bdf8" }} />
                    {activeNode.conceptType ?? activeNode.kind}
                  </span>
                  <span className="ose-layer-pill" data-layer={activeNode.layer}>{activeNode.layer}</span>
                </p>
              )}</div>
            <button type="button" aria-label={inspectorCollapsed ? "Expand inspector" : "Collapse inspector"}
              onClick={()=>setInspectorCollapsed(!inspectorCollapsed)}>{inspectorCollapsed ? "Expand" : "Collapse"}</button>
            {activeNode && <div className="ose-segmented" role="group" aria-label="Inspector representation">
              <button
                type="button"
                data-testid="inspector-definition-btn"
                aria-pressed={inspectorMode === "definition"}
                onClick={() => setInspectorMode("definition")}
              >
                Definition
              </button>
              <button
                type="button"
                data-testid="inspector-ir-btn"
                aria-pressed={inspectorMode === "ir"}
                onClick={() => setInspectorMode("ir")}
              >
                Canonical IR
              </button>
            </div>}
          </div>
          {isMap && workerProjection?.viewType==="concept_overview" && <div className="ose-inspector-scroll ose-explore-guide">
            <p>Each circle is a concept. Follow an arrow to read its relationship, or choose a starting point below.</p>
            <h3>Starting concepts</h3>
            <ul aria-label="Starting concepts">{workerProjection.nodes.map(n=><li key={n.id}><button type="button" onClick={()=>navigateToConcept(n.id)}>
              <strong>{n.label}</strong><span>{n.definition}</span>
            </button></li>)}</ul>
            {!workerProjection.nodes.length && <p>No concepts are declared in this workspace. Use Search or choose another semantic view.</p>}
            {workerProjection.warnings.map(w=><p key={w}>{w}</p>)}
          </div>}
          {activeNode && inspectorMode==="definition" && <div className="ose-inspector-tabs" role="tablist" aria-label="Inspector sections">
            {[["overview","Overview"],["relationships","Relationships"],["rules","Rules & Guards"],
              ["vocab","Vocab & Profiles"],["mappings","Mappings & SQL"],["source","Source"]].map(([id,label])=>
              <button key={id} type="button" role="tab" aria-selected={inspectorTab===id} className="ose-inspector-tab"
                onClick={()=>setInspectorMode(id!)}>{label}</button>)}
          </div>}

          {activeNode && inspectorMode === "definition" && (
            <div className="ose-inspector-body ose-inspector-scroll" data-testid="inspector-definition-panel" data-active-tab={inspectorTab}>
              {inspectorTab==="overview" && <div className="ose-def-box ose-meaning">
                <h3>Definition</h3>
                <p data-testid="inspector-definition-text">
                  {activeNode.definition && activeNode.definition.trim().length > 0
                    ? <QualifiedText graph={graph} text={activeNode.definition} navigate={navigateToConcept}/>
                    : "No definition declared"}
                </p>
                {activeNode.kind === "concept" && activeNode.definition && activeNode.provenance.origin === "source" &&
                  <DescriptionEvidence key={activeNode.id} location={activeNode.provenance} read={onReadSourceSpan}/>}
              </div>}
              {inspectorTab==="overview" && activeNode.kind==="concept" && <section className="ose-business-facts">
                <h3>Attributes &amp; relationships</h3>
                {!relationshipGroups.declared.length && !relationshipGroups.incoming.length && <p>No direct relationships declared.</p>}
                <ul>{relationshipGroups.declared.map(rel=><li key={rel.id}>
                  <ConceptButton graph={graph} conceptId={rel.id} onNavigate={navigateToConcept}>{rel.label}</ConceptButton>
                  {rel.roles?.length===1 && <small>Flag</small>}
                  {rel.roles?.slice(1).map(role=><span key={role.position}>{role.roleName ? `${role.roleName}: ` : " → "}
                    <ConceptButton graph={graph} conceptId={role.conceptId} onNavigate={navigateToConcept}>{GraphLookup.for(graph).nodes.get(role.conceptId)?.label ?? role.conceptId}</ConceptButton></span>)}
                  {rel.definition && <p>{rel.definition}</p>}
                </li>)}
                {relationshipGroups.incoming.map(({relationship,role})=><li key={`${relationship.id}:${role.position}`}>
                  <ConceptButton graph={graph} conceptId={relationship.roles![0]!.conceptId} onNavigate={navigateToConcept}>{GraphLookup.for(graph).nodes.get(relationship.roles![0]!.conceptId)?.label}</ConceptButton>
                  <small> → {relationship.label}{role.roleName ? ` (${role.roleName})` : ""} → {activeNode.label}</small>
                </li>)}</ul>
              </section>}
              {(inspectorTab==="overview" || inspectorTab==="source") && <SourceDisclosure
                key={sourceDisclosureKey(graph, activeNode)}
                graph={graph}
                provenance={activeNode.provenance}
                onRequestSourceExcerpt={onRequestSourceExcerpt}
              />}
              {activeNode.kind === "concept" && inspectorTab!=="mappings" && <>{(inspectorTab==="relationships" || inspectorTab==="rules") && <button type="button" data-testid="relationship-closure-toggle" aria-pressed={includeInherited}
                onClick={() => setIncludeInherited(!includeInherited)}>Inherited closure: {includeInherited ? "Included" : "Excluded"}</button>}
                <ConceptDetail section={inspectorTab} graph={graph} includeInherited={includeInherited} evidence={companionEvidence} conceptId={activeNode.id} profileId={route.profile} onNavigate={navigateToConcept}
                {...(onRequestSourceExcerpt ? {onRequestSourceExcerpt} : {})}/></>}
              {inspectorTab==="mappings" && activeNode.kind==="concept" && <section>
                <h3>Mapped data</h3>
                {mappings.length ? <ul>{mappings.map(m=><li key={m.text}>{m.text}
                  <small> · {formatProvenanceLabel(m.evidence[0]!.provenance)}</small></li>)}</ul> : <p>No data mapping declared.</p>}
              </section>}
              {(inspectorTab==="source" || activeNode.kind!=="concept") && <TechnicalDetail graph={graph} node={activeNode} navigate={navigateToConcept}/>}

              {activeNode.kind === "concept" && inspectorTab==="relationships" && (
                <section className="ose-def-box" aria-labelledby="relationship-heading">
                  <h3 id="relationship-heading">Relationships &amp; Verbalizations</h3>

                  <section aria-labelledby="declared-relationships-heading">
                    <h4 id="declared-relationships-heading">Declared Relationships (First Role)</h4>
                    {relationshipGroups.declared.length === 0 ? (
                      <p>No declared relationships.</p>
                    ) : (
                      relationshipGroups.declared.map((relationship) => (
                        <RelationshipCard
                          key={relationship.id}
                          graph={graph}
                          relationship={relationship}
                          participationLabel="Declared by this concept"
                          onNavigate={navigateToConcept}
                          onRequestSourceExcerpt={onRequestSourceExcerpt}
                        />
                      ))
                    )}
                  </section>

                  <section aria-labelledby="incoming-roles-heading">
                    <h4 id="incoming-roles-heading">Incoming Role Participations</h4>
                    {relationshipGroups.incoming.length === 0 ? (
                      <p>No incoming role participations.</p>
                    ) : (
                      relationshipGroups.incoming.map(({ relationship, role }) => (
                        <RelationshipCard
                          key={`${relationship.id}:role:${role.position}`}
                          graph={graph}
                          relationship={relationship}
                          participationLabel={`Incoming as Role ${role.position}${role.roleName ? ` [${role.roleName}]` : ""}`}
                          onNavigate={navigateToConcept}
                          onRequestSourceExcerpt={onRequestSourceExcerpt}
                        />
                      ))
                    )}
                  </section>

                  {includeInherited && (
                    <section aria-labelledby="inherited-relationships-heading">
                      <h4 id="inherited-relationships-heading">Inherited Relationships (via extends)</h4>
                      {relationshipGroups.inherited.length === 0 ? (
                        <p>No inherited relationships in the declared supertype closure.</p>
                      ) : (
                        relationshipGroups.inherited.map((relationship) => (
                          <RelationshipCard
                            key={relationship.id}
                            graph={graph}
                            relationship={relationship}
                            participationLabel="Inherited from a supertype"
                            onNavigate={navigateToConcept}
                            onRequestSourceExcerpt={onRequestSourceExcerpt}
                          />
                        ))
                      )}
                    </section>
                  )}
                </section>
              )}

              {activeNode.verbalizes && activeNode.verbalizes.length > 0 && (
                <div className="ose-def-box">
                  <h3>Verbalizations</h3>
                  <ul>
                    {activeNode.verbalizes.map((verbalization, index) => (
                      <li key={`${activeNode.id}:verbalization:${index}`}>{verbalization}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(inspectorTab==="overview" || inspectorTab==="source") && <details className="ose-agent-preview" onToggle={e => setShowIndex(e.currentTarget.open)}>
                <summary>Agent Context Index (llms.txt)</summary>
                {agentBundle && <>
                <div className="ose-export-actions">
                  <button
                    type="button"
                    onClick={() => downloadArtifact("llms.txt", agentBundle.llmsTxt)}
                  >
                    Download llms.txt
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadArtifact("llms-full.txt", agentBundle.llmsFullTxt)}
                  >
                    Download llms-full.txt
                  </button>
                </div>
                <pre>
                  <code>{agentBundle.llmsTxt}</code>
                </pre>
                </>}
              </details>}
            </div>
          )}

          {activeNode && inspectorMode === "ir" && (
            <pre className="ose-ir-pre" data-testid="inspector-ir-panel" tabIndex={0}>
              <code>{canonicalIR}</code>
            </pre>
          )}
        </aside>
      </main>
      <OnboardingTour
        open={tourOpen}
        stepIndex={tourStep}
        onStepChange={setTourStep}
        onDismiss={dismissTour}
      />
    </div>
  );
}
