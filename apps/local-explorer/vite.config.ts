import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.endsWith("/apps/local-explorer/src/generated-samples.ts")) {
            return "bundled-samples";
          }
          if (id.includes("/node_modules/react-router/")) {
            return "react-router";
          }
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/")
          ) {
            return "react-runtime";
          }
        }
      }
    }
  },
  resolve: {
    alias: {
      "@denotia/core": resolve(__dirname, "../../packages/core/src/index.ts"),
      "@denotia/converters-local": resolve(
        __dirname,
        "../../packages/converters-local/src/index.ts"
      ),
      "@denotia/ui-workbench/comparison-panel": resolve(
        __dirname,
        "../../packages/ui-workbench/src/comparison-panel.tsx"
      ),
      "@denotia/ui-workbench": resolve(
        __dirname,
        "../../packages/ui-workbench/src/index.tsx"
      )
    }
  }
});
