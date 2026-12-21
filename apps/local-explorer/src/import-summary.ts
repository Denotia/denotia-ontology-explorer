import type { CanonicalGraph, NodeKind, WorkspaceSkippedFile } from "@denotia/core";

export type ImportNoticeLevel = "error" | "warning" | "info";

export interface ImportNotice {
  level: ImportNoticeLevel;
  message: string;
}

export interface ImportSummaryData {
  documents: { relativePath: string; kind: string; version: string | null }[];
  counts: { label: string; count: number }[];
  names: { label: string; items: string[] }[];
  notices: ImportNotice[];
  skipped: WorkspaceSkippedFile[];
  diagnostics: { error: number; warning: number; info: number };
}

const COUNTED: [NodeKind, string][] = [
  ["ontology", "Ontologies"],
  ["domain", "Domains"],
  ["concept", "Concepts"],
  ["ontology_relationship", "Relationships"],
  ["semantic_model", "Semantic models"],
  ["dataset", "Datasets"],
  ["field", "Fields"],
  ["metric", "Metrics"],
  ["ontology_mapping", "Ontology mappings"],
  ["concept_mapping", "Concept mappings"],
  ["glossary_term", "Glossary terms"],
  ["vocabulary", "Vocabularies"],
  ["vocabulary_value", "Vocabulary values"],
  ["profile", "Profiles"],
  ["descriptive_derivation", "Derivations"],
  ["business_rule", "Business rules"],
  ["external_standard", "External standards"],
  ["reference_data_list", "Reference data lists"],
  ["semantic_gap", "Semantic gaps"]
];

const LISTED: [NodeKind, string][] = [
  ["domain", "Domains"],
  ["concept", "Concepts"],
  ["vocabulary", "Vocabularies"],
  ["glossary_term", "Glossary terms"],
  ["profile", "Profiles"]
];

export function summarizeImport(graph: CanonicalGraph, skipped: readonly WorkspaceSkippedFile[]): ImportSummaryData {
  const byKind = new Map<NodeKind, string[]>();
  for (const node of graph.nodes) {
    if (node.kind === "concept" && node.conceptType === "BuiltIn") continue;
    const list = byKind.get(node.kind) ?? [];
    list.push(node.label);
    byKind.set(node.kind, list);
  }
  const count = (kind: NodeKind) => byKind.get(kind)?.length ?? 0;
  const hasDoc = (prefix: string) => graph.documents.some(d => d.detectedKind.startsWith(prefix));

  const notices: ImportNotice[] = [];
  if (graph.documents.length === 0) notices.push({ level: "error", message: "No documents were imported." });
  if (graph.documents.length > 0 && !hasDoc("ossie_ontology") && count("concept") === 0) {
    notices.push({ level: "warning", message: "No ontology found: no concepts were imported." });
  }
  if (count("domain") === 0) notices.push({ level: "warning", message: "No domains found: concepts will not be grouped into domains." });
  if (count("ontology_mapping") + count("concept_mapping") === 0) {
    notices.push({ level: "warning", message: "No mappings found: logical/physical layers are not linked to ontology concepts." });
  }
  if (!hasDoc("ossie_semantic_model") && count("semantic_model") === 0) {
    notices.push({ level: "warning", message: "No logical semantic model found (datasets, fields)." });
  }
  if (count("vocabulary") === 0) notices.push({ level: "info", message: "No vocabularies found." });
  if (count("glossary_term") === 0) notices.push({ level: "info", message: "No glossary found." });
  const unknown = graph.documents.filter(d => d.detectedKind === "unknown_document");
  for (const doc of unknown) {
    notices.push({ level: "warning", message: `"${doc.relativePath}" was not recognised as an Ossie or companion document.` });
  }
  if (skipped.length > 0) {
    notices.push({
      level: "info",
      message: `${skipped.length} non-YAML/JSON file(s) were skipped; Markdown files can be read in the Markdown viewer.`
    });
  }
  const diagnostics = { error: 0, warning: 0, info: 0 };
  for (const d of graph.diagnostics) {
    if (d.severity === "error" || d.severity === "fatal") diagnostics.error++;
    else if (d.severity === "warning") diagnostics.warning++;
    else diagnostics.info++;
  }
  if (diagnostics.error > 0) {
    notices.push({ level: "error", message: `${diagnostics.error} validation error(s) were reported; see diagnostics.` });
  }

  return {
    documents: graph.documents.map(d => ({ relativePath: d.relativePath, kind: d.detectedKind, version: d.schemaVersion })),
    counts: COUNTED.map(([kind, label]) => ({ label, count: count(kind) })).filter(c => c.count > 0),
    names: LISTED.map(([kind, label]) => ({ label, items: [...(byKind.get(kind) ?? [])].sort() })).filter(n => n.items.length > 0),
    notices,
    skipped: [...skipped],
    diagnostics
  };
}
