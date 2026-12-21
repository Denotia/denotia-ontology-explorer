import { strToU8, zipSync } from "fflate";
import { expect,test } from "../../e2e/harness.js";
import { generateSyntheticScaleWorkspace } from "../../scripts/generate-scale-fixture.js";
import contract from "../../contracts/performance-budgets.json" with { type: "json" };

for (const view of ["graph", "table"] as const) {
test(`[REQ-CON-007] [REQ-SRH-007] cold ZIP import meets production budgets in ${view} view`, async ({page}) => {
  const {fixture,budgets} = contract;
  const files = generateSyntheticScaleWorkspace({targetNodes:fixture.nodes,targetEdges:fixture.edges,domainCount:fixture.documents});
  const buffer = Buffer.from(zipSync(Object.fromEntries(files.map(f => [f.relativePath,strToU8(f.text)]))));
  await page.goto("/");
  await expect(page.getByTestId("graph-viewport")).toHaveAttribute("data-layout","Layout ready",{timeout:15000});
  if (view === "table") {
    await page.getByTestId("toggle-table-view").click();
    await expect(page.getByTestId("table-projection-view")).toBeVisible();
  }
  await page.evaluate(() => {
    const observer = new PerformanceObserver(entries => {
      for (const e of entries.getEntries()) performance.measure("ui-task",{start:e.startTime,duration:e.duration});
    });
    observer.observe({type:"longtask"});
  });
  const start = performance.now();
  await page.getByTestId("file-import-input").setInputFiles({name:"scale.zip",mimeType:"application/zip",buffer});
  await page.waitForFunction(mode =>
    document.querySelector('[aria-label="Starting concepts"]')?.textContent?.includes("dom01_Entity") &&
    (mode === "graph" ? document.querySelector('[data-layout="Layout ready"]') :
      document.querySelector('[data-testid="table-projection-view"] tbody tr')), view, {timeout:20000});
  const usable = performance.now()-start;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const longest = await page.evaluate(() => Math.max(0,...performance.getEntriesByName("ui-task").map(e=>e.duration)));
  const worker = page.workers().find(w=>w.url().includes("workspace.worker"))!;
  const [canonicalize,index] = await worker.evaluate(() => ["workspace:canonicalize","workspace:index"].map(name => performance.getEntriesByName(name)[0]!.duration));
  console.log(`Cold import to ${view} ready (ms):`, {usable,canonicalize,index,longest});
  if (view === "graph") {
    const walkthroughSummary = page.locator(".ose-hud-top-left details summary").filter({hasText:"Explore walkthroughs"});
    await walkthroughSummary.focus();
    await walkthroughSummary.press("Enter");
    await expect(page.locator(".ose-hud-top-left details ul li").first()).toBeVisible();
    const walkthroughItems = await page.locator(".ose-hud-top-left details ul li").count();
    expect(walkthroughItems).toBeLessThanOrEqual(40);
  }
  expect(usable).toBeLessThanOrEqual(budgets.initialUsableMs);
  expect(canonicalize).toBeLessThanOrEqual(budgets.workerCanonicalizeMs);
  expect(index).toBeLessThanOrEqual(budgets.workerIndexBuildMs);
  expect(longest).toBeLessThanOrEqual(budgets.mainThreadLongTaskMaxMs);
});
}
