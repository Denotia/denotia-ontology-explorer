/**
 * Syncs and generates the offline JSON Schema Draft 2020-12 bundle under
 * `packages/core/src/schemas/` from a local Apache Ossie checkout (when present)
 * and writes generalized enterprise companion schemas.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020Module from "ajv/dist/2020.js";
import standaloneCodeModule from "ajv/dist/standalone/index.js";
import addFormatsModule from "ajv-formats";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ossieRepo = process.env["OSSIE_REPO"] ?? resolve(root, "../ossie");
const schemasDir = resolve(root, "packages/core/src/schemas");

const writeJson = (relPath, value) => {
  const fullPath = resolve(schemasDir, relPath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

if (existsSync(resolve(ossieRepo, "core-spec/ossie-schema.json"))) {
  const core03 = JSON.parse(readFileSync(resolve(ossieRepo, "core-spec/ossie-schema.json"), "utf8"));
  const ontology03 = JSON.parse(readFileSync(resolve(ossieRepo, "ontology/ontology.json"), "utf8"));
  const mapping03 = JSON.parse(readFileSync(resolve(ossieRepo, "ontology/mapping.json"), "utf8"));

  writeJson("ossie/0.3.0.dev0/ossie-schema.json", core03);
  writeJson("ossie/0.3.0.dev0/ontology.json", ontology03);
  writeJson("ossie/0.3.0.dev0/mapping.json", mapping03);

  const core02 = structuredClone(core03);
  core02.$id = "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/ossie-schema.json";
  core02.properties.version = {
    type: "string",
    enum: ["0.2.0.dev0", "0.3.0.dev0"],
    description: "Apache Ossie specification version (0.2.0.dev0 compatibility profile)"
  };

  const ontology02 = structuredClone(ontology03);
  ontology02.$id = "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/ontology.json";
  ontology02.properties.version = {
    type: "string",
    enum: ["0.2.0.dev0", "0.3.0.dev0"],
    description: "Ontology specification version (0.2.0.dev0 compatibility profile)"
  };
  ontology02.$defs.OntologyMap.properties.semantic_model = {
    $ref: "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/ossie-schema.json"
  };

  const mapping02 = structuredClone(mapping03);
  mapping02.$id = "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/mapping.json";
  mapping02.properties.version = {
    type: "string",
    enum: ["0.2.0.dev0", "0.3.0.dev0"],
    description: "Mapping specification version (0.2.0.dev0 compatibility & draft profile)"
  };
  // Draft enterprise mappings (e.g., asset-catalog.mapping.yaml) intentionally omit semantic_model_ref
  mapping02.required = ["version", "name", "ontology_ref", "concept_mappings"];
  mapping02.properties.concept_mappings.items = {
    $ref: "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/ontology.json#/$defs/ConceptMapping"
  };

  writeJson("ossie/0.2.0.dev0/ossie-schema.json", core02);
  writeJson("ossie/0.2.0.dev0/ontology.json", ontology02);
  writeJson("ossie/0.2.0.dev0/mapping.json", mapping02);
  console.log(`Synced Apache Ossie 0.3.0.dev0 & 0.2.0.dev0 schemas from ${ossieRepo}`);
} else {
  console.log("Local ../ossie checkout not found; preserving checked-in Ossie schemas.");
}

// Enterprise Companion Artifact Schemas (support any namespace)
const nonEmptyText = { type: "string", minLength: 1 };
const identifierPattern = "^[A-Za-z_][A-Za-z0-9_.:-]*$";

writeJson("companion/model.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/model.schema.json",
  title: "Enterprise Semantic Model Domain Registry",
  type: "object",
  required: ["model"],
  additionalProperties: true,
  properties: {
    model: {
      type: "object",
      required: ["name", "version", "domains"],
      additionalProperties: true,
      properties: {
        name: nonEmptyText,
        version: nonEmptyText,
        ontology_format_version: nonEmptyText,
        business_vocabularies: nonEmptyText,
        external_standards: nonEmptyText,
        profiles: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "file"],
            additionalProperties: true,
            properties: { id: nonEmptyText, file: nonEmptyText }
          }
        },
        derivations: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "file"],
            additionalProperties: true,
            properties: { id: nonEmptyText, file: nonEmptyText }
          }
        },
        business_rules: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "file"],
            additionalProperties: true,
            properties: { id: nonEmptyText, file: nonEmptyText }
          }
        },
        reference_data: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "file"],
            additionalProperties: true,
            properties: { id: nonEmptyText, country_code: nonEmptyText, file: nonEmptyText }
          }
        },
        domains: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["id", "ontology", "depends_on"],
            additionalProperties: true,
            properties: {
              id: nonEmptyText,
              namespace: nonEmptyText,
              ontology: nonEmptyText,
              depends_on: { type: "array", items: nonEmptyText, uniqueItems: true }
            }
          }
        }
      }
    }
  }
});

writeJson("companion/glossary.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/glossary.schema.json",
  title: "Enterprise Business Glossary",
  type: "object",
  required: ["terms"],
  additionalProperties: true,
  properties: {
    version: nonEmptyText,
    terms: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["term", "concept", "definition"],
        additionalProperties: true,
        properties: {
          term: nonEmptyText,
          concept: { type: "string", pattern: identifierPattern },
          relationship: nonEmptyText,
          definition: nonEmptyText,
          synonyms: { type: "array", uniqueItems: true, items: nonEmptyText },
          status: { type: "string", enum: ["curated", "ai_generated", "derived", "working_draft"] }
        }
      }
    }
  }
});

writeJson("companion/business-vocabularies.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/business-vocabularies.schema.json",
  title: "Shared Business Vocabularies",
  type: "object",
  required: ["vocabularies"],
  additionalProperties: true,
  properties: {
    description: nonEmptyText,
    vocabularies: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "targets", "exhaustive", "values"],
        additionalProperties: true,
        properties: {
          id: nonEmptyText,
          exhaustive: { type: "boolean" },
          targets: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["concept"],
              additionalProperties: true,
              properties: { concept: nonEmptyText, relationship: nonEmptyText }
            }
          },
          values: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["value", "definition"],
              additionalProperties: true,
              properties: { value: nonEmptyText, definition: nonEmptyText }
            }
          }
        }
      }
    }
  }
});

writeJson("companion/country-profile.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/country-profile.schema.json",
  title: "Country / Domain Knowledge Profile",
  type: "object",
  required: ["profile_id", "annotations"],
  additionalProperties: true,
  properties: {
    profile_id: nonEmptyText,
    country_code: nonEmptyText,
    description: nonEmptyText,
    annotations: {
      type: "array",
      items: {
        type: "object",
        required: ["concept", "local_definition"],
        additionalProperties: true,
        properties: {
          concept: nonEmptyText,
          relationship: nonEmptyText,
          local_definition: nonEmptyText,
          labels: { type: "object", additionalProperties: nonEmptyText },
          local_terms: {
            type: "object",
            additionalProperties: { type: "array", items: nonEmptyText }
          }
        }
      }
    },
    value_terms: { type: "array", items: { type: "object" } },
    vocabularies: { type: "array", items: { type: "object" } }
  }
});

writeJson("companion/derivations.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/derivations.schema.json",
  title: "Descriptive Semantic Derivations Catalog",
  type: "object",
  required: ["registry_id", "derivations"],
  additionalProperties: true,
  properties: {
    registry_id: nonEmptyText,
    version: nonEmptyText,
    status: nonEmptyText,
    description: nonEmptyText,
    source_provenance: { type: "object" },
    derivations: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "name", "output", "inputs", "formula_description"],
        additionalProperties: true,
        properties: {
          id: nonEmptyText,
          name: nonEmptyText,
          portability: nonEmptyText,
          source_method_refs: { type: "array", items: nonEmptyText },
          output: {
            type: "object",
            required: ["concept"],
            additionalProperties: true,
            properties: {
              concept: nonEmptyText,
              relationship: nonEmptyText,
              value_type_or_entity: nonEmptyText
            }
          },
          inputs: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["concept"],
              additionalProperties: true,
              properties: {
                concept: nonEmptyText,
                relationship: nonEmptyText,
                role: nonEmptyText
              }
            }
          },
          formula_description: nonEmptyText,
          unit_and_scale_rules: { type: "array", items: nonEmptyText },
          conditions_and_guards: { type: "array", items: nonEmptyText }
        }
      }
    }
  }
});

writeJson("companion/business-rules.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/business-rules.schema.json",
  title: "Enterprise Business Rules Catalog",
  type: "object",
  required: ["registry_id", "rules"],
  additionalProperties: true,
  properties: {
    registry_id: nonEmptyText,
    version: nonEmptyText,
    status: nonEmptyText,
    description: nonEmptyText,
    rules: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "kind", "severity", "statement", "applies_to", "on_violation"],
        additionalProperties: true,
        properties: {
          id: nonEmptyText,
          kind: { type: "string", enum: ["consistency", "plausibility", "non_derivation", "other"] },
          severity: { type: "string", enum: ["error", "review", "warning", "info"] },
          statement: nonEmptyText,
          applies_to: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["concept"],
              additionalProperties: true,
              properties: { concept: nonEmptyText, relationship: nonEmptyText }
            }
          },
          related_derivations: { type: "array", items: nonEmptyText },
          on_violation: nonEmptyText
        }
      }
    }
  }
});

writeJson("companion/external-standards.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/external-standards.schema.json",
  title: "External Standards Alignment Catalog",
  type: "object",
  required: ["registry_id", "standards"],
  additionalProperties: true,
  properties: {
    registry_id: nonEmptyText,
    version: nonEmptyText,
    status: nonEmptyText,
    description: nonEmptyText,
    standards: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "name", "publisher", "alignment", "applies_to", "note"],
        additionalProperties: true,
        properties: {
          id: nonEmptyText,
          name: nonEmptyText,
          publisher: nonEmptyText,
          identifier: nonEmptyText,
          alignment: { enum: ["asserted", "declared_by_definition", "candidate"] },
          country_code: nonEmptyText,
          applies_to: { type: "array", minItems: 1, items: { type: "object" } },
          note: nonEmptyText
        }
      }
    }
  }
});

writeJson("companion/reference-data.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/reference-data.schema.json",
  title: "Country / Domain Reference Data Recognition Lists",
  type: "object",
  required: ["reference_data_id", "lists"],
  additionalProperties: true,
  properties: {
    reference_data_id: nonEmptyText,
    version: nonEmptyText,
    status: nonEmptyText,
    country_code: nonEmptyText,
    lists: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "concept", "name_relationship", "note", "values"],
        additionalProperties: true,
        properties: {
          id: nonEmptyText,
          concept: nonEmptyText,
          name_relationship: nonEmptyText,
          parent: {
            type: "object",
            required: ["list", "relationship", "resolution"],
            properties: {
              list: nonEmptyText,
              relationship: nonEmptyText,
              resolution: { enum: ["resolved", "unresolved"] }
            }
          },
          note: nonEmptyText,
          values: { type: "array", minItems: 1, items: { type: "object", required: ["name"] } }
        }
      }
    }
  }
});

writeJson("companion/field-status.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/field-status.schema.json",
  title: "Source & Downstream Contract Field Status Ledger",
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    required: ["source", "source_field", "status", "notes"],
    additionalProperties: true,
    properties: {
      source: nonEmptyText,
      source_field: nonEmptyText,
      status: { enum: ["MAPPED", "IGNORED", "ENRICHMENT_INPUT", "UNRESOLVED", "GAP", "DEPRECATED"] },
      concept: { type: ["string", "null"] },
      relationship: { type: ["string", "null"] },
      notes: nonEmptyText
    }
  }
});

writeJson("companion/vocabulary-status.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/vocabulary-status.schema.json",
  title: "Downstream Contract Vocabulary Correspondence Status",
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    required: ["source_vocabulary", "status", "notes"],
    additionalProperties: true,
    properties: {
      source_vocabulary: nonEmptyText,
      status: { enum: ["SHARED", "PARTIAL", "REUSED", "APPLICATION", "UNRESOLVED"] },
      vocabulary: { type: ["string", "null"] },
      notes: nonEmptyText
    }
  }
});

writeJson("companion/semantic-gaps.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/semantic-gaps.schema.json",
  title: "Semantic Gaps Inventory",
  type: "array",
  items: {
    type: "object",
    required: ["gap_id", "observed_meaning", "reason", "blocking"],
    additionalProperties: true,
    properties: {
      gap_id: nonEmptyText,
      use_case: { type: ["string", "null"] },
      source: { type: ["string", "null"] },
      source_field: { type: ["string", "null"] },
      observed_meaning: nonEmptyText,
      candidate_domain: { type: ["string", "null"] },
      candidate_concept: { type: ["string", "null"] },
      reason: nonEmptyText,
      blocking: { type: "boolean" }
    }
  }
});

const pointSchema = {type:"array", minItems:2, maxItems:2, items:{type:"number"}};
const lensSchema = {
  type:"object", required:["label","focus","caption","include"], additionalProperties:false,
  properties:{id:nonEmptyText, label:nonEmptyText, focus:nonEmptyText, caption:nonEmptyText,
    include:{type:"array", minItems:1, items:nonEmptyText},
    positions:{type:"object",additionalProperties:pointSchema},
    routes:{type:"object",additionalProperties:{type:"object",required:["points"],properties:{
      points:{type:"array",items:pointSchema}, label:pointSchema
    }}}
  }
};
writeJson("companion/viewpoints.schema.json", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://denotia.io/schemas/ontology-viewer/schemas/companion/viewpoints.schema.json",
  title: "Curated Domain Viewpoints",
  type: "object",
  required: ["viewpoints"],
  additionalProperties: false,
  properties: {
    version: nonEmptyText,
    viewpoints: {oneOf:[
      {type:"array",minItems:1,items:{...lensSchema,required:["id",...lensSchema.required]}},
      {type:"object",minProperties:1,additionalProperties:lensSchema}
    ]}
  }
});

console.log("Wrote 12 companion JSON Schemas to packages/core/src/schemas/companion/.");

// Pre-compile all offline JSON Schemas into a CSP-safe ESM module.
const Ajv2020 = typeof Ajv2020Module === "function" ? Ajv2020Module : Ajv2020Module.default;
const standaloneCode =
  typeof standaloneCodeModule === "function" ? standaloneCodeModule : standaloneCodeModule.default;
const addFormats = typeof addFormatsModule === "function" ? addFormatsModule : addFormatsModule.default;

const ajv = new Ajv2020({
  allErrors: true,
  strict: false,
  validateFormats: true,
  code: { source: true, esm: true }
});
addFormats(ajv);
ajv.addFormat("iri", /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]*$/);

const readSchema = (rel) => JSON.parse(readFileSync(resolve(schemasDir, rel), "utf8"));
const sCore03 = readSchema("ossie/0.3.0.dev0/ossie-schema.json");
const sOnt03 = readSchema("ossie/0.3.0.dev0/ontology.json");
const sMap03 = readSchema("ossie/0.3.0.dev0/mapping.json");

ajv.addSchema(sCore03);
ajv.addSchema({
  ...sCore03,
  $id: "https://raw.githubusercontent.com/apache/ossie/main/core-spec/ossie-schema.json"
});
ajv.addSchema(sOnt03);
ajv.addSchema({
  ...sOnt03,
  $id: "https://raw.githubusercontent.com/apache/ossie/main/ontology/ontology.json"
});
ajv.addSchema(sMap03);
ajv.addSchema({
  ...sMap03,
  $id: "https://raw.githubusercontent.com/apache/ossie/main/ontology/mapping.json"
});

for (const rel of [
  "ossie/0.2.0.dev0/ossie-schema.json",
  "ossie/0.2.0.dev0/ontology.json",
  "ossie/0.2.0.dev0/mapping.json",
  "companion/model.schema.json",
  "companion/glossary.schema.json",
  "companion/business-vocabularies.schema.json",
  "companion/country-profile.schema.json",
  "companion/derivations.schema.json",
  "companion/business-rules.schema.json",
  "companion/external-standards.schema.json",
  "companion/reference-data.schema.json",
  "companion/field-status.schema.json",
  "companion/vocabulary-status.schema.json",
  "companion/semantic-gaps.schema.json",
  "companion/viewpoints.schema.json"
]) {
  ajv.addSchema(readSchema(rel));
}

const exportMap = {
  ossie_ontology_03: "https://github.com/apache/ossie/ontology/ontology.json",
  ossie_ontology_02: "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/ontology.json",
  ossie_semantic_model_03: "https://github.com/apache/ossie/core-spec/ossie-schema.json",
  ossie_semantic_model_02:
    "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/ossie-schema.json",
  ossie_mapping_03: "https://github.com/apache/ossie/ontology/mapping.json",
  ossie_mapping_02: "https://denotia.io/schemas/ontology-viewer/schemas/ossie/0.2.0.dev0/mapping.json",
  companion_model_registry:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/model.schema.json",
  companion_glossary:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/glossary.schema.json",
  companion_vocabularies:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/business-vocabularies.schema.json",
  companion_profile:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/country-profile.schema.json",
  companion_derivations:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/derivations.schema.json",
  companion_business_rules:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/business-rules.schema.json",
  companion_external_standards:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/external-standards.schema.json",
  companion_reference_data:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/reference-data.schema.json",
  companion_field_status:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/field-status.schema.json",
  companion_vocabulary_status:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/vocabulary-status.schema.json",
  companion_semantic_gaps:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/semantic-gaps.schema.json",
  companion_viewpoints:
    "https://denotia.io/schemas/ontology-viewer/schemas/companion/viewpoints.schema.json"
};

const runtimeImport = (name, modulePath) => {
  const specifier = modulePath.endsWith(".js") ? modulePath : `${modulePath}.js`;
  return `import ${name}Module from "${specifier}";\nconst ${name} = typeof ${name}Module === "function" ? ${name}Module : ${name}Module.default;`;
};
const code = standaloneCode(ajv, exportMap)
  .replace(
    /import (\w+) from "(ajv\/dist\/runtime\/[^"]+)";/g,
    (_match, name, modulePath) => runtimeImport(name, modulePath)
  )
  .replace(
    /const (\w+) = require\("(ajv\/dist\/runtime\/[^"]+)"\)\.default;/g,
    (_match, name, modulePath) => runtimeImport(name, modulePath)
  );
if (/\brequire\s*\(|\bexports\./.test(code)) {
  throw new Error("Ajv standalone validators contain unsupported CommonJS runtime references.");
}
writeFileSync(resolve(schemasDir, "compiled-validators.js"), code, "utf8");

const dtsLines = [
  'import type { ValidateFunction } from "ajv";',
  ...Object.keys(exportMap).map((k) => `export declare const ${k}: ValidateFunction;`),
  ""
].join("\n");
writeFileSync(resolve(schemasDir, "compiled-validators.d.ts"), dtsLines, "utf8");
console.log("Generated CSP-safe standalone Ajv validators (compiled-validators.js).");
