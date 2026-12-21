import { parseWorkspaceDocument, type ParsedSourceDocument } from "./parser.js";
import type { CanonicalGraph, CanonicalNode, SourceLocation } from "./types.js";

export type CompanionRecordKind =
  | "profile"
  | "profile_annotation"
  | "profile_vocabulary"
  | "profile_value_term"
  | "external_standard_target"
  | "reference_data_list"
  | "semantic_gap";

export interface CompanionRawRecord {
  readonly kind: CompanionRecordKind;
  readonly nodeId: string;
  readonly label: string;
  readonly targetNodeId: string | null;
  readonly targetReference: string | null;
  readonly data: Record<string, unknown>;
  readonly provenance: SourceLocation;
}

export interface CompanionUnknownField {
  readonly nodeId: string;
  readonly ownerPath: string;
  readonly key: string;
  readonly value: unknown;
  readonly provenance: SourceLocation;
}

export interface CompanionEnrichment {
  readonly records: readonly CompanionRawRecord[];
  readonly unknownFields: readonly CompanionUnknownField[];
  readonly unavailableDocumentIds: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function resolveTargetNode(
  nodes: readonly CanonicalNode[],
  conceptRef: string | null,
  relationshipRef: string | null
): CanonicalNode | null {
  if (!conceptRef) return null;
  const candidates =
    nodes.filter(
      (node) =>
        node.kind === "concept" &&
        (node.id === conceptRef ||
          node.qualifiedName === conceptRef ||
          node.localName === conceptRef ||
          node.label === conceptRef)
    );
  const concept = candidates.length === 1 ? candidates[0]! : null;
  if (!concept || !relationshipRef) return concept;
  return (
    nodes.find(
      (node) =>
        node.kind === "ontology_relationship" &&
        node.attributes?.["ownerConceptId"] === concept.id &&
        (node.localName === relationshipRef ||
          node.qualifiedName === `${concept.qualifiedName}.${relationshipRef}` ||
          node.qualifiedName === relationshipRef)
    ) ?? null
  );
}

function sourcePointer(
  parsed: ReturnType<typeof parseWorkspaceDocument>,
  parentPath: string,
  key: string
): SourceLocation {
  const escapedKey = key.replaceAll("~", "~0").replaceAll("/", "~1");
  return parsed.locatePointer(`${parentPath}/${escapedKey}`);
}

/**
 * Re-hydrate companion fields intentionally omitted from the normalized graph.
 *
 * This helper is read-only: it does not mutate `graph`. It uses retained
 * CanonicalDocument.exactText and the shared source parser to recover source
 * locations for profile extension keys and companion target details.
 */
export function enrichCompanionEvidence(
  graph: CanonicalGraph,
  parsedDocuments?: ReadonlyMap<string, ParsedSourceDocument>
): CompanionEnrichment {
  const records: CompanionRawRecord[] = [];
  const unknownFields: CompanionUnknownField[] = [];
  const unavailableDocumentIds: string[] = [];

  for (const document of graph.documents) {
    if (
      document.detectedKind !== "companion_profile" &&
      document.detectedKind !== "companion_external_standards" &&
      document.detectedKind !== "companion_reference_data" &&
      document.detectedKind !== "companion_semantic_gaps"
    ) {
      continue;
    }
    const parsed =
      parsedDocuments?.get(document.id) ??
      (document.exactText === undefined
        ? undefined
        : parseWorkspaceDocument(
            document.id,
            document.relativePath,
            document.name,
            document.exactText
          ));
    if (!parsed) {
      unavailableDocumentIds.push(document.id);
      continue;
    }

    if (parsed.diagnostics.some((diagnostic) => diagnostic.severity === "fatal")) continue;
    const value = parsed.value;

    if (document.detectedKind === "companion_profile" && isRecord(value)) {
      const profileId =
        typeof value["profile_id"] === "string" ? value["profile_id"] : document.name;
      const profileNodeId = `profile:${profileId}`;
      const profileNodeExists = graph.nodes.some((node) => node.id === profileNodeId);
      if (!profileNodeExists) continue;

      records.push({
        kind: "profile",
        nodeId: profileNodeId,
        label: profileId,
        targetNodeId: null,
        targetReference: null,
        data: value,
        provenance: parsed.locatePointer("/")
      });

      const knownProfileKeys = new Set([
        "profile_id",
        "country_code",
        "description",
        "annotations",
        "value_terms",
        "vocabularies"
      ]);
      for (const [key, fieldValue] of Object.entries(value)) {
        if (!knownProfileKeys.has(key)) {
          unknownFields.push({
            nodeId: profileNodeId,
            ownerPath: "/",
            key,
            value: fieldValue,
            provenance: sourcePointer(parsed, "", key)
          });
        }
      }

      const annotations = Array.isArray(value["annotations"]) ? value["annotations"] : [];
      annotations.forEach((annotation, index) => {
        if (!isRecord(annotation)) return;
        const pointer = `/annotations/${index}`;
        const target = resolveTargetNode(
          graph.nodes,
          typeof annotation["concept"] === "string" ? annotation["concept"] : null,
          typeof annotation["relationship"] === "string" ? annotation["relationship"] : null
        );
        records.push({
          kind: "profile_annotation",
          nodeId: profileNodeId,
          label:
            target?.qualifiedName ??
            String(annotation["concept"] ?? `Profile annotation ${index + 1}`),
          targetNodeId: target?.id ?? null,
          targetReference:
            typeof annotation["concept"] === "string" ? annotation["concept"] : null,
          data: annotation,
          provenance: parsed.locatePointer(pointer)
        });
        const knownAnnotationKeys = new Set([
          "concept",
          "relationship",
          "local_definition",
          "labels",
          "local_terms"
        ]);
        for (const [key, fieldValue] of Object.entries(annotation)) {
          if (!knownAnnotationKeys.has(key)) {
            unknownFields.push({
              nodeId: profileNodeId,
              ownerPath: pointer,
              key,
              value: fieldValue,
              provenance: sourcePointer(parsed, pointer, key)
            });
          }
        }
      });

      for (const [key, recordKind] of [
        ["vocabularies", "profile_vocabulary"],
        ["value_terms", "profile_value_term"]
      ] as const) {
        const items = Array.isArray(value[key]) ? value[key] : [];
        items.forEach((item, index) => {
          if (!isRecord(item)) return;
          records.push({
            kind: recordKind,
            nodeId: profileNodeId,
            label: String(item["id"] ?? item["term"] ?? item["value"] ?? `${key}[${index}]`),
            targetNodeId: null,
            targetReference: null,
            data: item,
            provenance: parsed.locatePointer(`/${key}/${index}`)
          });
        });
      }
    } else if (
      document.detectedKind === "companion_external_standards" &&
      isRecord(value) &&
      Array.isArray(value["standards"])
    ) {
      value["standards"].forEach((standard, index) => {
        if (!isRecord(standard) || typeof standard["id"] !== "string") return;
        const nodeId = `std:${standard["id"]}`;
        if (!graph.nodes.some((node) => node.id === nodeId)) return;
        const targets = Array.isArray(standard["applies_to"]) ? standard["applies_to"] : [];
        if (targets.length === 0) {
          records.push({
            kind: "external_standard_target",
            nodeId,
            label: standard["id"],
            targetNodeId: null,
            targetReference: null,
            data: standard,
            provenance: parsed.locatePointer(`/standards/${index}`)
          });
        }
        targets.forEach((target, targetIndex) => {
          if (!isRecord(target)) return;
          const conceptRef =
            typeof target["concept"] === "string" ? target["concept"] : null;
          const relationshipRef =
            typeof target["relationship"] === "string" ? target["relationship"] : null;
          const resolved = resolveTargetNode(graph.nodes, conceptRef, relationshipRef);
          records.push({
            kind: "external_standard_target",
            nodeId,
            label: resolved?.qualifiedName ?? conceptRef ?? String(standard["id"]),
            targetNodeId: resolved?.id ?? null,
            targetReference: conceptRef,
            data: { ...standard, target },
            provenance: parsed.locatePointer(`/standards/${index}/applies_to/${targetIndex}`)
          });
        });
      });
    } else if (
      document.detectedKind === "companion_reference_data" &&
      isRecord(value) &&
      Array.isArray(value["lists"])
    ) {
      const refDataId = String(value["reference_data_id"] ?? document.name);
      value["lists"].forEach((list, index) => {
        if (!isRecord(list) || typeof list["id"] !== "string") return;
        const nodeId = `reflist:${refDataId}::${list["id"]}`;
        if (!graph.nodes.some((node) => node.id === nodeId)) return;
        const resolved = resolveTargetNode(
          graph.nodes,
          typeof list["concept"] === "string" ? list["concept"] : null,
          typeof list["name_relationship"] === "string" ? list["name_relationship"] : null
        );
        records.push({
          kind: "reference_data_list",
          nodeId,
          label: list["id"],
          targetNodeId: resolved?.id ?? null,
          targetReference: typeof list["concept"] === "string" ? list["concept"] : null,
          data: { ...list, country_code: value["country_code"] ?? null },
          provenance: parsed.locatePointer(`/lists/${index}`)
        });
      });
    } else if (
      document.detectedKind === "companion_semantic_gaps" &&
      Array.isArray(value)
    ) {
      value.forEach((gap, index) => {
        if (!isRecord(gap) || typeof gap["gap_id"] !== "string") return;
        const nodeId = `gap:${gap["gap_id"]}`;
        if (!graph.nodes.some((node) => node.id === nodeId)) return;
        const conceptRef =
          typeof gap["candidate_concept"] === "string"
            ? gap["candidate_concept"]
            : typeof gap["concept"] === "string"
              ? gap["concept"]
              : null;
        const relationshipRef =
          typeof gap["relationship"] === "string" ? gap["relationship"] : null;
        const target = resolveTargetNode(graph.nodes, conceptRef, relationshipRef);
        records.push({
          kind: "semantic_gap",
          nodeId,
          label: gap["gap_id"],
          targetNodeId: target?.id ?? null,
          targetReference: conceptRef,
          data: gap,
          provenance: parsed.locatePointer(`/${index}`)
        });
      });
    }
  }

  return { records, unknownFields, unavailableDocumentIds };
}
