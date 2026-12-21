import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { WorkspaceFileInput } from "../packages/core/src/types.js";

export interface ScaleFixtureConfig {
  targetNodes: number;
  targetEdges: number;
  domainCount: number;
}

/**
 * Deterministically generates the synthetic multi-domain Ossie workspace
 * matching `contracts/performance-budgets.json` (default: >=10,000 nodes / >=50,000 edges)
 * with zero randomness so benchmark runs are 100% reproducible.
 */
export function generateSyntheticScaleWorkspace(
  config: ScaleFixtureConfig = {
    targetNodes: 10000,
    targetEdges: 50000,
    domainCount: 50
  }
): WorkspaceFileInput[] {
  const files: WorkspaceFileInput[] = [];
  const entitiesNeeded = Math.max(
    Math.ceil(config.targetNodes / 6),
    Math.ceil(config.targetEdges / 22)
  );
  const conceptsPerDomain = Math.max(10, Math.ceil(entitiesNeeded / config.domainCount));

  for (let d = 0; d < config.domainCount; d++) {
    const domPrefix = `dom${String(d + 1).padStart(2, "0")}`;
    const lines: string[] = [
      `version: "0.3.0.dev0"`,
      `name: ${domPrefix}_ontology`,
      `description: Synthetic benchmark ontology domain ${d + 1}`,
      `ontology:`
    ];

    for (let c = 0; c < conceptsPerDomain; c++) {
      const cName = `${domPrefix}_Entity_${c}`;
      const peer1 = `${domPrefix}_Entity_${(c + 1) % conceptsPerDomain}`;
      const peer2 = `${domPrefix}_Entity_${(c + 2) % conceptsPerDomain}`;
      const peer3 = `${domPrefix}_Entity_${(c + 3) % conceptsPerDomain}`;
      const supertypes: string[] = [];
      if (c >= 4) {
        supertypes.push(
          `${domPrefix}_Entity_0`,
          `${domPrefix}_Entity_1`,
          `${domPrefix}_Entity_2`,
          `${domPrefix}_Entity_3`
        );
      }

      lines.push(
        `  - concept: ${cName}`,
        `    type: EntityType`,
        `    description: Synthetic benchmark entity ${cName} in ${domPrefix}.`,
        ...(supertypes.length > 0 ? [`    extends: [${supertypes.join(", ")}]`] : []),
        `    identify_by: [code]`,
        `    relationships:`,
        `      - name: code`,
        `        roles: [{concept: String}]`,
        `        multiplicity: OneToOne`,
        `        verbalizes: ["{${cName}} is identified by {String}"]`,
        `      - name: next_peer`,
        `        roles: [{concept: ${peer1}}]`,
        `        multiplicity: ManyToOne`,
        `        verbalizes: ["{${cName}} links to {${peer1}}"]`,
        `      - name: dated_peer`,
        `        roles: [{concept: ${peer2}}, {concept: Date}]`,
        `        multiplicity: ManyToOne`,
        `        verbalizes: ["{${cName}} links to {${peer2}} on {Date}"]`,
        `      - name: weighted_peer`,
        `        roles: [{concept: ${peer3}}, {concept: Decimal}]`,
        `        multiplicity: ManyToOne`,
        `        verbalizes: ["{${cName}} weights {${peer3}} by {Decimal}"]`,
        `      - name: windowed_link`,
        `        roles: [{concept: DateTime}, {concept: Integer}]`,
        `        multiplicity: ManyToOne`,
        `        verbalizes: ["{${cName}} at {DateTime} records {Integer}"]`
      );
    }

    const fileName = `${domPrefix}.ontology.yaml`;
    files.push({
      relativePath: `${domPrefix}/${fileName}`,
      name: fileName,
      text: `${lines.join("\n")}\n`
    });
  }

  return files;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t0 = performance.now();
  const generated = generateSyntheticScaleWorkspace();
  const elapsed = Math.round(performance.now() - t0);
  const totalBytes = generated.reduce((acc, f) => acc + f.text.length, 0);
  console.log(
    `Generated ${generated.length} synthetic ontology files (${(totalBytes / 1024 / 1024).toFixed(2)} MiB) in ${elapsed} ms.`
  );
}
