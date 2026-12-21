import type { Core } from "cytoscape";
import type { Point } from "./navigation.js";

const escape = (s:string) => s.replace(/[&<>"']/g,c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]!))
  .replace(/\p{Cc}/gu,c => c === "\n" || c === "\r" || c === "\t" ? c : "");
const xy = (p:Point) => `${p.x} ${p.y}`;
const middle = (a:Point,b:Point) => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
function text(value:string,x:number,y:number,size:number) {
  const lines = value.split("\n");
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="middle" fill="#15283a">${lines.map((l,i) =>
    `<tspan x="${x}" y="${y+(i-(lines.length-1)/2)*(size+2)}" dominant-baseline="central">${escape(l)}</tspan>`).join("")}</text>`;
}

/** Serialize only locally rendered primitives. Imported labels are text, never markup or hrefs. */
export function graphSvg(cy:Core): Blob {
  const box = cy.elements().boundingBox(), pad = 24;
  const xml = [`<svg xmlns="http://www.w3.org/2000/svg" role="img" viewBox="${box.x1-pad} ${box.y1-pad} ${Math.max(1,box.w)+2*pad} ${Math.max(1,box.h)+2*pad}" font-family="sans-serif"><title>Ossie graph projection</title><defs><marker id="arrow" orient="auto" markerWidth="7" markerHeight="7" refX="6" refY="3"><path d="M0,0 L6,3 L0,6" fill="#526578"/></marker></defs>`];
  for (const e of cy.edges()) {
    const start = e.sourceEndpoint(), end = e.targetEndpoint();
    const bends = e.data("routed") ? e.segmentPoints() ?? [] : [];
    const controls = bends.length ? [] : e.controlPoints() ?? [];
    const d = `M${xy(start)} ` + (controls.length
      ? controls.map((p,i) => `Q${xy(p)} ${xy(controls[i+1] ? middle(p,controls[i+1]!) : end)}`).join(" ")
      : [...bends,end].map(p=>`L${xy(p)}`).join(" "));
    xml.push(`<path d="${d}" fill="none" stroke="#526578" stroke-width="2" marker-end="url(#arrow)"/>`);
    const labelPos:Point = e.data("labelAt") ?? e.midpoint();
    xml.push(text(String(e.data("caption")),labelPos.x,labelPos.y-8,11));
  }
  for (const n of cy.nodes()) {
    const {x,y} = n.position(), radius = n.width()/2, caption = String(n.data("caption"));
    xml.push(`<circle cx="${x}" cy="${y}" r="${radius}" fill="${n.style("background-color")}" stroke="${n.style("border-color")}" stroke-width="${n.style("border-width")}"${n.hasClass("value") ? ' stroke-dasharray="4 3"' : ""}/>`);
    xml.push(text(caption,x,y+radius+7+caption.split("\n").length*7.5,13));
  }
  xml.push("</svg>");
  return new Blob(xml,{type:"image/svg+xml;charset=utf-8"});
}
export async function downloadGraph(cy:Core, format:"svg"|"png") {
  if (!cy.nodes().length) throw new Error("No projected nodes to export.");
  const blob = format === "svg" ? graphSvg(cy) : await cy.png({output:"blob-promise",full:true,bg:"white",maxWidth:4096,maxHeight:4096});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  try { a.href = url; a.download = `ossie-graph.${format}`; a.click(); }
  finally { setTimeout(()=>URL.revokeObjectURL(url),1000); }
}
