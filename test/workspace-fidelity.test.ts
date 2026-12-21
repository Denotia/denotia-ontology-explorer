import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { buildCanonicalGraph, parseWorkspaceDocument } from "@denotia/core";

describe("local workspace fidelity", () => {
  it("[REQ-IMP-002] [REQ-IMP-004] quarantines YAML-only syntax in JSON without losing valid siblings or their exact spans", () => {
    const text = '{\r\n  "a/b": {"~": "café"}\r\n}';
    const parsed = parseWorkspaceDocument("d", "valid.json", "valid.json", text);
    const loc = parsed.locatePointer("/a~1b/~0");
    expect(text.slice(loc.startOffset, loc.endOffset)).toBe('"café"');
    const graph = buildCanonicalGraph([
      {name: "bad.json", relativePath: "bad.json", text: "name: Looks like YAML\n"},
      {name: "valid.json", relativePath: "valid.json", text}
    ], {includeExactText: true});
    expect(graph.documents.map(d => d.exactText)).toEqual(["name: Looks like YAML\n", text]);
    expect(graph.diagnostics).toContainEqual(expect.objectContaining({
      severity: "fatal", ruleId: "SYN_PARSE_ERROR", location: expect.objectContaining({relativePath: "bad.json"})
    }));
  });
  it("[REQ-IMP-005] retains unknown schema fields and reserved object keys as data", () => {
    const text = `version: 0.3.0.dev0\nname: Shapes\nontology:\n- concept: Shape\n  type: EntityType\n  relationships:\n  - name: filled\n    custom-flag: {__proto__: literal}\n`;
    const graph = buildCanonicalGraph([{name:"a.yaml", relativePath:"a.yaml", text}]);
    const rel = graph.nodes.find(n => n.kind === "ontology_relationship");
    expect(rel?.extensions?.["custom-flag"]).toEqual(JSON.parse('{"__proto__":"literal"}'));
    const diag = graph.diagnostics.find(d => d.ruleId === "SCH_UNKNOWN_EXTENSION_FIELD");
    expect(diag?.location.path).toBe("/ontology/0/relationships/0/custom-flag");
  });
  it("[REQ-VIEW-009] CLI emits diagnostics first in JSON and file:line:column with a caret in terminal mode", () => {
    const args = ["--import", "tsx", "packages/core/src/cli/check-workspace.ts", "fixtures/ossie-flights"];
    const json = spawnSync(process.execPath, [...args, "--json"], {encoding:"utf8", maxBuffer: 8*1024*1024});
    expect(json.status).toBe(0);
    expect(Object.keys(JSON.parse(json.stdout))[0]).toBe("diagnostics");
    const bad = spawnSync(process.execPath, [...args.slice(0,-1), "fixtures/invalid/01-duplicate-key.yaml"], {encoding:"utf8"});
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/\.yaml:\d+:\d+:[^\n]+\n[^\n]+\n[^\n]*\^/);
  }, 20000);
});
