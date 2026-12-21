import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { CanonicalGraph, ProjectionResult } from "@denotia/core";
import { LAYERS, type ExplorerNavigation } from "./navigation.js";
import { attributeGroupId, buildStageIndex, projectStage, semanticTier, shortestPath } from "./stage-projection.js";
import { GraphCanvas, type CanvasControls } from "./graph-canvas.js";
import { exportRows } from "./workspace-report.js";
import type { CanvasThemeMode } from "./styles/cytoscape-theme.js";
import { ELEMENT_KIND_SWATCHES, resolveDomainSwatch, resolveNodeVisualColor } from "./styles/cytoscape-theme.js";
import { readSessionStorage, writeSessionStorage } from "./safe-storage.js";
import "./graph-stage.css";

export interface GraphStageProps {
  readonly graph:CanonicalGraph;
  /** The immutable worker projection for the shell's active screen, anchor, hop count and value toggle. */
  readonly projection:ProjectionResult;
  readonly navigation:ExplorerNavigation;
}

export function ViewModeToggle({view, onChange}: {
  readonly view: ExplorerNavigation["route"]["view"];
  readonly onChange: (view: ExplorerNavigation["route"]["view"]) => void;
}): ReactElement {
  return <div role="group" aria-label="View mode">
    {(["graph","table","split"] as const).map(mode=><button type="button" key={mode} data-testid={`toggle-${mode}-view`}
      aria-pressed={view===mode} onClick={()=>onChange(mode)}>{mode[0]!.toUpperCase()+mode.slice(1)}</button>)}
  </div>;
}

export function GraphStage({graph,projection,navigation:nav}:GraphStageProps):ReactElement {
  const {route,expandedIds} = nav, canvas = useRef<CanvasControls>(null);
  const index = useMemo(()=>buildStageIndex(graph),[graph]);
  const [tier,setTier] = useState(()=>semanticTier(nav.readCamera()?.zoom ?? 1));
  const [zoom,setZoom] = useState(()=>nav.readCamera()?.zoom ?? 1);
  const [notice,setNotice] = useState(""), [link,setLink] = useState("");
  useEffect(()=>{
    const zoom=nav.readCamera()?.zoom ?? 1;
    setTier(semanticTier(zoom)); setZoom(zoom); setNotice(""); setLink("");
  },[nav.entryKey]);
  // Typing in Search or changing Inspector tabs must not churn the worker or blank
  // the canvas just because React Router supplied a new location object.
  const {screen,viewpoint,showValues} = route;
  const layersKey = route.layers.join(","), expansionKey = JSON.stringify(expandedIds);
  const clusterLowZoom = tier === "low" && zoom < .25;
  const stage = useMemo(()=>projectStage(index,projection,{screen,viewpoint,showValues,
    layers:LAYERS.filter(layer=>layersKey.split(",").includes(layer))},JSON.parse(expansionKey) as string[],tier,clusterLowZoom),
  [index,projection,screen,viewpoint,showValues,layersKey,expansionKey,tier,clusterLowZoom]);
  const scene = stage.projection, selected = route.nodeId ?? scene.anchorNodeId;
  const [inventoryPage,setInventoryPage] = useState(0);
  const [pathFrom,setPathFrom] = useState("");
  const [pathTo,setPathTo] = useState("");
  const [directed,setDirected] = useState(true);
  const [path,setPath] = useState<{nodes:string[];edges:string[]}|null>(null);
  const [pathSearched,setPathSearched] = useState(false);
  const [legendOpen,setLegendOpen] = useState(false);
  const [exploreOpen,setExploreOpen] = useState(false);
  const [pathFinderOpen,setPathFinderOpen] = useState(false);
  const [spotlightDomain,setSpotlightDomain] = useState<string|null>(null);
  const [canvasTheme,setCanvasTheme] = useState<CanvasThemeMode>(()=>
    readSessionStorage("ose:canvas-theme")==="light" ? "light" : "dark");
  useEffect(()=>{document.documentElement.dataset.theme=canvasTheme;},[canvasTheme]);
  const rowsPerPage = 50;
  const pages = Math.ceil(scene.tableRows.length / rowsPerPage);
  const page = Math.max(0,Math.min(pages-1,inventoryPage));
  const pageRows = scene.tableRows.slice(page * rowsPerPage,(page+1)*rowsPerPage);
  const pageIds = new Set(pageRows.map(r => r.id));
  const graphVisible = route.view !== "table", tableVisible = route.view !== "graph";
  const focusControls = route.screen === "concept" && projection.viewType === "concept_neighborhood";
  const expanded = new Set(expandedIds);
  function toggle(id:string) {
    nav.setExpanded(expanded.has(id) ? expandedIds.filter(x=>x !== id) : [...expandedIds,id]);
  }
  function select(id:string) {
    if (stage.clusters.has(id)) {
      if (canvas.current) canvas.current.focus();
      else {const camera = nav.readCamera(); nav.saveCamera({zoom:1,pan:camera?.pan ?? {x:0,y:0}}); setTier("medium");}
      return;
    }
    if(route.screen === "concept" || route.screen === "domains") nav.openNode(id);
    else nav.updateRoute({nodeId:id});
  }
  const pathOptions=scene.nodes.filter(n=>index.nodes.has(n.id));
  const pathOptionsKey=pathOptions.map(n=>n.id).join("\n");
  useEffect(()=>{setPath(null);setPathSearched(false);setPathFrom("");setPathTo("");},[projection.viewType,pathOptionsKey]);
  const walkthroughs=useMemo(()=>{
    if(!exploreOpen)return [];
    const concepts=[...index.nodes.values()].filter(n=>n.kind==="concept" && n.conceptType==="EntityType");
    const degree=(n:{id:string})=>index.adjacent.get(n.id)?.length ?? 0;
    return [
      {label:"Core hub concepts",nodes:concepts.toSorted((a,b)=>degree(b)-degree(a)).slice(0,3)},
      {label:"Identifying concepts",nodes:concepts.filter(n=>index.adjacent.get(n.id)?.some(edge=>edge.type==="IDENTIFIED_BY"))},
      {label:"Unary and n-ary relationships",nodes:[...index.nodes.values()].filter(n=>n.kind==="ontology_relationship" && (n.roles?.length ?? 0)!==2)},
      {label:"Three-layer grounding",nodes:[...index.nodes.values()].filter(n=>n.kind==="ontology_mapping" || n.kind==="concept_mapping")},
      {label:"Rules and semantic gaps",nodes:[...index.nodes.values()].filter(n=>n.kind==="business_rule" || n.kind==="semantic_gap")}
    ].map(group=>({label:group.label,total:group.nodes.length,nodes:group.nodes.slice(0,8)}))
      .filter(group=>group.total);
  },[index,exploreOpen]);
  const copyLink = async () => {
    const url = nav.href({nodeId:selected});
    try { await navigator.clipboard.writeText(url); setNotice("Deep link copied."); }
    catch { setLink(url); setNotice("Copy the deep link from the field below."); }
  };
  const image = async (format:"svg"|"png") => {
    try { await canvas.current?.export(format); setNotice(`Exported ${format.toUpperCase()} image.`); }
    catch (e) { setNotice(e instanceof Error ? e.message : "Export unavailable."); }
  };
  function nodeActions(id:string) {
    if (!focusControls || stage.lens || stage.clusters.has(id)) return null;
    const label=index.nodes.get(id)?.label ?? id, group=attributeGroupId(id);
    return <>
      <button type="button" aria-label={`${expanded.has(id) ? "Collapse" : "Expand"} neighbors of ${label}`}
        aria-pressed={expanded.has(id)} onClick={()=>toggle(id)}>{expanded.has(id) ? "Collapse" : "Expand"} neighbors</button>
      {(expanded.has(group) || stage.attributes.get(id)?.some(a=>!a.flag)) && !route.showValues &&
        <button type="button" aria-label={`${expanded.has(group) ? "Collapse" : "Expand"} value group of ${label}`}
          aria-pressed={expanded.has(group)} onClick={()=>toggle(group)}>{expanded.has(group) ? "Collapse" : "Expand"} value group</button>}
    </>;
  }
  return <section className="ose-graph-stage" aria-label="Graph workspace" data-view-mode={route.view}>
    {graphVisible && <div className="ose-canvas-surface" data-canvas-theme={canvasTheme}>
      <div className="ose-hud-layer">
        <div className="ose-hud-bar ose-hud-top-left">
          <nav aria-label="Session breadcrumbs">
            {nav.breadcrumbs.map((crumb,i)=><span key={`${i}:${crumb.index}`}>
              <button type="button" onClick={()=>nav.goToCrumb(crumb)}>{index.nodes.get(crumb.nodeId)?.label ?? crumb.nodeId}</button> ›
            </span>)}
            <strong aria-current="page">{(selected && index.nodes.get(selected)?.label) || (projection.viewType==="concept_overview" ? "All concepts" : "Workspace")}</strong>
          </nav>
          {focusControls && index.lenses.size > 0 && <div role="group" aria-label="Curated viewpoints">
            <button type="button" aria-pressed={!stage.lens} onClick={()=>nav.updateRoute({viewpoint:null})}>Focused neighborhood</button>
            {[...index.lenses.values()].map(lens=><button type="button" key={lens.id} aria-pressed={stage.lens?.id===lens.id}
              onClick={()=>nav.updateRoute({viewpoint:lens.id,nodeId:lens.focus ?? selected})}>{lens.label}</button>)}
          </div>}
          {stage.lens && <aside aria-label="Viewpoint caption"><strong>{stage.lens.label}</strong><p>{stage.lens.caption}</p><small>{stage.lens.source}</small></aside>}
          {(focusControls || projection.viewType==="concept_overview") && <details open={exploreOpen} onToggle={e=>setExploreOpen(e.currentTarget.open)}>
            <summary>Explore walkthroughs</summary>
            {walkthroughs.map(group=><section key={group.label}><strong>{group.label}</strong>
              <ul>{group.nodes.map(node=><li key={node.id}><button type="button" onClick={()=>select(node.id)}>{node.label}</button></li>)}</ul>
              {group.nodes.length < group.total && <small>Showing {group.nodes.length} of {group.total} matching items.</small>}
            </section>)}
          </details>}
        </div>
        <div className="ose-hud-bar ose-hud-top-right">
          <ViewModeToggle view={route.view} onChange={view=>nav.updateRoute({view})}/>
          {focusControls && !stage.lens && <>
            <label>Hop depth <input aria-label="Hop depth" type="range" min="1" max="3" step="1" value={route.hops}
              onChange={e=>nav.updateRoute({hops:Number(e.target.value) as 1|2|3})}/><output>{route.hops}</output></label>
            <label><input type="checkbox" checked={route.showValues} onChange={e=>nav.updateRoute({showValues:e.target.checked})}/>Values</label>
          </>}
          <details className="ose-hud-menu"><summary>Export / Link</summary><div role="group" aria-label="Share and export graph">
            <button type="button" onClick={()=>void copyLink()}>Copy deep link</button>
            {(["svg","png"] as const).map(f=><button type="button" key={f} onClick={()=>void image(f)}>Export {f.toUpperCase()}</button>)}
            {(["csv","json"] as const).map(f=><button type="button" key={f} onClick={()=>exportRows("projection",scene.tableRows,
              ["id","itemType","kind","layer","label","qualifiedName","summary","provenanceLabel"],f)}>Export table {f.toUpperCase()}</button>)}
            {link && <label>Deep link <input readOnly value={link} onFocus={e=>e.target.select()}/></label>}
            <small role="status">{notice}</small>
          </div></details>
          <button type="button" onClick={()=>{
            const next=canvasTheme==="dark" ? "light" : "dark";
            writeSessionStorage("ose:canvas-theme",next);setCanvasTheme(next);
          }}>{canvasTheme==="dark" ? "Light theme" : "Dark theme"}</button>
        </div>
        <div className="ose-hud-bar ose-hud-bottom-left" role="group" aria-label="Viewport controls">
          <button type="button" aria-label="Zoom in" onClick={()=>canvas.current?.zoom(1.5)}>+</button>
          <button type="button" aria-label="Zoom out" onClick={()=>canvas.current?.zoom(1/1.5)}>−</button>
          <button type="button" aria-label="Zoom to fit" onClick={()=>canvas.current?.fit()}>Fit</button>
          <button type="button" aria-label="Reset focus" onClick={()=>canvas.current?.focus()}>Reset</button>
          {([["left",-60,0],["right",60,0],["up",0,-60],["down",0,60]] as const).map(([dir,x,y])=>
            <button type="button" key={dir} aria-label={`Pan ${dir}`} title={`Pan ${dir}`} onClick={()=>canvas.current?.pan(x,y)}>{{left:"←",right:"→",up:"↑",down:"↓"}[dir]}</button>)}
          <span>{scene.nodes.length} nodes · {scene.edges.length} edges · {stage.clusters.size ? "Domain clusters" :
            tier === "high" ? "Detailed labels" : tier === "medium" ? "Primary relationships" : "Curated viewpoint"}</span>
        </div>
        <div className="ose-hud-bar ose-hud-bottom-right">
          <details open={legendOpen} onToggle={e=>setLegendOpen(e.currentTarget.open)}>
            <summary>Layers &amp; domains</summary>
            <ul className="ose-legend-list" data-testid="graph-color-legend">
              <li className="ose-legend-heading">Element colors</li>
              {ELEMENT_KIND_SWATCHES.map(swatch=><li key={swatch.key} className="ose-legend-swatch-row">
                <span className="ose-legend-swatch" aria-hidden="true"
                  style={{background:canvasTheme==="dark" ? swatch.darkFill : swatch.lightFill, border:`2px solid ${canvasTheme==="dark" ? swatch.darkBorder : swatch.lightBorder}`}}/>
                <span>{swatch.label}</span>
              </li>)}
              <li className="ose-legend-heading">Layers</li>
              {LAYERS.map(layer=>{
                const layerColor = layer==="ontological" ? (canvasTheme==="dark" ? "#38bdf8" : "#0284c7")
                  : layer==="logical" ? (canvasTheme==="dark" ? "#34d399" : "#059669")
                  : layer==="physical" ? (canvasTheme==="dark" ? "#fbbf24" : "#d97706")
                  : (canvasTheme==="dark" ? "#a78bfa" : "#7c3aed");
                return <li key={layer}>
                  <label><input type="checkbox" checked={route.layers.includes(layer)}
                    onChange={e=>nav.updateRoute({layers:e.target.checked ? [...route.layers,layer] : route.layers.filter(l=>l!==layer)})}/>
                    <span className="ose-legend-swatch" aria-hidden="true" style={{background:layerColor}}/>
                    {layer}</label>
                </li>;
              })}
              {index.domainCounts.size > 0 && <li className="ose-legend-heading">Domains</li>}
              {[...index.domainCounts].sort(([a],[b])=>a.localeCompare(b)).map(([domain,count])=>{
                const swatch=resolveDomainSwatch(domain);
                return <li key={domain}><button type="button" aria-pressed={spotlightDomain===domain}
                  onMouseEnter={()=>setSpotlightDomain(domain)} onMouseLeave={()=>setSpotlightDomain(null)}
                  onClick={()=>setSpotlightDomain(spotlightDomain===domain ? null : domain)}
                  style={{borderInlineStart:`4px solid ${canvasTheme==="dark" ? swatch.borderDark : swatch.borderLight}`}}>
                  {index.nodes.get(domain)?.label ?? domain} · {count}</button></li>;
              })}
            </ul>
          </details>
        </div>
      </div>
      <GraphCanvas ref={canvas} stage={stage} navigation={nav} onZoom={z=>{setZoom(z);setTier(semanticTier(z));}} onSelect={select}
        onToggle={toggle} onPathFrom={id=>{setPathFrom(id);setPathFinderOpen(true);}}
        pathNodeIds={path?.nodes ?? []} pathEdgeIds={path?.edges ?? []} theme={canvasTheme}
        spotlightDomainId={spotlightDomain}/>
    </div>}
    {!graphVisible && <div className="ose-hud-layer" aria-label="Graph view controls">
      <div className="ose-hud-bar ose-hud-top-right"><ViewModeToggle view={route.view} onChange={view=>nav.updateRoute({view})}/></div>
    </div>}
    {scene.warnings.map((w,i)=><p key={i} role="status">{w}</p>)}
    {graphVisible && focusControls && <details className="ose-path-finder" open={pathFinderOpen} onToggle={e=>setPathFinderOpen(e.currentTarget.open)}>
      <summary>Shortest semantic path</summary>
      <label>From <select value={pathFrom} onChange={e=>setPathFrom(e.target.value)}><option value="">Choose a node</option>
        {pathOptions.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label>
      <label>To <select value={pathTo} onChange={e=>setPathTo(e.target.value)}><option value="">Choose a node</option>
        {pathOptions.map(n=><option key={n.id} value={n.id}>{n.label}</option>)}</select></label>
      <label><input type="checkbox" checked={directed} onChange={e=>setDirected(e.target.checked)}/>Directed</label>
      <button type="button" disabled={!pathFrom || !pathTo} onClick={()=>{setPathSearched(true);setPath(shortestPath(scene.edges,pathFrom,pathTo,directed));}}>Find Path</button>
      <button type="button" onClick={()=>{setPath(null);setPathSearched(false);}}>Clear</button>
      {path && <ol>{path.nodes.map((id,i)=><li key={`${id}:${i}`}>{index.nodes.get(id)?.label ?? id}
        {i<path.edges.length && ` —[${scene.edges.find(edge=>edge.id===path.edges[i])?.label ?? path.edges[i]}]→`}</li>)}</ol>}
      {pathSearched && path===null && <p role="status">No path found in the current projection.</p>}
    </details>}
    {pages > 1 && <nav aria-label="Accessible graph inventory pages">
      <button type="button" disabled={page === 0} onClick={() => setInventoryPage(page-1)}>Previous inventory page</button>
      <span role="status"> Inventory page {page+1} of {pages} · {scene.tableRows.length} items </span>
      <button type="button" disabled={page+1 >= pages} onClick={() => setInventoryPage(page+1)}>Next inventory page</button>
    </nav>}
    {graphVisible && <section aria-label="Interactive graph" data-testid="graph-projection-view">
      <details className="ose-stage-items"><summary>Browse graph items ({scene.nodes.length} nodes, {scene.edges.length} edges)</summary>
        <ul aria-label="Projected graph nodes">{scene.nodes.filter(n=>pageIds.has(n.id)).map(n=><li key={n.id}>
          <button type="button" data-projected-node-id={n.id} aria-pressed={selected===n.id}
            onClick={()=>select(n.id)}>{n.label}</button> <small>{n.conceptType ?? n.kind} · {n.provenanceLabel}</small> {nodeActions(n.id)}
          {!!stage.attributes.get(n.id)?.length && <details><summary>Attributes and flags</summary>
            <ul>{stage.attributes.get(n.id)!.map(a=><li key={a.id}><button type="button" onClick={()=>select(a.id)}>{a.label}</button> · {a.source}</li>)}</ul>
          </details>}
        </li>)}</ul>
        <ul aria-label="Projected graph edges">{scene.edges.filter(e=>pageIds.has(e.id)).map(e=><li key={e.id} data-projected-edge-id={e.id}>
          {index.nodes.get(e.source)?.label ?? e.source} — {e.label} → {index.nodes.get(e.target)?.label ?? e.target}
        </li>)}</ul>
      </details>
    </section>}
    {tableVisible && <div className="ose-table-wrap" data-testid="table-projection-view"><table className="ose-table">
      <caption>Projected nodes and edges</caption>
      <thead><tr>{["Item","Kind","Layer","Definition / summary","Source","Focus"].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{pageRows.map(r=>{
        const rawNode = r.itemType==="node" ? index.nodes.get(r.id) : undefined;
        const dotColor = rawNode
          ? resolveNodeVisualColor({id:rawNode.id,kind:rawNode.kind,layer:rawNode.layer,conceptType:rawNode.conceptType ?? null,qualifiedName:rawNode.qualifiedName ?? null}, rawNode.domainId, canvasTheme)
          : (r.layer==="logical" ? "#059669" : r.layer==="physical" ? "#d97706" : r.layer==="companion" ? "#7c3aed" : "#0284c7");
        return <tr key={`${r.itemType}:${r.id}`} data-table-node-id={r.itemType==="node" ? r.id : undefined}
          data-table-edge-id={r.itemType==="edge" ? r.id : undefined}>
          <td>{r.itemType==="node" || index.nodes.has(r.id) ? <button type="button" onClick={()=>select(r.id)}>{r.label}</button> : r.label}
            <br/><code>{r.qualifiedName}</code></td>
          <td><span className="ose-kind-pill"><span className="ose-kind-dot" aria-hidden="true" style={{background:dotColor}}/>{r.kind}</span></td>
          <td><span className="ose-layer-pill" data-layer={r.layer}>{r.layer}</span></td>
          <td>{r.summary}</td>
          <td>{r.provenanceLabel}</td><td>{r.itemType==="node" ? nodeActions(r.id) : null}</td>
        </tr>;
      })}</tbody>
    </table></div>}
  </section>;
}
