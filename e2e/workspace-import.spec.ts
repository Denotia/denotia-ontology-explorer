import { resolve } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { test, expect } from "./harness.js";

test("[REQ-VIEW-002] [REQ-VIEW-005] first-run workspace choices reflow at 320px and 390px", async ({ page }) => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/#/concepts?workspace=none");
    await expect(page.getByRole("heading", { name: "Start with a bundled example" })).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      bodyWidth: document.body.scrollWidth,
      viewportWidth: window.innerWidth,
      importHeight: document.querySelector(".ose-import-trigger")?.getBoundingClientRect().height ?? 0,
      sampleHeights: [...document.querySelectorAll(".ose-start-sample")]
        .map(element => element.getBoundingClientRect().height)
    }));

    expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
    expect(dimensions.importHeight).toBeGreaterThanOrEqual(44);
    expect(dimensions.sampleHeights.every(height => height >= 44)).toBe(true);
  }
});

test("[REQ-IMP-001] opens a local import dialog with file and folder pickers while keeping automation inputs mounted", async ({page}) => {
  await page.goto("/");
  await expect(page.getByRole("heading",{name:"Start with a bundled example"})).toBeVisible();
  await expect(page.getByTestId("workspace-import-controls").getByRole("button",{name:"Import",exact:true}).first()).toBeVisible();
  await page.getByRole("button",{name:"Import",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Import local workspace"});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Choose files or ZIP")).toBeVisible();
  await expect(dialog.getByText("Choose folder")).toBeVisible();
  await expect(page.getByTestId("file-import-input")).toBeAttached();
  await expect(page.getByTestId("folder-import-input")).toBeAttached();
  await dialog.getByRole("button",{name:"Cancel"}).click();
  await expect(dialog).toHaveCount(0);
});

test("[REQ-IMP-001] [REQ-IMP-002] imports a directory preserving paths and restores its content-addressed selection", async ({page}) => {
  await page.goto("/");
  await expect(page.getByTestId("workspace-select")).toBeEnabled();
  await page.getByTestId("folder-import-input").setInputFiles(resolve("fixtures","ossie-flights"));
  await expect(page.getByTestId("workspace-select")).toHaveValue("__external__");
  await page.getByText(/^Diagnostics & Portability/).click();
  const src = page.locator("summary").filter({hasText: "ossie-flights/flights.mapping.yaml:1:1"}).first();
  await expect(src).toBeVisible();
  await src.click();
  await expect(src.locator("..").locator("pre")).toContainText("# Licensed to the Apache");
  await page.getByRole("button", {name:"Close diagnostics"}).click();
  await page.getByRole("navigation", {name:"Primary navigation"}).getByRole("button", {name:"Swimlanes & Comparison"}).click();
  const tray = page.getByRole("button", {name:"Concept tray"});
  await tray.click();
  await page.getByLabel("Concept to pin").selectOption("concept:Flights::Flight");
  await page.getByRole("button", {name:"Pin concept",exact:true}).click();
  await page.getByTestId("workspace-select").selectOption("property-lease");
  await expect(page.getByTestId("workspace-select")).toHaveValue("property-lease");
  await page.goBack();
  await expect(page.getByTestId("workspace-select")).toHaveValue("__external__");
  await tray.click();
  await expect(page.getByRole("button", {name:"Unpin Flight",exact:true})).toBeVisible();
});

test("[REQ-IMP-001] [REQ-VIEW-004] rejected input keeps the current selection; reimport restores a local deep link without sharing source", async ({page}) => {
  const file = {name:"shapes.yaml",mimeType:"application/yaml",buffer:Buffer.from("name: Shapes\nversion: 0.3.0.dev0\nontology:\n- concept: Triangle\n  type: EntityType\n  description: Private geometry notes.\n")};
  await page.goto("/");
  await expect(page.getByTestId("workspace-select")).toBeEnabled();
  await page.getByTestId("file-import-input").setInputFiles(file);
  await page.getByRole("list",{name:"Starting concepts"}).getByRole("button",{name:/^Triangle\b/}).click();
  await expect(page.locator("#inspector-heading")).toHaveText("Triangle");
  await page.getByTestId("toggle-table-view").click();
  const href = page.url();
  expect(href).not.toContain("Private");
  await page.getByTestId("file-import-input").setInputFiles({name:"broken.zip",mimeType:"application/zip",buffer:Buffer.from("Not a ZIP")});
  await expect(page.getByTestId("workspace-import-controls").getByRole("alert")).toBeVisible();
  await expect(page.locator("#inspector-heading")).toHaveText("Triangle");
  expect(page.url()).toBe(href);
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Import the same workspace");
  await page.getByTestId("file-import-input").setInputFiles(file);
  await expect(page.locator("#inspector-heading")).toHaveText("Triangle");
  await expect(page.getByTestId("table-projection-view")).toBeVisible();
  expect(page.url()).toBe(href);
});

test("[REQ-IMP-004] [REQ-VIEW-006] imports ZIP, quarantines malformed JSON, exposes source and remediation without discarding valid siblings", async ({page,checkA11y}) => {
  await page.goto("/");
  await expect(page.getByTestId("workspace-select")).toBeEnabled();
  await page.getByTestId("file-import-input").setInputFiles({name:"case.zip", mimeType:"application/zip", buffer:Buffer.from(zipSync({
    "nested/": {},
    "nested/good.yaml": strToU8("name: Shapes\nversion: 0.3.0.dev0\nontology:\n- concept: Triangle\n  type: EntityType\n"),
    "nested/bad.json": strToU8("this: is not json\n")
  }))});
  await page.getByRole("list",{name:"Starting concepts"}).getByRole("button",{name:/^Triangle\b/}).click();
  await expect(page.locator("#inspector-heading")).toHaveText("Triangle");
  await page.getByText(/^Diagnostics & Portability/).click();
  await page.getByRole("combobox", {name:"Severity", exact:true}).selectOption("fatal");
  const finding = page.locator(".ose-report li").filter({hasText:"SYN_PARSE_ERROR"});
  await expect(finding).toContainText("strict JSON");
  await finding.locator("summary").click();
  await expect(finding.locator("pre")).toContainText("this: is not json");
  await checkA11y();
});
