import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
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
