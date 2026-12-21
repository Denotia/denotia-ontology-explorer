import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@denotia/core/cli",
        replacement: resolve(__dirname, "packages/core/src/cli/check-workspace.ts")
      },
      {
        find: "@denotia/core",
        replacement: resolve(__dirname, "packages/core/src/index.ts")
      },
      {
        find: "@denotia/converters-local",
        replacement: resolve(__dirname, "packages/converters-local/src/index.ts")
      },
      {
        find: "@denotia/ui-workbench",
        replacement: resolve(__dirname, "packages/ui-workbench/src/index.tsx")
      }
    ]
  },
  test: {
    include: [
      "test/**/*.test.ts",
      "packages/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.tsx"
    ],
    exclude: ["e2e/**", "**/node_modules/**", "**/dist/**"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000
  }
});
