import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "../../../e2e/harness.js";

test("[REQ-VIEW-010] [REQ-CON-008] [REQ-VIEW-005] keyboard swimlane and table agree; pins and independent local import preserve vA", async ({
  page, checkA11y
}) => {
  test.setTimeout(75_000);
  await page.goto("/#/compare?workspace=ossie-flights");
  const panel = page.getByRole("region", { name: "Workspace comparison", exact: true });
  const graph = panel.getByRole("region", { name: "Five-strata diagram" });
  await expect(graph.getByRole("heading")).toHaveCount(5);
  const flight = "concept:Flights::Flight";
  await graph.locator(`[data-projected-node-id="${flight}"]`).press("Enter");
  await expect(panel.getByRole("status")).toContainText(/Flight · [1-9]\d* declared connection/);
  await panel.getByRole("button", { name: "Split", exact: true }).click();
  for (const kind of ["node", "edge"]) {
    const ids = (attr: string) => panel.locator(`[${attr}]`).evaluateAll((els, a) => els.map(el => el.getAttribute(a)).sort(), attr);
    const visible = await ids(`data-projected-${kind}-id`);
    expect(visible.length).toBeGreaterThan(0);
    expect(await ids(`data-table-${kind}-id`)).toEqual(visible);
  }
  await checkA11y();

  const tray = panel.getByRole("button", { name: "Concept tray" });
  await tray.click();
  for (const id of [flight, "concept:Flights::Runway"]) {
    await panel.getByLabel("Concept to pin").selectOption(id);
    await panel.getByRole("button", { name: "Pin concept", exact: true }).press("Enter");
  }
  await expect(panel.getByRole("rowheader")).toHaveCount(7);
  await page.reload();
  await tray.click();
  await expect(panel.getByRole("status")).toHaveText("2 of 4 pinned");
  const permalink = await panel.getByRole("link", { name: "Open a link to these pinned concepts" }).getAttribute("href");
  expect(permalink).toContain("ids=");
  await page.evaluate(() => localStorage.clear());
  await page.goto(permalink!);
  await expect(panel.getByRole("status")).toHaveText("2 of 4 pinned");
  await checkA11y();

  await panel.getByRole("button", { name: "Workspace diff" }).click();
  const file = (name: string) => readFileSync(resolve("fixtures", "ossie-flights", name), "utf8");
  const files = ["flights.ontology.yaml", "flights.semantic_model.yaml", "flights.mapping.yaml"].map(name => ({
    name, mimeType: "application/yaml",
    buffer: Buffer.from(file(name).replace("Unit of measure for distance in feet", "Revised unit definition"))
  }));
  await panel.getByLabel("Comparison files or ZIP (vB)").setInputFiles(files);
  const changes = panel.getByRole("table", { name: "Semantic changes from vA to vB" });
  const definition = changes.getByRole("row").filter({ hasText: "documentation changed (definition)" }).first();
  await expect(definition).toContainText("Editorial");
  await expect(definition).toContainText("vA · flights.ontology.yaml");
  await expect(definition).toContainText("vB · flights.ontology.yaml");
  await expect(page.getByTestId("workspace-select")).toHaveValue("ossie-flights");
  await checkA11y();
});
