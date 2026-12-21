import type { Page } from "@playwright/test";
import { expect, test } from "./harness.js";

async function openPalette(page: Page, workspace = "ossie-flights") {
  await page.goto("/");
  const select = page.getByTestId("workspace-select");
  await expect(select).toBeEnabled();
  if ((await select.inputValue()) !== workspace) {
    await select.selectOption(workspace);
    await expect(select).toBeEnabled();
  }
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search workspace" });
  const query = dialog.getByTestId("global-search");
  await expect(query).toBeFocused();
  return { dialog, query };
}

test("[REQ-SRH-006] slash ignores editors; shortcuts focus the modal, Tab visits pills, and Escape restores the opener", async ({ page }) => {
  await page.goto("/");
  const inline = page.getByTestId("global-search");
  const trigger = page.getByRole("button", { name: "Open search palette" });
  const dialog = page.getByRole("dialog", { name: "Search workspace" });
  await inline.focus();
  await page.keyboard.type("/");
  await expect(inline).toHaveValue("/");
  await expect(dialog).toHaveCount(0);

  await page.keyboard.press("Meta+k");
  const input = dialog.getByRole("searchbox");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(inline).toBeFocused();
  await expect(dialog).toHaveCount(0);

  await trigger.focus();
  await page.keyboard.press("/");
  await expect(input).toBeFocused();
  for (const name of ["All", "Concepts", "Relationships", "Glossary & Vocabularies", "Metrics & Derivations", "Datasets & Fields"]) {
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press("Space");
  await expect(dialog.getByRole("button", { name: "Datasets & Fields", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Both ends of the modal wrap, including when there are no results.
  await input.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Close search" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("[REQ-SRH-003] [REQ-SRH-004] groups ranked hits and highlights the original value of each match", async ({ page, checkA11y }) => {
  const { dialog, query } = await openPalette(page, "property-lease");
  await query.fill("Lease");
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
    "Business Concepts", "Relationships", "Vocabulary & Glossary Terms", "Metrics & Derivations"
  ]);
  const first = dialog.getByRole("region", { name: "Business Concepts" }).getByRole("listitem").first();
  await expect(first).toContainText("Lease Agreement");
  await expect(first.locator('[data-match-field="localName"] mark')).toHaveText("lease");
  await expect(first.locator('[data-match-field="synonyms"] mark')).toHaveText("Lease");
  await expect(first.locator('[data-match-field="preferredLabel"] mark')).toHaveText("Lease");

  await query.fill("Resource");
  await expect(first).toContainText("Asset Unit");
  await expect(first.getByText("Matched synonym: Resource", { exact: true }).locator("mark")).toHaveText("Resource");
  await query.fill("lease rent");
  await expect(first.locator('[data-match-field="qualifiedName"] mark')).toHaveText(["lease", "rent"]);
  await expect(first.locator('[data-match-field="qualifiedName"]')).toContainText("property.lease.rent");

  await query.fill("wynajmujacy");
  const polish = dialog.getByRole("region", { name: "Relationships" }).getByRole("listitem");
  await expect(polish).toHaveCount(1);
  await expect(polish.getByText(/Matched profile term \[pl\]: Wynajmujący/i)).toBeVisible();
  await expect(polish.locator('[data-match-field="profileTerms"] mark').first()).toHaveText("Wynajmujący");
  await expect(polish.locator('[data-match-field="definition"] mark')).toHaveText("Wynajmujący");
  await checkA11y();
});

test("[REQ-SRH-005] category presets and six core facets combine (OR within domain, AND across filters)", async ({ page }) => {
  const { dialog, query } = await openPalette(page, "property-lease");
  const rows = dialog.locator("[data-search-hit]");
  await query.fill("Resource");
  await dialog.getByRole("button", { name: "Concepts", exact: true }).click();
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(["Business Concepts"]);
  await dialog.getByText("More filters", { exact: true }).click();
  const facet = (label: string) => dialog.getByRole("listbox", { name: label, exact: true });
  await facet("Node kind").selectOption("EntityType");
  await facet("Layer").selectOption("ontological");
  await facet("Country profile").selectOption("global");
  await facet("Domain").selectOption("domain:asset");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Asset Unit");
  await facet("Domain").selectOption(["domain:asset", "domain:lease"]);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("lease_resource");
  await facet("Source document").selectOption({ label: "lease/lease.ontology.yaml" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("lease_resource");
  await facet("Status").selectOption("working_draft");
  await expect(dialog.getByText("No matching semantic declarations.")).toBeVisible();
  await facet("Status").selectOption([]);
  await expect(rows).toHaveCount(1);
  await facet("Country profile").selectOption("pl");
  await expect(rows).toContainText(["Lease Agreement", "Contracted Rent"]);
  await expect(rows).toHaveCount(2);
  await dialog.getByRole("button", { name: "Clear filters" }).click();
  await query.fill("wynajmujacy");
  await facet("Country profile").selectOption("pl");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("lessor_legal_entity");
});

test("[REQ-SRH-006] arrows follow displayed group order; Enter opens that node and Shift+Enter requests its lineage", async ({ page }) => {
  const { dialog, query } = await openPalette(page);
  await query.fill("Flight");
  const concepts = dialog.getByRole("region", { name: "Business Concepts" }).locator("[data-search-hit]");
  await expect(concepts.first()).toHaveAttribute("data-search-hit", "concept:Flights::Flight");
  await query.press("ArrowDown");
  await expect(concepts.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(concepts.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(concepts.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => decodeURIComponent(page.url())).toContain("/concept/concept:Flights::FlightId");

  await page.keyboard.press("Control+k");
  await query.fill("Flight");
  await expect(concepts.first()).toBeVisible();
  await query.press("Shift+Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => decodeURIComponent(page.url())).toContain("/business-lineage/concept:Flights::Flight");
});

test("[REQ-SRH-006] lineage quick action uses the hit ID; Shift+Enter on a vocabulary value opens the item instead", async ({ page }) => {
  const { dialog, query } = await openPalette(page, "property-lease");
  await query.fill("Resource");
  await dialog.getByRole("button", { name: "Show Business Lineage for Asset Unit", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => decodeURIComponent(page.url())).toContain("/business-lineage/concept:property.asset.unit");

  await page.keyboard.press("Control+k");
  await query.fill("New Lease");
  await dialog.getByRole("button", { name: "Glossary & Vocabularies", exact: true }).click();
  const first = dialog.getByRole("region", { name: "Vocabulary & Glossary Terms" }).getByRole("listitem").first();
  await expect(first).toContainText("New Lease");
  await expect(first.getByRole("button", { name: /lineage/i })).toHaveCount(0);
  await query.press("Shift+Enter");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => decodeURIComponent(page.url())).toContain("/vocabularies/vocabval:lease_activity::New Lease");
  await expect(page.getByTestId("companion-item-detail")).toContainText("New Lease");
});
