import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import type { Core } from "cytoscape";
import { expect,test } from "../../../e2e/harness.js";

const lease = "concept:property.lease.lease", asset = "concept:property.asset.asset", category = "concept:property.asset.category";
const hash = (id:string) => `/#/concept/${encodeURIComponent(id)}?workspace=property-lease&view=split&hops=1&tab=overview`;
const viewport = (page:Page) => page.getByTestId("graph-viewport");
async function ready(page:Page) {
  await expect(viewport(page)).toHaveAttribute("data-layout","Layout ready",{timeout:20000});
}
const camera = (page:Page) => viewport(page).evaluate(el=>[el.dataset.zoom,el.dataset.panX,el.dataset.panY]);
const row = (page:Page,id:string) => page.locator(`[data-table-node-id="${id}"]`);
async function focusLease(page:Page) {
  await ready(page);
  await page.getByRole("button",{name:"Reset focus",exact:true}).click();
  await expect(row(page,lease)).toBeVisible();
  await ready(page);
}

test("[REQ-CON-007] [REQ-CON-005] explores from the concept map to a related concept and back", async ({page,checkA11y})=>{
  await page.goto("/#/concepts?workspace=ossie-flights");
  await ready(page);
  const mapUrl=page.url();
  await expect(page.getByRole("heading",{name:"Concept map",exact:true})).toBeVisible();
  const viewportNodes = () => viewport(page).evaluate(el=>{
    const cy=(el as unknown as {_cyreg:{cy:Core}})._cyreg.cy;
    return cy.nodes().map(n=>({id:n.data("canonicalId"),circle:n.style("shape")==="ellipse" && n.width()===n.height()}));
  });
  const nodes=await viewportNodes();
  expect(nodes.length).toBeGreaterThan(1);
  expect(nodes.every(n=>n.circle)).toBe(true);
  await checkA11y();
  const airport=page.getByRole("list",{name:"Starting concepts"}).getByRole("button",{name:/^Airport\b/});
  await airport.click();
  await ready(page);
  await expect(page.locator("#inspector-heading")).toHaveText("Airport");
  await expect(page.getByTestId("inspector-definition-text")).toBeVisible();
  expect((await viewportNodes()).every(n=>n.circle)).toBe(true);
  const city = page.locator(".ose-business-facts").getByRole("button",{name:"City",exact:true});
  await city.click();
  await expect(page.locator("#inspector-heading")).toHaveText("City");
  await page.goBack();
  await expect(page.locator("#inspector-heading")).toHaveText("Airport");
  await page.goBack();
  await ready(page);
  await expect(page).toHaveURL(mapUrl);
  await expect(airport).toBeVisible();
});
test("[REQ-VIEW-002] initial deep link shows the focused neighborhood without clipping", async ({page})=>{
  await page.goto("/#/concept/concept%3AFlights%3A%3ACancelationReason?hops=1&view=graph&tab=overview&layers=ontological%2Clogical%2Cphysical%2Ccompanion&workspace=ossie-flights");
  await ready(page);
  const bounds = await viewport(page).evaluate((el) => {
    const cy = (el as unknown as { _cyreg: { cy: Core } })._cyreg.cy;
    return { graph: cy.elements().renderedBoundingBox(), width: cy.width(), height: cy.height(),
      anchor: cy.getElementById("n:concept:Flights::CancelationReason").renderedPosition() };
  });
  expect(bounds.graph.x1).toBeGreaterThanOrEqual(0);
  expect(bounds.graph.y1).toBeGreaterThanOrEqual(0);
  expect(bounds.graph.x2).toBeLessThanOrEqual(bounds.width);
  expect(bounds.graph.y2).toBeLessThanOrEqual(bounds.height);
  expect(bounds.anchor.x).toBeCloseTo(bounds.width / 2);
  expect(bounds.anchor.y).toBeCloseTo(bounds.height / 2);
});

test("[REQ-VIEW-002] toggles the whole workbench between light and dark themes accessibly", async ({page,checkA11y})=>{
  await page.goto(hash(lease));
  await ready(page);
  const stage=page.getByRole("region",{name:"Graph workspace"});
  const surface=stage.locator(".ose-canvas-surface");
  const root=page.locator("html");
  await expect(surface).toHaveAttribute("data-canvas-theme","dark");
  await expect(root).toHaveAttribute("data-theme","dark");
  await checkA11y();
  await stage.getByRole("button",{name:"Light theme"}).click();
  await expect(surface).toHaveAttribute("data-canvas-theme","light");
  await expect(root).toHaveAttribute("data-theme","light");
  await checkA11y();
  await stage.getByRole("button",{name:"Dark theme"}).click();
  await expect(surface).toHaveAttribute("data-canvas-theme","dark");
  await expect(root).toHaveAttribute("data-theme","dark");
});

test("[REQ-VIEW-002] node action halo stays reachable after leaving the node and pins on click", async ({page})=>{
  await page.goto(hash(lease));
  await focusLease(page);
  const pos=await viewport(page).evaluate((el,id)=>{
    const cy=(el as unknown as {_cyreg:{cy:Core}})._cyreg.cy;
    const p=cy.getElementById(`n:${id}`).renderedPosition();
    const r=el.getBoundingClientRect();
    return {x:r.left+p.x,y:r.top+p.y};
  },lease);
  const halo=page.getByRole("toolbar",{name:"Selected node actions"});
  await page.mouse.move(pos.x,pos.y);
  await expect(halo).toBeVisible();
  const box=(await halo.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:8});
  await page.waitForTimeout(800);
  await expect(halo).toBeVisible();
  await page.mouse.move(pos.x,pos.y);
  await page.mouse.click(pos.x,pos.y);
  await page.mouse.move(5,5);
  await page.waitForTimeout(800);
  await expect(halo).toBeVisible();
});

test("[REQ-CON-001] [REQ-CON-005] [REQ-CON-006] [REQ-CON-007] A→B→C, Back/Forward and breadcrumbs restore the exact per-entry graph state", async ({page})=>{
  test.setTimeout(60_000);
  await page.goto(hash(lease));
  await ready(page);
  const firstUrl=page.url();
  await page.getByRole("button",{name:"Zoom in",exact:true}).click();
  await page.getByRole("button",{name:"Pan left",exact:true}).click();
  await row(page,lease).getByRole("button",{name:/^Expand neighbors of/}).click();
  await ready(page);
  const firstCam=await camera(page);
  await row(page,asset).getByRole("button").first().click();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(asset)));
  await expect(row(page,category)).toBeVisible();
  await ready(page);
  // Selecting a related concept preserves actual zoom, not merely the semantic tier.
  expect((await camera(page))[0]).toBe(firstCam[0]);
  await page.getByRole("button",{name:"Pan down",exact:true}).click();
  const secondCam=await camera(page);
  await row(page,category).getByRole("button").first().click();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(category)));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(encodeURIComponent(asset)));
  await ready(page);
  expect(await camera(page)).toEqual(secondCam);
  await page.goBack();
  await expect(page).toHaveURL(firstUrl);
  await ready(page);
  expect(await camera(page)).toEqual(firstCam);
  await expect(row(page,lease).getByRole("button",{name:/^Collapse neighbors of/})).toHaveAttribute("aria-pressed","true");
  await page.goForward();
  await ready(page);
  expect(await camera(page)).toEqual(secondCam);
  await page.getByRole("navigation",{name:"Session breadcrumbs"}).getByRole("button").first().click();
  await expect(page).toHaveURL(firstUrl);
  await ready(page);
  expect(await camera(page)).toEqual(firstCam);
});

test("[REQ-VIEW-002] [REQ-VIEW-003] [REQ-VIEW-004] [REQ-VIEW-005] [REQ-VIEW-007] curated lens, semantic zoom, synchronized items, deep link and local image/table exports", async ({page,context,checkA11y})=>{
  test.setTimeout(75_000);
  await context.grantPermissions(["clipboard-read","clipboard-write"]);
  await page.goto(hash(lease)+"&profile=pl&facet.domain=lease");
  const stage=page.getByRole("region",{name:"Graph workspace"});
  await stage.getByRole("group",{name:"Curated viewpoints"}).getByRole("button",{name:"Lease & Assets",exact:true}).click();
  await expect(stage.getByLabel("Viewpoint caption")).toContainText("Contracted Rent is governed separately");
  await focusLease(page);
  for (const kind of ["node","edge"] as const) {
    const ids = await stage.locator(`[data-projected-${kind}-id]`).evaluateAll((els,attr)=>els.map(e=>e.getAttribute(attr)).sort(),`data-projected-${kind}-id`);
    const rows = await stage.locator(`[data-table-${kind}-id]`).evaluateAll((els,attr)=>els.map(e=>e.getAttribute(attr)).sort(),`data-table-${kind}-id`);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(rows);
  }
  await stage.getByText("Export / Link",{exact:true}).click();
  await stage.getByRole("button",{name:"Copy deep link",exact:true}).click();
  const link=await page.evaluate(()=>navigator.clipboard.readText());
  expect(link).toContain(encodeURIComponent(lease));
  expect(link).toContain("viewpoint="); expect(link).toContain("view=split"); expect(link).toContain("profile=pl");
  expect(link).toContain("facet.domain=lease");
  // A new document must reopen the workspace and the same curated projection without session state.
  await page.goto("about:blank"); await page.goto(link); await ready(page);
  await expect(stage.getByLabel("Viewpoint caption")).toContainText("Contracted Rent");
  await focusLease(page);
  await stage.getByText("Export / Link",{exact:true}).click();
  for (const [label,ext] of [["Export SVG","svg"],["Export PNG","png"],["Export table CSV","csv"],["Export table JSON","json"]] as const) {
    const downloaded = page.waitForEvent("download");
    await stage.getByRole("button",{name:label,exact:true}).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toMatch(new RegExp(`\\.${ext}$`));
    const bytes=await readFile((await file.path())!);
    if(ext==="png") expect(bytes.subarray(0,8).toString("hex")).toBe("89504e470d0a1a0a");
    else if(ext==="svg") {
      expect(bytes.toString()).toContain("<circle"); expect(bytes.toString()).toContain("<path");
    } else if(ext==="json") expect(JSON.parse(bytes.toString())).toHaveLength(await stage.locator("tbody tr").count());
    else expect(bytes.toString()).toContain('"provenanceLabel"');
  }
  for(let i=0;i<4;i++) await stage.getByRole("button",{name:"Zoom out",exact:true}).click();
  await expect(stage.getByText(/nodes · \d+ edges · Domain clusters/)).toBeVisible();
  await ready(page);
  await expect(stage.locator('[data-table-node-id^="cluster:"]').first()).toBeVisible();
  await checkA11y();
  await stage.getByRole("button",{name:"Reset focus",exact:true}).click();
  await stage.getByRole("button",{name:"Zoom in",exact:true}).click();
  await expect(stage.getByText(/Detailed labels/)).toBeVisible();
  await ready(page);
  await stage.getByTestId("toggle-table-view").click();
  await expect(stage.getByTestId("graph-viewport")).toHaveCount(0);
  await checkA11y();
});
