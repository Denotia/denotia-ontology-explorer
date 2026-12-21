import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import type { ExplorerNavigation,Point } from "./navigation.js";
import { GraphLayoutClient,completeLayoutPositions,layoutInput } from "./graph-layout.js";
import type { StageModel } from "./stage-projection.js";
import { downloadGraph } from "./graph-image.js";
import { createCytoscapeStylesheet, nodeCytoscapeClasses, type CanvasThemeMode } from "./styles/cytoscape-theme.js";
const shorten = (s:string,n:number) => s.length > n ? `${s.slice(0,n-1)}…` : s;
function elements(stage:StageModel, positions:Map<string,Point>, active:string|null): ElementDefinition[] {
  // Keep the renderer's ID namespace independent of imported identifiers.
  const props:ElementDefinition[] = stage.projection.nodes.map(n => {
    const attrs = stage.attributes.get(n.id) ?? [];
    const kind = n.conceptType === "EntityType" ? "Concept" : n.conceptType === "ValueType" ? "Value" :
      n.kind === "ontology_relationship" ? "Relationship" : (n.conceptType ?? n.kind).replaceAll("_"," ");
    const parts = [shorten(n.label,36),attrs.length ? `${kind} · ${attrs.length} attributes / flags` : kind];
    return {group:"nodes",data:{id:`n:${n.id}`,canonicalId:n.id,domainId:stage.domainIds.get(n.id) ?? "",caption:parts.join("\n")},position:positions.get(n.id)!,
      classes:nodeCytoscapeClasses(n,{isActive:n.id === active,domainKey:stage.domainIds.get(n.id) ?? null})};
  });
  for (const e of stage.projection.edges) {
    const r = stage.lens?.routes.get(e.id), from = positions.get(e.source)!, to = positions.get(e.target)!;
    const dx = to.x-from.x,dy=to.y-from.y,len=Math.hypot(dx,dy), routed = !!r?.points.length && len>0;
    const weights = routed ? r.points.map(p=>((p.x-from.x)*dx+(p.y-from.y)*dy)/(len*len)) : [];
    const distances = routed ? r.points.map(p=>((p.y-from.y)*dx-(p.x-from.x)*dy)/len) : [];
    const edgeClasses = [`edge-${e.type}`, `layer-${e.layer}`];
    if (routed) edgeClasses.push("routed");
    props.push({group:"edges",data:{id:`e:${e.id}`,canonicalId:e.id,source:`n:${e.source}`,target:`n:${e.target}`,
      caption:shorten(e.label,stage.tier === "high" ? 140 : 48),routed,weights,distances,labelAt:r?.label},
      classes:edgeClasses.join(" ")});
  }
  return props;
}
export interface CanvasControls {
  zoom(factor:number):void;
  pan(dx:number,dy:number):void;
  fit():void;
  focus():void;
  export(format:"svg"|"png"):Promise<void>;
}
function applyDomainSpotlight(cy:Core,domainId:string|null) {
  cy.elements().removeClass("is-domain-dimmed");
  if(domainId)cy.nodes().forEach(node=>{
    if(node.data("domainId")!==domainId)node.addClass("is-domain-dimmed");
  });
}
interface Props {
  ref:Ref<CanvasControls>;
  stage:StageModel;
  navigation:ExplorerNavigation;
  onZoom:(zoom:number)=>void;
  onSelect:(id:string)=>void;
  onToggle:(id:string)=>void;
  onPathFrom:(id:string)=>void;
  pathNodeIds:readonly string[];
  pathEdgeIds:readonly string[];
  theme:CanvasThemeMode;
  spotlightDomainId:string|null;
}
export function GraphCanvas({ref,stage,navigation,onZoom,onSelect,onToggle,onPathFrom,pathNodeIds,pathEdgeIds,theme,spotlightDomainId}:Props) {
  const host = useRef<HTMLDivElement>(null), core = useRef<Core|null>(null), wrapper = useRef<HTMLDivElement>(null);
  const haloPosition=useRef<{id:string;left:number;top:number}|null>(null);
  const live = useRef({navigation,onZoom,onSelect,onToggle,onPathFrom,spotlightDomainId});
  const [halo,setHalo] = useState<{id:string;left:number;top:number}|null>(null);
  const pinnedId=useRef<string|null>(null), hideTimer=useRef<number|undefined>(undefined);
  function placeHalo(id:string|null) {
    const node=id ? core.current?.getElementById(`n:${id}`) : undefined;
    if (!id || !node?.length) {haloPosition.current=null;setHalo(null);return;}
    const box=node.renderedBoundingBox();
    const pos={id,left:box.x1+box.w/2,top:box.y2};
    haloPosition.current=pos;setHalo(pos);
  }
  function showHalo(id:string|null) {window.clearTimeout(hideTimer.current);placeHalo(id);}
  // Grace period lets the pointer travel from the node to the halo; a clicked node keeps its halo.
  function scheduleHide() {
    window.clearTimeout(hideTimer.current);
    hideTimer.current=window.setTimeout(()=>placeHalo(pinnedId.current),600);
  }
  useLayoutEffect(()=>{live.current = {navigation,onZoom,onSelect,onToggle,onPathFrom,spotlightDomainId};},[navigation,onZoom,onSelect,onToggle,onPathFrom,spotlightDomainId]);
  const [status,setStatus] = useState("Laying out projection…"), worker = useRef<GraphLayoutClient|null>(null);
  const ready = useRef(false);
  const anchor = navigation.route.nodeId ?? stage.projection.anchorNodeId;
  function centerFocus(cy:Core) {
    const selected = anchor ? cy.getElementById(`n:${anchor}`) : cy.collection();
    if (selected.length) {
      const {x,y}=selected.position();
      cy.pan({x:cy.width()/2-x*cy.zoom(),y:cy.height()/2-y*cy.zoom()});
    } else if (navigation.route.screen === "business-lineage" && cy.edges().length) {
      // A sparse layout's geometric centre can be empty. Frame two connected labels instead.
      const edge = cy.edges().min(e => {
        const {w,h} = e.connectedNodes().boundingBox();
        return Math.max(w / cy.width(), h / cy.height());
      }).ele;
      cy.center(edge.connectedNodes());
    } else if (cy.elements().length) cy.center();
  }
  function initialFocus(cy:Core) {
    // Fitting a whole workspace can replace the lineage with disconnected domain clusters.
    if (navigation.route.screen === "business-lineage") {
      cy.zoom(1);
      centerFocus(cy);
      return;
    }
    const selected = anchor ? cy.getElementById(`n:${anchor}`) : cy.collection();
    const box = cy.elements().boundingBox();
    const center = selected.length ? selected.position() : {x:(box.x1+box.x2)/2,y:(box.y1+box.y2)/2};
    const halfWidth = Math.max(center.x-box.x1,box.x2-center.x);
    const halfHeight = Math.max(center.y-box.y1,box.y2-center.y);
    const zoom = Math.max(cy.minZoom(),Math.min(1,
      Math.max(0,cy.width()-64)/(2*halfWidth || 1),
      Math.max(0,cy.height()-64)/(2*halfHeight || 1)));
    cy.zoom(zoom);
    centerFocus(cy);
  }
  useImperativeHandle(ref,()=>({
    zoom(factor) {
      const cy=core.current;if (!cy) return;
      cy.zoom({level:Math.max(cy.minZoom(),Math.min(cy.maxZoom(),cy.zoom()*factor)),renderedPosition:{x:cy.width()/2,y:cy.height()/2}});
    },
    pan(dx,dy){core.current?.panBy({x:dx,y:dy});},
    fit(){const cy=core.current;if (cy?.elements().length) cy.fit(undefined,32);},
    focus(){const cy=core.current;if (cy) {cy.zoom(1);centerFocus(cy);}},
    async export(format){if (!core.current || !ready.current) throw new Error("Wait for the current layout to finish."); await downloadGraph(core.current,format);}
  }));
  useLayoutEffect(()=>{
    if (!host.current) return;
    const cy=cytoscape({container:host.current,style:createCytoscapeStylesheet(theme),layout:{name:"preset",fit:false},autoungrabify:true,
      minZoom:.15,maxZoom:3,boxSelectionEnabled:false,userPanningEnabled:true,userZoomingEnabled:true});
    core.current = cy;
    const notify = () => {
      const zoom=cy.zoom(), pan={...cy.pan()};
      live.current.navigation.saveCamera({zoom,pan});
      if(host.current) {
        host.current.dataset.zoom=String(zoom);
        host.current.dataset.panX=String(pan.x); host.current.dataset.panY=String(pan.y);
      }
      live.current.onZoom(zoom);
    };
    cy.on("pan zoom",notify);
    const clearSpotlight = () => cy.elements().removeClass("is-hovered is-neighbor is-highlighted-edge is-dimmed");
    const spotlight = (node: cytoscape.NodeSingular) => {
      showHalo(node.data("canonicalId") as string);
      if (cy.nodes().length <= 6) return;
      clearSpotlight();
      node.addClass("is-hovered");
      const neighborhood = node.closedNeighborhood();
      neighborhood.addClass("is-neighbor").removeClass("is-hovered");
      node.addClass("is-hovered");
      cy.elements().not(neighborhood).not(node).addClass("is-dimmed");
      node.connectedEdges().addClass("is-highlighted-edge").removeClass("is-dimmed");
    };
    cy.on("mouseover","node",e=>spotlight(e.target));
    cy.on("mouseout","node",()=>{clearSpotlight();scheduleHide();});
    cy.on("tap",e=>{
      if (e.target === cy) {pinnedId.current=null;showHalo(null);return;}
      if (!e.target.isNode()) return;
      const id=e.target.data("canonicalId") as string;
      live.current.onSelect(id);
      pinnedId.current=id;showHalo(id);
    });
    cy.on("dbltap","node",e=>live.current.onToggle(e.target.data("canonicalId") as string));
    cy.on("pan zoom position",()=>{if (haloPosition.current) placeHalo(haloPosition.current.id);});
    const ro = new ResizeObserver(()=>{cy.resize();}); ro.observe(host.current);
    const client = new GraphLayoutClient();
    worker.current = client;
    return ()=>{window.clearTimeout(hideTimer.current); ro.disconnect(); client.close(); worker.current=null; cy.destroy(); core.current=null;};
  },[]);
  // Restore before paint, independently of any asynchronous layout request.
  useLayoutEffect(()=>{
    const cam = navigation.readCamera();
    if (cam) core.current?.viewport(cam);
  },[navigation.entryKey]); // one restore per genuinely distinct history entry
  useEffect(()=>{
    const cy=core.current; if (!cy) return;
    let active=true;
    ready.current=false;
    cy.elements().remove();
    setStatus("Laying out projection…");
    const input=layoutInput(stage);
    const client=worker.current;
    if (!client) return;
    void client.request(input).then(result=>{
      if (!active) return;
      const positions=completeLayoutPositions(stage.projection.nodes.map(node=>node.id),result);
      cy.add(elements(stage,positions,anchor));
      applyDomainSpotlight(cy,live.current.spotlightDomainId);
      for (const [id,r] of stage.lens?.routes ?? []) if (r.label) {
        const edge = cy.getElementById(`e:${id}`);
        if (edge.isEdge()) {
          const midpoint = edge.midpoint();
          edge.style({"text-margin-x":r.label.x-midpoint.x,"text-margin-y":r.label.y-midpoint.y});
        }
      }
      const cam = live.current.navigation.readCamera();
      if (cam) cy.viewport(cam);
      else if (cy.elements().length) initialFocus(cy);
      if (anchor && (stage.lens || anchor === stage.projection.anchorNodeId) && live.current.navigation.consumeReveal()) {
        const selected = cy.getElementById(`n:${anchor}`);
        if (selected.length) {
          const pos = selected.renderedPosition();
          // Prefer the existing camera. Only translate (never re-fit/zoom) if the selected
          // node would be completely off screen after the new focus was laid out.
          if (pos.x < 0 || pos.x > cy.width() || pos.y < 0 || pos.y > cy.height()) cy.center(selected);
        }
      }
      if (haloPosition.current) placeHalo(haloPosition.current.id);
      ready.current=true;setStatus(input.nodes.length ? "Layout ready" : "No visible nodes");
    },(err:unknown)=>{if(active) setStatus(`Layout unavailable: ${err instanceof Error ? err.message : "unknown error"}. Use the table.`);});
    return ()=>{active=false;};
  },[stage,anchor]);
  useEffect(()=>{
    const cy=core.current;
    if(!cy)return;
    cy.elements().removeClass("is-path-node is-path-edge");
    for(const id of pathNodeIds) cy.getElementById(`n:${id}`).addClass("is-path-node");
    for(const id of pathEdgeIds) cy.getElementById(`e:${id}`).addClass("is-path-edge");
  },[pathNodeIds,pathEdgeIds]);
  useEffect(()=>{if(core.current)applyDomainSpotlight(core.current,spotlightDomainId);},[spotlightDomainId]);
  useEffect(()=>{core.current?.style().fromJson(createCytoscapeStylesheet(theme)).update();},[theme]);
  const selectedNode = halo ? stage.projection.nodes.find(n=>n.id===halo.id) : null;
  return <div ref={wrapper} className="ose-canvas-wrap">
    <div ref={host} aria-hidden="true" className="ose-graph-canvas" data-testid="graph-viewport" data-layout={status}/>
    {halo && selectedNode && <div className="ose-node-halo" role="toolbar" aria-label="Selected node actions"
      style={{left:halo.left,top:halo.top}} onPointerEnter={()=>window.clearTimeout(hideTimer.current)}
      onPointerLeave={scheduleHide} onFocus={()=>window.clearTimeout(hideTimer.current)}>
      <button type="button" onClick={()=>live.current.onToggle(halo.id)}>+ Neighbors</button>
      {(stage.attributes.get(halo.id)?.length ?? 0)>0 && <button type="button" onClick={()=>live.current.onToggle(`@attribute-group:${halo.id}`)}>Values</button>}
      <button type="button" onClick={()=>live.current.onPathFrom(halo.id)}>Path from here</button>
      <button type="button" onClick={()=>live.current.navigation.updateRoute({screen:"business-lineage",nodeId:halo.id})}>Lineage</button>
    </div>}
    <small className="ose-canvas-status" role="status">{status}</small>
  </div>;
}
