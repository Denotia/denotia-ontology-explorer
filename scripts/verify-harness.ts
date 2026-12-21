/**
 * Automated Harness, Traceability, Schema, Markdown-Link & Manifest Verifier.
 *
 * Flags:
 *   --traceability-only   Verify REQ-* parity across specs, backlog/mvp.yaml, and TRACEABILITY.md
 *   --update-manifest     Regenerate MANIFEST.json SHA-256 hashes for tracked spec/contract files
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { validateAgainstSchema } from "../packages/core/src/schema-test-utils.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const traceabilityOnly = process.argv.includes("--traceability-only");
const updateManifest = process.argv.includes("--update-manifest");

// 1. Verify 1-to-1 Requirement ID (`REQ-*`) parity across spec/00, spec/07, backlog/mvp.yaml, and TRACEABILITY.md
const spec00 = readFileSync(resolve(root, "spec/00-product-spec.md"), "utf8");
const spec07 = readFileSync(resolve(root, "spec/07-local-converters.md"), "utf8");
const specReqs = new Set<string>();
for (const m of (spec00 + "\n" + spec07).matchAll(/-\s+\*\*(REQ-[A-Z]+-\d{3})\b/g)) {
  specReqs.add(m[1]!);
}

const mvp = parseYaml(readFileSync(resolve(root, "backlog/mvp.yaml"), "utf8")) as {
  slices: { id: string; requirements: string[] }[];
};
const mvpReqList = mvp.slices.flatMap((s) => s.requirements);
const mvpReqSet = new Set(mvpReqList);
assert.equal(mvpReqList.length, mvpReqSet.size, "Duplicate REQ-* IDs found in backlog/mvp.yaml");

const missingInMvp = [...specReqs].filter((r) => !mvpReqSet.has(r)).sort();
const extraInMvp = [...mvpReqSet].filter((r) => !specReqs.has(r)).sort();
assert.deepEqual(
  missingInMvp,
  [],
  `Requirements in spec/ missing from backlog/mvp.yaml: ${missingInMvp.join(", ")}`
);
assert.deepEqual(
  extraInMvp,
  [],
  `Unknown requirements in backlog/mvp.yaml: ${extraInMvp.join(", ")}`
);

// Expand ranges like `REQ-IMP-001` .. `REQ-IMP-005` in TRACEABILITY.md and verify 100% coverage
const traceText = readFileSync(resolve(root, "TRACEABILITY.md"), "utf8");
const traceReqs = new Set<string>();
for (const m of traceText.matchAll(
  /`(REQ-([A-Z]+)-(\d{3}))`\s*\.\.\s*`REQ-\2-(\d{3})`/g
)) {
  const family = m[2]!;
  const start = Number(m[3]!);
  const end = Number(m[4]!);
  for (let n = start; n <= end; n++) {
    traceReqs.add(`REQ-${family}-${String(n).padStart(3, "0")}`);
  }
}
for (const m of traceText.matchAll(/`(REQ-[A-Z]+-\d{3})`/g)) {
  traceReqs.add(m[1]!);
}
const missingInTrace = [...specReqs].filter((r) => !traceReqs.has(r)).sort();
assert.deepEqual(
  missingInTrace,
  [],
  `Requirements missing from TRACEABILITY.md: ${missingInTrace.join(", ")}`
);
console.log(`Traceability OK: ${specReqs.size} unique REQ-* IDs verified across specs, mvp.yaml, and TRACEABILITY.md.`);

const testBodies = ["test","e2e","packages/core/src","packages/ui-workbench/src","packages/ui-workbench/e2e"].flatMap(dir =>
  readdirSync(resolve(root,dir),{recursive:true,encoding:"utf8"})
    .filter(f => f.endsWith(".test.ts") || f.endsWith(".test.tsx") || f.endsWith(".spec.ts") || f.endsWith(".spec.tsx") || (dir.endsWith("/e2e") && !f.endsWith(".config.ts") && f.endsWith(".ts")))
    .map(f => readFileSync(resolve(root,dir,f),"utf8"))).join("\n");
const localRequirements = mvp.slices.filter(s => ["S0","S1","S2","S3","S4_LOCAL_CONVERTERS"].includes(s.id)).flatMap(s => s.requirements);
assert.deepEqual(localRequirements.filter(req => !testBodies.includes(`[${req}]`)), [], "Phase 1 requirements missing executable test tags");
console.log(`Phase 1 test tags OK: ${localRequirements.length} requirements.`);
if (traceabilityOnly) {
  process.exit(0);
}

// 2. Validate all JSON Schemas under contracts/ compile cleanly in offline Ajv 2020-12
for (const file of readdirSync(resolve(root, "contracts")).filter((f) => f.endsWith(".schema.json"))) {
  const schemaJson = JSON.parse(
    readFileSync(resolve(root, "contracts", file), "utf8")
  ) as Record<string, unknown>;
  // Compiling via validateAgainstSchema verifies Draft 2020-12 validity offline
  validateAgainstSchema(schemaJson, {});
}
console.log("Contracts JSON Schemas (Draft 2020-12) compiled offline OK.");

// 3. Verify all relative Markdown file links in root & spec docs resolve on disk
const mdFilesToCheck = [
  resolve(root, "README.md"),
  resolve(root, "AGENTS.md"),
  resolve(root, ".github/copilot-instructions.md"),
  ...readdirSync(resolve(root, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => resolve(root, "docs", f)),
  ...readdirSync(resolve(root, "spec"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => resolve(root, "spec", f)),
  ...readdirSync(resolve(root, "adr"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => resolve(root, "adr", f))
];

for (const mdPath of mdFilesToCheck) {
  const body = readFileSync(mdPath, "utf8");
  for (const m of body.matchAll(/\]\((\.\.?\/[^)#\s]+)(?:#[^)\s]*)?\)/g)) {
    const relTarget = m[1]!;
    const resolvedTarget = resolve(dirname(mdPath), relTarget);
    assert.ok(
      existsSync(resolvedTarget),
      `Broken Markdown link in ${relative(root, mdPath)}: ${relTarget}`
    );
  }
}
console.log(`Markdown relative links verified across ${mdFilesToCheck.length} documents.`);

// 4. Verify or update MANIFEST.json (tracks normative spec, adr, contracts, acceptance, backlog, and root governance files)
const MANIFEST_TRACKED_DIRS = ["docs", "spec", "adr", "contracts", "acceptance", "backlog", ".github"];
const MANIFEST_ROOT_FILES = [
  "AGENTS.md",
  "README.md",
  "TRACEABILITY.md"
];

const collectTrackedFiles = (): { path: string; sha256: string }[] => {
  const entries: { path: string; sha256: string }[] = [];
  const addFile = (absPath: string) => {
    const rel = relative(root, absPath).split("\\").join(posix.sep);
    const sha256 = createHash("sha256").update(readFileSync(absPath)).digest("hex");
    entries.push({ path: rel, sha256 });
  };

  for (const rf of MANIFEST_ROOT_FILES) {
    const p = resolve(root, rf);
    if (existsSync(p)) addFile(p);
  }

  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = resolve(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) addFile(full);
    }
  };

  for (const d of MANIFEST_TRACKED_DIRS) {
    walk(resolve(root, d));
  }

  return entries.sort((a, b) => a.path.localeCompare(b.path));
};

const manifestPath = resolve(root, "MANIFEST.json");
const computedFiles = collectTrackedFiles();
const expectedManifest = `${JSON.stringify(
  {
    package: "denotia-ontology-explorer-spec",
    version: "2.3.0",
    files: computedFiles
  },
  null,
  2
)}\n`;

if (updateManifest) {
  writeFileSync(manifestPath, expectedManifest, "utf8");
  console.log(`Updated MANIFEST.json (${computedFiles.length} tracked files).`);
} else {
  assert.ok(existsSync(manifestPath), "MANIFEST.json missing; run npm run manifest:update");
  assert.equal(
    readFileSync(manifestPath, "utf8"),
    expectedManifest,
    "MANIFEST.json hashes are out of date; run npm run manifest:update"
  );
  console.log(`MANIFEST.json verified (${computedFiles.length} SHA-256 hashes match).`);
}
