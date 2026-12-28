import type { Locator } from "@playwright/test";
import type { Core } from "cytoscape";
import { expect, test } from "./harness.js";

async function contained(child: Locator, parent: Locator) {
  const inner = await child.boundingBox(), outer = await parent.boundingBox();
  expect(inner).not.toBeNull();
  expect(outer).not.toBeNull();
  expect(inner!.x).toBeGreaterThanOrEqual(outer!.x - 1);
  expect(inner!.y).toBeGreaterThanOrEqual(outer!.y - 1);
  expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + 1);
  expect(inner!.y + inner!.height).toBeLessThanOrEqual(outer!.y + outer!.height + 1);
}

async function separate(items: Locator) {
  const boxes = await items.evaluateAll(elements => elements.map(element => ({
    name: element.textContent,
    rect: element.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }
  })));
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    const overlap = Math.min(a.rect.x + a.rect.width, b.rect.x + b.rect.width) - Math.max(a.rect.x, b.rect.x) > 1
      && Math.min(a.rect.y + a.rect.height, b.rect.y + b.rect.height) - Math.max(a.rect.y, b.rect.y) > 1;
    expect(overlap, `${a.name} overlaps ${b.name}`).toBe(false);
  }
}

test("[REQ-VIEW-002] [REQ-VIEW-008] header, sectioned left menu, popups and onboarding guide stay within their panels", async ({ page, checkA11y }) => {
  await page.goto("/#/concept/concept%3AFlights%3A%3ACancelationReason?workspace=ossie-flights&view=graph");
  await expect(page.getByTestId("graph-viewport")).toHaveAttribute("data-layout", "Layout ready", { timeout: 15_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // First-time user guide leads with the concept map, steps through all 5 components, and persists dismissal
  const tour = page.getByTestId("onboarding-tour");
  await expect(tour).toBeVisible();
  await expect(tour).toContainText("Step 1 of 5");
  await expect(tour).toContainText("Start with a concept");
  for (let step = 2; step <= 5; step++) {
    await tour.getByRole("button", { name: "Next" }).click();
    await expect(tour).toContainText(`Step ${step} of 5`);
  }
  await tour.getByRole("button", { name: "Done" }).click();
  await expect(tour).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("ose:onboarding-seen"))).toBe("1");

  // Re-openable anytime from header Guide button and dismissible via Escape
  await page.getByTestId("open-tour-btn").click();
  await expect(tour).toBeVisible();
  await checkA11y();
  await page.keyboard.press("Escape");
  await expect(tour).toHaveCount(0);

  // Verify Import Summary opens as a bounded centered modal popup (not 100vw x 100dvh)
  await page.getByTestId("import-summary-trigger").click();
  const summaryCard = page.getByTestId("import-summary");
  await expect(summaryCard).toBeVisible();
  const cardBox = await summaryCard.boundingBox();
  expect(cardBox!.width).toBeLessThan(1200);
  expect(cardBox!.height).toBeLessThan(760);
  await page.keyboard.press("Escape");
  await expect(summaryCard).toHaveCount(0);

  for (const width of [1600, 1280, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const header = page.locator(".ose-topbar");
    const controls = header.locator(":is(button, select, input[type=search], summary, a):visible");
    for (const control of await controls.all()) await contained(control, header);
    await separate(controls);

    const inspector = page.locator(".ose-inspector-head");
    for (const control of await inspector.getByRole("button").all()) await contained(control, inspector);
    await separate(inspector.getByRole("button"));

    const rail = page.getByRole("navigation", { name: "Primary navigation" });
    await contained(page.getByTestId("workspace-select"), rail);
    await contained(page.locator("#profile-select"), rail);
    await contained(page.locator(".ose-import-trigger"), rail);
    await contained(page.locator(".ose-summary-trigger"), rail);

    const buttons = rail.locator("button:visible");
    await separate(buttons);
    for (const button of await buttons.all()) {
      await contained(button, rail);
      expect(await button.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.right - 8, rect.top + rect.height / 2));
      })).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth
      && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  }
});

test("[REQ-VIEW-002] [REQ-VIEW-003] [REQ-VIEW-005] HUD menus are collapsed, readable and contained after inspector resizing", async ({ page, checkA11y }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/#/concept/concept%3AFlights%3A%3AAirport?workspace=ossie-flights&view=graph");
  await expect(page.getByTestId("graph-viewport")).toHaveAttribute("data-layout", "Layout ready", { timeout: 15_000 });
  const surface = page.locator(".ose-canvas-surface");
  const exportMenu = surface.getByRole("group", { name: "Share and export graph" });
  await expect(exportMenu).not.toBeVisible();
  const divider = page.getByRole("separator", { name: "Resize inspector" });
  for (const direction of ["ArrowRight", "ArrowLeft"]) {
    await divider.focus();
    for (let i = 0; i < 16; i++) await divider.press(direction);
    await separate(surface.locator(".ose-hud-bar"));
    for (const bar of await surface.locator(".ose-hud-bar").all()) await contained(bar, surface);
    await surface.getByText("Export / Link", { exact: true }).click();
    await contained(exportMenu, surface);
    for (const button of await exportMenu.getByRole("button").all()) {
      await contained(button, exportMenu);
      expect((await button.boundingBox())!.height).toBeLessThan(44);
      await button.click({ trial: true });
    }
    await separate(exportMenu.getByRole("button"));
    await surface.getByText("Export / Link", { exact: true }).click();
    const legend = surface.locator(".ose-legend-list");
    await surface.getByText("Layers & domains", { exact: true }).click();
    await contained(legend, surface);
    await surface.getByText("Layers & domains", { exact: true }).click();
  }
  await page.getByRole("button", { name: "Light theme" }).click();
  await surface.getByText("Export / Link", { exact: true }).click();
  await checkA11y();
});

test("[REQ-VIEW-010] compact comparison keeps the diagram and evidence reachable on short screens", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 640 });
  await page.goto("/#/compare?workspace=ossie-flights");
  const stage = page.locator(".ose-stage");
  const diagram = stage.getByRole("region", { name: "Five-strata diagram" });
  await expect(diagram).toBeVisible();
  await expect(diagram).toBeInViewport({ ratio: .99 });
  await expect(page.locator(".ose-topbar")).not.toContainText("0.3.0.dev0");
  await expect(stage).not.toContainText("0.3.0.dev0");
  await expect(page.locator(".ose-rail-footer")).toContainText("Ossie 0.3.0.dev0");
  await diagram.locator("[data-projected-node-id]").first().press("Enter");
  await stage.getByRole("button", { name: "Split", exact: true }).click();
  await stage.getByRole("heading", { name: "Swimlanes & Comparison" }).hover();
  await page.mouse.wheel(0, 3000);
  await expect(stage.getByText("Selected declaration and its connections")).toBeInViewport();
  await stage.press("Home");
  await expect(stage.getByRole("heading", { name: "Swimlanes & Comparison" })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

for (const workspace of ["banking", "retail-ecommerce"]) {
  test(`[REQ-VIEW-002] Business Lineage opens with readable connected labels in ${workspace}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 640 });
    const canvas = page.getByTestId("graph-viewport");
    if (workspace === "banking") {
      await page.goto("/#/derivations?workspace=banking");
      await expect(canvas).toHaveAttribute("data-layout", "Layout ready", { timeout: 15_000 });
      await page.getByRole("button", { name: "Business Lineage", exact: true }).click();
    } else {
      await page.goto(`/#/business-lineage?workspace=${workspace}`);
    }
    await expect(canvas).toHaveAttribute("data-layout", "Layout ready", { timeout: 15_000 });
    await expect(canvas).toHaveAttribute("data-zoom", "1");
    expect((await canvas.boundingBox())!.height).toBeGreaterThan(400);
    const connections = await canvas.evaluate(el => {
      const cy = (el as HTMLElement & { _cyreg: { cy: Core } })._cyreg.cy;
      const visible = cy.nodes().filter(node => {
        const box = node.renderedBoundingBox();
        return box.x1 >= 0 && box.y1 >= 0 && box.x2 <= cy.width() && box.y2 <= cy.height();
      });
      return visible.edgesWith(visible).length;
    });
    expect(connections, workspace).toBeGreaterThan(0);
  });
}

test("persists inspector width after pointer release, not on each drag update", async ({ page }) => {
  await page.setViewportSize({width:1280,height:900});
  await page.goto("/#/concept/concept%3AFlights%3A%3AAirport?workspace=ossie-flights&view=graph");
  await expect(page.getByTestId("graph-viewport")).toHaveAttribute("data-layout","Layout ready",{timeout:15_000});
  await page.evaluate(() => sessionStorage.setItem("ose:inspector-width","420"));
  const divider = page.getByRole("separator",{name:"Resize inspector"});
  const bounds = await divider.boundingBox();
  expect(bounds).not.toBeNull();
  const startX = bounds!.x + bounds!.width / 2;
  const y = bounds!.y + bounds!.height / 2;
  await page.mouse.move(startX,y);
  await page.mouse.down();
  await page.mouse.move(1280 - 500,y);
  expect(await page.evaluate(() => sessionStorage.getItem("ose:inspector-width"))).toBe("420");
  await page.mouse.up();
  expect(await page.evaluate(() => sessionStorage.getItem("ose:inspector-width"))).toBe("500");
});
