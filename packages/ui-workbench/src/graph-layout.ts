import type { Point } from "./navigation.js";
import type { StageModel } from "./stage-projection.js";
import ELK, {type ELK as Engine} from "elkjs/lib/elk-api.js";
import { layoutGraph } from "./elk-layout.js";
export { MAX_NODES, MAX_EDGES } from "./graph-limits.js";
export interface LayoutInput {
  direction: "RIGHT" | "DOWN";
  nodes: {id:string; width:number; height:number; pin?:Point}[];
  edges: {id:string; source:string; target:string}[];
}
// Reserve the caption below the circle, not just its painted diameter.
export const nodeSize = { width:152, height:104 };
export function completeLayoutPositions(nodeIds: readonly string[], positions: ReadonlyMap<string,Point>): Map<string,Point> {
  const completed = new Map([...positions].filter(([, point]) =>
    Number.isFinite(point.x) && Number.isFinite(point.y)));
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodeIds.length)));
  for (const [index, id] of nodeIds.entries()) {
    if (!completed.has(id)) completed.set(id, {
      x: (index % columns) * (nodeSize.width + 80),
      y: Math.floor(index / columns) * (nodeSize.height + 80)
    });
  }
  return completed;
}
export function layoutInput(stage: StageModel): LayoutInput {
  const { projection, lens } = stage;
  return {
    direction: ["three_layer_mapping","business_lineage","derivation_lineage"].includes(projection.viewType) ? "RIGHT" : "DOWN",
    nodes: projection.nodes.map(({id}) => {
      const pin = lens?.positions.get(id);
      return {id,...nodeSize,...(pin ? {pin} : {})};
    }),
    edges: projection.edges.map(({id,source,target}) => ({id,source,target}))
  };
}
/** Multiplex one dedicated worker; never let stale queued layouts delay a new focus. */
export class GraphLayoutClient {
  private elk: Engine | null = null;
  private pending: ((error:Error)=>void) | null = null;
  request(input:LayoutInput): Promise<Map<string,Point>> {
    if (this.pending) this.close();
    return new Promise((resolve,reject) => {
      this.elk ??= new ELK({algorithms:["layered"],workerFactory:() => {
        const worker = new Worker(new URL("./layout.worker.ts",import.meta.url), {type:"module",name:"ossie-elk-layout"});
        worker.onerror = e => { e.preventDefault(); this.close(new Error(e.message || "Layout worker failed")); };
        return worker;
      }});
      this.pending = reject;
      void layoutGraph(input,this.elk).then(positions=>{
        if (this.pending !== reject) return;
        this.pending=null; resolve(new Map(positions));
      },error=>{
        if (this.pending !== reject) return;
        this.pending=null; reject(error);
      });
    });
  }
  close(error = new Error("Layout superseded")) {
    this.elk?.terminateWorker(); this.elk = null; this.pending?.(error); this.pending = null;
  }
}
