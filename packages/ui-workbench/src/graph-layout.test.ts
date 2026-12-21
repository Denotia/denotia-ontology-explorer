import { expect,it } from "vitest";
import { layoutGraph } from "./elk-layout.js";
import { MAX_NODES,completeLayoutPositions,nodeSize,type LayoutInput } from "./graph-layout.js";
import ELK from "elkjs/lib/elk.bundled.js";
import budgets from "../../../contracts/performance-budgets.json";
const engine = new ELK({algorithms:["layered"]});

it("fills incomplete canvas positions deterministically without replacing valid layout coordinates", () => {
  const completed = completeLayoutPositions(["a","b","c"], new Map([
    ["a", {x: 40, y: 20}],
    ["c", {x: Number.NaN, y: 0}]
  ]));
  expect(completed.get("a")).toEqual({x:40,y:20});
  expect(completed.get("b")).toEqual({x:nodeSize.width + 80,y:0});
  expect(Number.isFinite(completed.get("c")?.x)).toBe(true);
});

it("[REQ-VIEW-007] deterministic worker layout fills missing coordinates and preserves partial authored pins", async () => {
  const input:LayoutInput = {direction:"DOWN",nodes:["B","A","__proto__"].map((id,i)=>({
    id,...nodeSize,...(i===1 ? {pin:{x:-70,y:54}} : {})})),edges:[{id:"edge:a",source:"A",target:"B"}]};
  const result = await layoutGraph(input,engine);
  expect(result).toEqual(await layoutGraph({...input,nodes:[...input.nodes].reverse()},engine));
  expect(new Map(result).get("A")).toEqual({x:-70,y:54});
  expect(new Map(result).get("B")?.x).toBeTypeOf("number");
});
it("[REQ-CON-007] rejects oversized worker requests before invoking ELK", async () => {
  const nodes = Array.from({length:MAX_NODES+1},(_,i)=>({id:String(i),...nodeSize}));
  await expect(layoutGraph({direction:"DOWN",nodes,edges:[]},engine)).rejects.toThrow("budget");
});

it("[REQ-CON-007] packs a full 500-node fallback without losing or overlapping unpinned nodes", async ()=>{
  const nodes=Array.from({length:MAX_NODES},(_,i)=>({id:String(i),...nodeSize}));
  const times:number[]=[];
  for (let run=0;run<20;run++) {
    const start=performance.now();
    const positions=await layoutGraph({direction:"RIGHT",nodes,edges:nodes.slice(1).map((n,i)=>({
      id:`edge:${i}`,source:String(i),target:n.id}))},engine);
    times.push(performance.now()-start);
    expect(new Set(positions.map(([,p])=>`${p.x},${p.y}`)).size).toBe(MAX_NODES);
  }
  expect(times.sort((a,b)=>a-b)[18]).toBeLessThanOrEqual(budgets.budgets.elkWorkerLayout500NodesP95Ms);
});
