import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "./harness.js";

test.describe("Local Explorer Harness Smoke & Parity", () => {
  test("[REQ-VIEW-005] [REQ-VIEW-008] loads bundled workspaces offline with WCAG 2.2 AA, Graph/Table parity, and IR toggle", async ({
    page,
    checkA11y,
    assertGraphTableParity
  }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Denotia Ontology Explorer" })).toBeVisible();

    // Verify WCAG 2.2 AA in initial Graph mode
    await checkA11y();

    // Verify ADR-003 1:1 Graph + Table parity
    await assertGraphTableParity();
    await checkA11y();

    // Switch to Property Lease 0.2.0.dev0 companion workspace
    await page.getByTestId("workspace-select").selectOption("property-lease");
    await assertGraphTableParity();

    // Verify Polish ASCII-folded search ("wynajmujacy" -> "Wynajmujący")
    await page.getByTestId("global-search").fill("wynajmujacy");
    await expect(page.getByText(/Matched profile term \[pl\]: Wynajmujący/i)).toBeVisible();
    await page.locator("button[data-search-hit]").first().click();

    // Verify Definition | Canonical IR toggle (`REQ-VIEW-008`)
    await page.getByTestId("inspector-ir-btn").click();
    await expect(page.getByTestId("inspector-ir-panel")).toContainText('"layer": "ontological"');
    await checkA11y();

    // Switch through Retail/E-Commerce, Finance & Controlling, and Banking bundled workspaces
    for (const sampleId of ["retail-ecommerce", "finance-controlling", "banking"]) {
      await page.getByTestId("workspace-select").selectOption(sampleId);
      await expect(page.getByTestId("workspace-select")).toHaveValue(sampleId);
      await assertGraphTableParity();
    }
    await checkA11y();
  });

  test("[REQ-IMP-001] [REQ-MAP-001] [REQ-VIEW-009] imports locally and renders Phase 1 exports", async ({
    page,
    checkA11y,
    assertGraphTableParity
  }) => {
    await page.goto("/");
    const ontology = readFileSync(
      resolve(process.cwd(), "fixtures", "ossie-flights", "flights.ontology.yaml")
    );
    await page.getByTestId("file-import-input").setInputFiles({
      name: "flights.ontology.yaml",
      mimeType: "application/yaml",
      buffer: ontology
    });

    await expect(page.getByTestId("workspace-select")).toHaveValue("__external__");
    await checkA11y();
    await page.getByTestId("global-search").fill("Flight");
    const result = page.locator('button[data-search-hit="concept:Flights::Flight"]');
    await expect(result).toBeVisible();
    await result.click();
    const sourceDisclosure = page.locator("details.ose-source-disclosure").first();
    await expect(sourceDisclosure).toBeVisible();
    await sourceDisclosure.locator("summary").click();
    await expect(sourceDisclosure.locator("pre.ose-source-excerpt")).toContainText(
      "concept: Flight"
    );
    await page.locator("details.ose-agent-preview summary").click();
    const bundleDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download llms.txt" }).click();
    expect((await bundleDownload).suggestedFilename()).toBe("llms.txt");
    await page.getByTestId("workspace-select").selectOption("ossie-flights");
    await expect(page.getByTestId("workspace-select")).toHaveValue("ossie-flights");
    await expect(page.getByTestId("workspace-select")).toBeEnabled();
    await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Mappings & Layers" }).click();
    await expect(page.getByRole("heading", { name: "Three-Layer Mapping" })).toBeVisible();
    await assertGraphTableParity();
  });
});
