import type { ELK } from "elkjs/lib/elk-api.js";
import { MAX_NODES, MAX_EDGES } from "./graph-limits.js";
import type { LayoutInput } from "./graph-layout.js";
import type { Point } from "./navigation.js";

const byId = (a:{id:string},b:{id:string}) => a.id < b.id ? -1 : +(a.id > b.id);
export async function layoutGraph(input:LayoutInput, elk:Pick<ELK,"layout">): Promise<[string,Point][]> {
  if (input.nodes.length > MAX_NODES || input.edges.length > MAX_EDGES) throw new Error("Layout exceeds the visible graph budget.");
  const nodes = [...input.nodes].sort(byId);
  if (nodes.every(n => n.pin)) return nodes.map(n => [n.id,n.pin!]);
  // Use local numeric IDs: imported IDs can contain ELK path separators or JS property names.
  const ids = new Map(nodes.map((n,i) => [n.id,`n${i}`]));
  const edges = [...input.edges].sort(byId).flatMap((e,i) => {
    const source = ids.get(e.source), target = ids.get(e.target);
    return source && target ? [{id:`e${i}`,sources:[source],targets:[target]}] : [];
  });
  const result = await elk.layout({
    id:"root",layoutOptions: {
      "elk.algorithm": nodes.length > 150 ? "box" : "layered",
      "elk.direction":input.direction,"elk.randomSeed":"1",
      "elk.spacing.nodeNode":"35","elk.layered.spacing.nodeNodeBetweenLayers":"72"
    },
    children:nodes.map(n => ({id:ids.get(n.id)!,width:n.width,height:n.height})),edges
  });
  const coords = new Map((result.children ?? []).map(n => [n.id, {x:(n.x ?? 0)+n.width/2,y:(n.y ?? 0)+n.height/2}]));
  return nodes.map(n => [n.id,n.pin ?? coords.get(ids.get(n.id)!)!]);
}
