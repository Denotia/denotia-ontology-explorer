// Standalone entry while the shell integrates the feature. The root Playwright
// suite can also register comparison.ts directly, just like graph-navigation.ts.
import { defineConfig } from "@playwright/test";
import shared from "../../../playwright.config.js";

export default defineConfig(shared, {
  testDir: ".",
  testMatch: "comparison.ts",
  webServer: { ...shared.webServer as { command: string; url: string }, cwd: process.cwd() }
});
