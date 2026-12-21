import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCanonicalGraph } from "../canonicalizer.js";
import { summarizeCanonicalGraph } from "../projections.js";
import type { CanonicalGraph, Diagnostic, WorkspaceFileInput } from "../types.js";

export interface WorkspaceCheckResult {
  ok: boolean;
  target: string;
  diagnostics: Diagnostic[];
  summary: string[];
  stats: {
    documents: number;
    nodes: number;
    edges: number;
    errors: number;
    warnings: number;
  };
  canonicalGraph: CanonicalGraph;
}

const SUPPORTED_EXTENSIONS = new Set([".yaml", ".yml", ".json"]);

export function loadWorkspaceInputsFromPath(targetPath: string): WorkspaceFileInput[] {
  const abs = resolve(targetPath);
  const st = statSync(abs);
  if (st.isFile()) {
    return [
      {
        relativePath: basename(abs),
        name: basename(abs),
        text: readFileSync(abs, "utf8")
      }
    ];
  }

  const out: WorkspaceFileInput[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && SUPPORTED_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        const rel = relative(abs, full).split("\\").join(posix.sep);
        out.push({
          relativePath: rel,
          name: entry.name,
          text: readFileSync(full, "utf8")
        });
      }
    }
  };
  walk(abs);
  return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export function checkWorkspacePath(targetPath: string, inputs = loadWorkspaceInputsFromPath(targetPath)): WorkspaceCheckResult {
  const graph = buildCanonicalGraph(inputs, {
    workspaceId: `workspace:${basename(resolve(targetPath))}`
  });
  const errors = graph.diagnostics.filter(
    (d) => d.severity === "fatal" || d.severity === "error"
  ).length;
  const warnings = graph.diagnostics.filter((d) => d.severity === "warning").length;

  return {
    ok: errors === 0,
    target: targetPath,
    diagnostics: graph.diagnostics,
    summary: summarizeCanonicalGraph(graph),
    stats: {
      documents: graph.documents.length,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      errors,
      warnings
    },
    canonicalGraph: graph
  };
}

function formatDiagnosticWithCaret(
  diag: Diagnostic,
  sourceByRelPath: ReadonlyMap<string, string>
): string {
  const line = diag.location.startLine ?? 1;
  const col = diag.location.startColumn ?? 1;
  const header = `${diag.location.relativePath}:${line}:${col}: ${diag.severity} [${diag.ruleId}]: ${diag.message}`;
  const rawText = sourceByRelPath.get(diag.location.relativePath);
  if (!rawText) return header;
  const srcLine = rawText.split(/\r?\n/)[line - 1];
  if (srcLine === undefined) return header;
  const caretSpan =
    diag.location.endLine === line &&
    diag.location.endColumn !== undefined &&
    diag.location.endColumn > col
      ? Math.min(40, diag.location.endColumn - col)
      : 3;
  const pad = " ".repeat(Math.max(0, col - 1));
  return `${header}\n  ${line} | ${srcLine}\n  ${" ".repeat(String(line).length)} | ${pad}${"^".repeat(caretSpan)}`;
}

function main(argv: readonly string[]): number {
  const jsonMode = argv.includes("--json");
  const positional = argv.filter((a) => !a.startsWith("--"));
  if (positional.length !== 1) {
    console.error("Usage: npm run workspace:check -- <file-or-directory> [--json]");
    return 2;
  }

  const target = positional[0]!;
  const inputs = loadWorkspaceInputsFromPath(target);
  const sourceMap = new Map(inputs.map((i) => [i.relativePath, i.text]));
  const result = checkWorkspacePath(target, inputs);

  if (jsonMode) {
    // Serialize `diagnostics` and `stats` BEFORE `canonicalGraph` so truncated reads see errors first (`REQ-VIEW-009`)
    const { ok, diagnostics, stats, summary, canonicalGraph } = result;
    console.log(
      JSON.stringify({ diagnostics, ok, target, stats, summary, canonicalGraph }, null, 2)
    );
    return ok ? 0 : 1;
  }

  for (const d of result.diagnostics) {
    console.error(formatDiagnosticWithCaret(d, sourceMap));
  }

  if (!result.ok) {
    console.error(
      `FAILED ${target}: ${result.stats.errors} error(s), ${result.stats.warnings} warning(s)`
    );
    return 1;
  }

  console.log(
    `OK ${target} (${result.stats.documents} docs, ${result.stats.nodes} nodes, ${result.stats.edges} edges, ${result.stats.warnings} warning(s))`
  );
  for (const line of result.summary) {
    console.log(`  ${line}`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
