import AxeBuilder from "@axe-core/playwright";
import { test as base, expect, type Page } from "@playwright/test";

const ALLOWED_ORIGINS = new Set([
  "http://127.0.0.1:4173",
  "http://localhost:4173"
]);

export interface WorkbenchHarnessFixtures {
  checkA11y: () => Promise<void>;
  assertGraphTableParity: () => Promise<void>;
}

/**
 * Shared Playwright E2E Harness enforcing:
 *  1. Zero external network egress (`ADR-001` Local-First isolation proof)
 *  2. Zero `console.error` or uncaught `pageerror` exceptions
 *  3. WCAG 2.2 AA accessibility helper (`@axe-core/playwright`)
 *  4. 1:1 Graph + Table projection parity helper (`ADR-003`)
 */
export const test = base.extend<WorkbenchHarnessFixtures>({
  page: async ({ page }, use) => {
    const unexpectedRequests: string[] = [];
    const runtimeErrors: string[] = [];

    await page.route("**/*", async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith("data:") || reqUrl.startsWith("blob:")) {
        await route.continue();
        return;
      }
      const origin = new URL(reqUrl).origin;
      if (!ALLOWED_ORIGINS.has(origin)) {
        unexpectedRequests.push(reqUrl);
        await route.abort();
        return;
      }
      await route.continue();
    });

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        runtimeErrors.push(`console.error: ${msg.text()}`);
      }
    });

    page.on("pageerror", (err) => {
      runtimeErrors.push(`pageerror: ${err.message}`);
    });

    await use(page);

    expect(
      unexpectedRequests,
      `ADR-001 violation: unexpected external network requests attempted: ${unexpectedRequests.join(", ")}`
    ).toEqual([]);
    expect(
      runtimeErrors,
      `Unexpected browser console/page errors: ${runtimeErrors.join("\n")}`
    ).toEqual([]);
  },

  checkA11y: async ({ page }, use) => {
    await use(async () => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const severe = results.violations.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      );
      expect(
        severe,
        `WCAG 2.2 AA violations detected:\n${JSON.stringify(severe, null, 2)}`
      ).toEqual([]);
    });
  },

  assertGraphTableParity: async ({ page }: { page: Page }, use) => {
    await use(async () => {
      await page.getByTestId("toggle-graph-view").click();
      const graphNodeIds = await page
        .locator("[data-projected-node-id]")
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-projected-node-id")).sort());
      const graphEdgeIds = await page.locator("[data-projected-edge-id]")
        .evaluateAll(els => els.map(e => e.getAttribute("data-projected-edge-id")).sort());

      await page.getByTestId("toggle-table-view").click();
      const tableNodeIds = await page
        .locator("[data-table-node-id]")
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-table-node-id")).sort());

      expect(graphNodeIds.length).toBeGreaterThan(0);
      expect(tableNodeIds).toEqual(graphNodeIds);
      expect(await page.locator("[data-table-edge-id]").evaluateAll(els => els.map(e => e.getAttribute("data-table-edge-id")).sort())).toEqual(graphEdgeIds);
    });
  }
});

export { expect };
