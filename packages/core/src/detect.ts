import type { DocumentKind } from "./types.js";

export interface DetectedDocumentProfile {
  kind: DocumentKind;
  schemaVersion: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Deterministic document kind & Ossie schema version classifier (`REQ-IMP-006`, `REQ-IMP-007`).
 * Apache Ossie files intentionally omit a `kind` key; classification inspects root structure.
 */
export function detectDocumentKind(value: unknown, relativePath?: string): DetectedDocumentProfile {
  if (Array.isArray(value)) {
    const first = value[0];
    if (isRecord(first)) {
      if ("gap_id" in first) {
        return { kind: "companion_semantic_gaps", schemaVersion: null };
      }
      if ("source_field" in first && "status" in first) {
        return { kind: "companion_field_status", schemaVersion: null };
      }
      if ("source_vocabulary" in first && "status" in first) {
        return { kind: "companion_vocabulary_status", schemaVersion: null };
      }
    }
    const fileName = relativePath?.split(/[\\/]/).pop()?.toLowerCase();
    if (value.length === 0 && /^semantic-gaps\.(?:yaml|yml|json)$/.test(fileName ?? "")) {
      return { kind: "companion_semantic_gaps", schemaVersion: null };
    }
    return { kind: "unknown_document", schemaVersion: null };
  }

  if (!isRecord(value)) {
    return { kind: "unknown_document", schemaVersion: null };
  }

  const rawVersion = typeof value["version"] === "string" ? value["version"] : null;

  if (Array.isArray(value["ontology"])) {
    return { kind: "ossie_ontology", schemaVersion: rawVersion };
  }
  if (Array.isArray(value["datasets"])) {
    return { kind: "ossie_semantic_model", schemaVersion: rawVersion };
  }
  if (Array.isArray(value["concept_mappings"]) && isRecord(value["ontology_ref"])) {
    return { kind: "ossie_mapping", schemaVersion: rawVersion };
  }
  if (isRecord(value["model"]) && Array.isArray(value["model"]["domains"])) {
    const mv =
      typeof value["model"]["ontology_format_version"] === "string"
        ? value["model"]["ontology_format_version"]
        : typeof value["model"]["version"] === "string"
          ? value["model"]["version"]
          : null;
    return { kind: "companion_model_registry", schemaVersion: mv };
  }
  if (Array.isArray(value["terms"])) {
    return { kind: "companion_glossary", schemaVersion: rawVersion };
  }
  if (Array.isArray(value["vocabularies"]) && !("profile_id" in value)) {
    return { kind: "companion_vocabularies", schemaVersion: rawVersion };
  }
  if (typeof value["profile_id"] === "string" && Array.isArray(value["annotations"])) {
    return { kind: "companion_profile", schemaVersion: rawVersion };
  }
  if (typeof value["registry_id"] === "string" && Array.isArray(value["derivations"])) {
    return { kind: "companion_derivations", schemaVersion: rawVersion };
  }
  if (typeof value["registry_id"] === "string" && Array.isArray(value["rules"])) {
    return { kind: "companion_business_rules", schemaVersion: rawVersion };
  }
  if (typeof value["registry_id"] === "string" && Array.isArray(value["standards"])) {
    return { kind: "companion_external_standards", schemaVersion: rawVersion };
  }
  if (typeof value["reference_data_id"] === "string" && Array.isArray(value["lists"])) {
    return { kind: "companion_reference_data", schemaVersion: rawVersion };
  }
  if (Array.isArray(value["viewpoints"]) || isRecord(value["viewpoints"])) {
    return { kind: "companion_viewpoints", schemaVersion: rawVersion };
  }

  return { kind: "unknown_document", schemaVersion: rawVersion };
}
