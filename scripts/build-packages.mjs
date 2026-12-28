import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tscBin = resolve(root, "node_modules/typescript/bin/tsc");

function buildPackage(name) {
  const pkgDir = resolve(root, "packages", name);
  rmSync(resolve(pkgDir, "dist"), { recursive: true, force: true });
  execFileSync(process.execPath, [tscBin, "-p", resolve(pkgDir, "tsconfig.build.json")], {
    cwd: pkgDir,
    stdio: "inherit"
  });
}

// 1. @denotia/core
buildPackage("core");
cpSync(
  resolve(root, "packages/core/src/schemas"),
  resolve(root, "packages/core/dist/schemas"),
  { recursive: true }
);

// 2. @denotia/converters-local
buildPackage("converters-local");

// 3. @denotia/ui-workbench
buildPackage("ui-workbench");
for (const rel of [
  "comparison-panel.css",
  "graph-stage.css",
  "styles/design-tokens.css",
  "styles/workbench-shell.css"
]) {
  cpSync(
    resolve(root, "packages/ui-workbench/src", rel),
    resolve(root, "packages/ui-workbench/dist", rel)
  );
}

// Ensure the worker URL in compiled output points at the emitted .js file.
const graphLayoutPath = resolve(root, "packages/ui-workbench/dist/graph-layout.js");
const graphLayout = readFileSync(graphLayoutPath, "utf8");
const rewritten = graphLayout.replaceAll("./layout.worker.ts", "./layout.worker.js");
if (rewritten === graphLayout) {
  throw new Error("Expected ./layout.worker.ts reference in packages/ui-workbench/dist/graph-layout.js");
}
writeFileSync(graphLayoutPath, rewritten, "utf8");

console.log("Built @denotia/core, @denotia/converters-local, and @denotia/ui-workbench dist/ artifacts.");
