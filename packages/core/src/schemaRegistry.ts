import type { ParsedSourceDocument } from "./parser.js";
import * as compiledValidatorsModule from "./schemas/compiled-validators.js";
import type { ValidateFunction } from "ajv";
import type { Diagnostic, DocumentKind } from "./types.js";

const compiledValidators = compiledValidatorsModule as unknown as Record<string, ValidateFunction>;

export interface OfflineSchemaRegistry {
  validateDocument: (
    parsed: ParsedSourceDocument,
    kind: DocumentKind,
    schemaVersion: string | null
  ) => Diagnostic[];
}

let cachedRegistry: OfflineSchemaRegistry | null = null;

export function getOfflineSchemaRegistry(): OfflineSchemaRegistry {
  if (cachedRegistry) return cachedRegistry;

  cachedRegistry = {
    validateDocument(parsed, kind, schemaVersion): Diagnostic[] {
      const out: Diagnostic[] = [];
      const val = parsed.value;
      const isObj = typeof val === "object" && val !== null && !Array.isArray(val);

      if (kind === "unknown_document") {
        out.push({
          severity: "warning",
          stage: "schema",
          ruleId: "IMP_UNKNOWN_DOC_SHAPE",
          message: `Unrecognized document root shape in "${parsed.relativePath}"; retained losslessly in workspace documents.`,
          remediation:
            "Include a recognized Ossie root key (ontology, datasets, concept_mappings) or companion header.",
          location: parsed.locatePointer("/")
        });
        return out;
      }

      const is02 = schemaVersion === "0.2.0.dev0";
      if (
        is02 &&
        (kind === "ossie_ontology" || kind === "ossie_semantic_model" || kind === "ossie_mapping")
      ) {
        out.push({
          severity: "warning",
          stage: "schema",
          ruleId: "SCH_LEGACY_VERSION",
          message: `Document uses legacy Ossie version "0.2.0.dev0"; validated with 0.2.0.dev0 compatibility profile.`,
          remediation: `Upgrade version to "0.3.0.dev0" when ready (or use Local Converter REQ-CNV-003).`,
          location: parsed.locatePointer("/version")
        });
      }

      if (
        kind === "ossie_ontology" &&
        isObj &&
        Array.isArray((val as Record<string, unknown>)["ontology_mappings"])
      ) {
        out.push({
          severity: "info",
          stage: "schema",
          ruleId: "SCH_DEPRECATED_EMBEDDED_MAPPING",
          message:
            "Embedded ontology_mappings array is deprecated in Ossie 0.3.0.dev0; prefer standalone mapping documents.",
          remediation:
            "Extract embedded mappings into standalone *.mapping.yaml and *.semantic_model.yaml documents.",
          location: parsed.locatePointer("/ontology_mappings")
        });
      }

      const lacksSemanticModelRef =
        kind === "ossie_mapping" &&
        isObj &&
        !("semantic_model_ref" in (val as Record<string, unknown>));

      if (lacksSemanticModelRef) {
        out.push({
          severity: "info",
          stage: "schema",
          ruleId: "SCH_DRAFT_MAPPING_NO_SEMANTIC_MODEL",
          message:
            "Mapping document omits semantic_model_ref; treated as a draft correspondence mapping without a deployed semantic model.",
          remediation:
            "Add semantic_model_ref pointing to an Ossie semantic model document once logical datasets are deployed.",
          location: parsed.locatePointer("/")
        });
      }

      const validatorMap: Record<Exclude<DocumentKind, "unknown_document">, ValidateFunction> = {
        ossie_ontology: is02
          ? compiledValidators["ossie_ontology_02"]!
          : compiledValidators["ossie_ontology_03"]!,
        ossie_semantic_model: is02
          ? compiledValidators["ossie_semantic_model_02"]!
          : compiledValidators["ossie_semantic_model_03"]!,
        ossie_mapping:
          is02 || lacksSemanticModelRef
            ? compiledValidators["ossie_mapping_02"]!
            : compiledValidators["ossie_mapping_03"]!,
        companion_model_registry: compiledValidators["companion_model_registry"]!,
        companion_glossary: compiledValidators["companion_glossary"]!,
        companion_vocabularies: compiledValidators["companion_vocabularies"]!,
        companion_profile: compiledValidators["companion_profile"]!,
        companion_derivations: compiledValidators["companion_derivations"]!,
        companion_business_rules: compiledValidators["companion_business_rules"]!,
        companion_external_standards: compiledValidators["companion_external_standards"]!,
        companion_reference_data: compiledValidators["companion_reference_data"]!,
        companion_field_status: compiledValidators["companion_field_status"]!,
        companion_vocabulary_status: compiledValidators["companion_vocabulary_status"]!,
        companion_semantic_gaps: compiledValidators["companion_semantic_gaps"]!,
        companion_viewpoints: compiledValidators["companion_viewpoints"]!
      };

      const validator = validatorMap[kind];
      const valid = validator(val);
      if (!valid && validator.errors) {
        for (const err of validator.errors) {
          const pointer = err.instancePath || "/";
          const extraProp =
            err.keyword === "additionalProperties" &&
            typeof (err.params as Record<string, unknown>)["additionalProperty"] === "string"
              ? ` ("${(err.params as Record<string, string>)["additionalProperty"]}")`
              : "";
          out.push({
            severity: err.keyword === "additionalProperties" ? "warning" : "error",
            stage: "schema",
            ruleId:
              err.keyword === "additionalProperties"
                ? "SCH_UNKNOWN_EXTENSION_FIELD"
                : "SCH_SCHEMA_VIOLATION",
            message: `${err.message ?? "Schema validation failed"}${extraProp}`,
            remediation:
              err.keyword === "additionalProperties"
                ? "Move custom metadata under annotations or nonportable_extensions; unknown field retained in node.extensions."
                : "Correct the field shape or value according to the pinned JSON Schema.",
            location: parsed.locatePointer(extraProp
              ? `${err.instancePath}/${String(err.params["additionalProperty"]).replaceAll("~", "~0").replaceAll("/", "~1")}`
              : pointer)
          });
        }
      }

      return out;
    }
  };

  return cachedRegistry;
}
