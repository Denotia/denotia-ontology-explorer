import { defineConfig, devices } from "@playwright/test";

const channel =
  process.env["PLAYWRIGHT_CHANNEL"] ??
  (process.platform === "darwin" ? "chrome" : undefined);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    ...(channel ? { channel } : {}),
    trace: "on-first-retry"
  },
  projects: [
    {
      name: channel ?? "chromium",
      use: { ...devices["Desktop Chrome"] }
    }
  ],
  webServer: {
    command: "npm --workspace @denotia/local-explorer run preview -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env["CI"],
    timeout: 60000
  }
});
