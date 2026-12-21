# 05 — Validation and Import Specification

## 1. Multi-Source Workspace Ingestion (`REQ-IMP-001`..`003`)
The import pipeline runs inside `workspace.worker.ts` and accepts:
1. **Individual or multi-select files** (`.yaml`, `.yml`, `.json`),
2. **Directory trees** (`webkitdirectory` / `FileSystemDirectoryHandle`) preserving POSIX-normalized `relativePath` (e.g., `semantic-model/lease/lease.ontology.yaml`),
3. **`.zip` archives** unpacked in memory with path-traversal (`..`), duplicate-path, file-count ($\le 2{,}000$), and uncompressed byte-size ($\le 100\text{ MB}$ default) safety limits. Duplicate paths follow the host filesystem's case behavior: Windows imports reject case-only collisions, while case-sensitive hosts preserve distinct paths.

### 1.1 Document Kind & Version Auto-Detection (`REQ-IMP-006`, `REQ-IMP-007`)
Apache Ossie documents intentionally omit a top-level `kind` property (`ossie/ontology/ontology.md`). After parsing YAML/JSON into an AST, the detector classifies each document deterministically by root keys:

| Detected Kind | Root Signature | Schema Validation Target |
|---|---|---|
| `ossie_ontology` | Object with `ontology` array | `ontology/ontology.json` (`0.3.0.dev0` or `0.2.0.dev0` profile) |
| `ossie_semantic_model` | Object with `datasets` array | `core-spec/ossie-schema.json` (`0.3.0.dev0` or `0.2.0.dev0` profile) |
| `ossie_mapping` | Object with `concept_mappings` and `ontology_ref` | `ontology/mapping.json` (strict when `semantic_model_ref` present; draft-correspondence profile when `semantic_model_ref` omitted) |
| `companion_model_registry` | Object with `model.domains` array (`model.yaml`) | `companion/model.schema.json` |
| `companion_glossary` | Object with `terms` array (`glossary.yaml`) | `companion/glossary.schema.json` |
| `companion_vocabularies` | Object with `vocabularies` array (`business-vocabularies.yaml`) | `companion/business-vocabularies.schema.json` |
| `companion_profile` | Object with `profile_id` and `annotations` (`profile.yaml`) | `companion/country-profile.schema.json` |
| `companion_derivations` | Object with `derivations` array and `registry_id` | `companion/derivations.schema.json` |
| `companion_business_rules` | Object with `rules` array and `registry_id` | `companion/business-rules.schema.json` |
| `companion_external_standards` | Object with `standards` array and `registry_id` | `companion/external-standards.schema.json` |
| `companion_reference_data` | Object with `reference_data_id` and `lists` | `companion/reference-data.schema.json` |
| `companion_semantic_gaps` | Top-level array of objects containing `gap_id` | `companion/semantic-gaps.schema.json` |
| `companion_field_status` | Top-level array of objects containing `source_field` and `status` | `companion/field-status.schema.json` |
| `companion_vocabulary_status` | Top-level array of objects containing `source_vocabulary` and `status` | `companion/vocabulary-status.schema.json` |
| `companion_viewpoints` | Object with `viewpoints` map/array (`views.yaml` / `*.views.json`) | `companion/viewpoints.schema.json` |
| `unknown_document` | Any other valid YAML/JSON document | Retained losslessly in `documents[]` with `IMP_UNKNOWN_DOC_SHAPE` warning |

---

## 2. Four-Stage Validation Pipeline & Rule Catalog (`REQ-IMP-004`)
Validation never mutates input documents and never makes HTTP requests. Every diagnostic conforms to `#/$defs/diagnostic` in `contracts/canonical-model.schema.json`.

### Stage 1 — Lexical & Syntax Checks (`fatal` / `error`)
- **`SYN_PARSE_ERROR` (`fatal`):** Malformed YAML or JSON syntax; reports exact parser line/column and quarantines only the broken file so sibling files still load.
- **`SYN_DUPLICATE_KEY` (`error`):** Duplicate mapping keys in the same YAML/JSON object (matching Apache Ossie's `UniqueKeyLoader` requirement).
- **`SYN_NON_JSON_EXTENSION_VALUE` (`error`):** Non-JSON-representable scalar (YAML native timestamp/date tag or `NaN`/`Infinity`) inside `nonportable_extensions[].data` (matching `ossie/validation/validate.py`).

### Stage 2 — Offline Schema & Version Checks (`error` / `warning` / `info`)
- **`SCH_SCHEMA_VIOLATION` (`error`):** Ajv Draft 2020-12 validation failure mapped back through the YAML CST node table to exact `startLine`/`startColumn`.
- **`SCH_LEGACY_VERSION` (`warning`):** Document uses `version: "0.2.0.dev0"` instead of upstream `"0.3.0.dev0"`; validated against the `0.2.0.dev0` compatibility schema and normalized normally.
- **`SCH_DEPRECATED_EMBEDDED_MAPPING` (`info`):** Ontology document uses deprecated `ontology_mappings` array (`ontology.json`); accepted and normalized while recommending standalone `mapping.json` documents.
- **`SCH_DRAFT_MAPPING_NO_SEMANTIC_MODEL` (`info`):** Mapping document omits `semantic_model_ref` (e.g., draft source correspondence like `asset-catalog.mapping.yaml`); marked `isDraftUnbacked: true` in canonical graph.
- **`SCH_UNKNOWN_EXTENSION_FIELD` (`warning`):** Unrecognized property retained under `node.extensions` (`REQ-IMP-005`) rather than dropped.

### Stage 3 — Apache Ossie Semantic Cross-Reference Rules (Parity with `ossie/validation/validate.py` & `ontology.md`)
- **Ontology Rules:**
  - **`ONT_DUPLICATE_CONCEPT` (`error`):** Duplicate `concept` name within an ontology (or across a `model.yaml` governed registry).
  - **`ONT_RESERVED_BUILTIN_REDECLARED` (`error`):** User concept redeclares one of the 8 built-in names (`Any`, `Boolean`, `Date`, `DateTime`, `Decimal`, `Float`, `Integer`, `String`).
  - **`ONT_DUPLICATE_RELATIONSHIP` (`error`):** Duplicate `relationships[].name` under the same concept.
  - **`ONT_UNRESOLVED_EXTENDS` (`error`):** `extends` entry does not resolve to a declared or built-in concept in scope.
  - **`ONT_EXTENDS_CYCLE` (`error`):** Cycle detected in `extends` supertype graph.
  - **`ONT_EXTENDS_KIND_MISMATCH` (`error`):** `EntityType` extends a `ValueType` or vice versa, or a `ValueType` fails to directly/transitively extend a built-in value type (`ontology.md#extends`).
  - **`ONT_INVALID_IDENTIFY_BY` (`error`):** `identify_by` names an undeclared relationship, or names a non-binary relationship (`arity !== 2`).
  - **`ONT_UNRESOLVED_ROLE_CONCEPT` (`error`):** `roles[].concept` does not resolve to a declared or built-in concept.
  - **`ONT_AMBIGUOUS_REPEATED_ROLE` (`error`):** The same concept plays multiple roles in one relationship (including Role 0) without a distinguishing `role.name` (`ontology.md#roles`).
  - **`ONT_INVALID_MULTIPLICITY` (`error`):** `OneToOne` declared on a unary (`arity === 1`) or ternary+ (`arity >= 3`) relationship, or `ManyToOne` declared on a unary relationship.
  - **`ONT_INVALID_PREFIX_OR_QNAME` (`error`):** `iri` uses `prefix:local` QName whose `prefix` is not declared in top-level `prefixes` (unless `iri` is a valid full IRI scheme like `http://`, `https://`, `urn:`).
  - **`ONT_VERBALIZES_UNBOUND_PLACEHOLDER` (`warning`):** `verbalizes` placeholder `{Foo}` or `{Foo:bar}` does not match any role player/role name on the relationship.
- **Logical Semantic Model Rules:**
  - **`SM_DUPLICATE_NAME` (`error`):** Duplicate dataset name, model-scoped metric name, relationship name, or colliding `field`/`metric` name within the same dataset (`ossie-schema.json` shared namespace rule).
  - **`SM_UNRESOLVED_KEY_COLUMN` (`error`):** `primary_key` or `unique_keys` names an undeclared field on the dataset.
  - **`SM_INVALID_RELATIONSHIP` (`error`):** `from`/`to` dataset missing, `from_columns`/`to_columns` missing on target datasets, or `from_columns.length !== to_columns.length`.
  - **`SM_OPAQUE_EXPRESSION` (`info`):** Field or metric lacks portable `expression.sql` and relies solely on `nonportable_dialects`, or `sql` uses unparseable construct (`REQ-DER-005`).
- **Mapping Rules:**
  - **`MAP_UNRESOLVED_DOCUMENT_REF` (`error` / `warning`):** `ontology_ref` or `semantic_model_ref` cannot be matched by `iri` relative path or logical `name` in the imported workspace (`warning` if user imported a single file in isolation; `error` if target file is present with mismatched `name`).
  - **`MAP_UNRESOLVED_CONCEPT_OR_REL` (`error`):** `concept_mappings[].concept`, `referent_mappings[].relationship`, or `link_mappings[].relationship` is not declared on the target concept (or inherited via `extends`).
  - **`MAP_LINK_ARITY_MISMATCH` (`error`):** A `link_mappings` tree node at depth $d$ names a `relationship` whose ontology arity $\neq d$ (`ontology.md#link-mappings`).
  - **`MAP_ENTITY_REQUIRES_REFERENT` (`error`):** Direct `expression` used without `referent_mappings` on an `EntityType` that lacks a simple single-ValueType `identify_by` identifier.
  - **`MAP_UNRESOLVED_DATASET_FIELD` (`error`):** When paired `semantic_model` is loaded, a mapping `expression` references `DATASET.field` not declared in that semantic model.

### Stage 4 — Companion Artifact & Semantic Lint Checks (`error` / `warning`)
- **`CMP_DOMAIN_DEP_VIOLATION` (`warning`):** Concept in domain `A` references a concept in domain `B` when `B` is not in `A`'s `depends_on` list in `model.yaml`.
- **`CMP_UNRESOLVED_TARGET` (`error`):** Glossary term, vocabulary target, profile annotation, descriptive derivation input/output, business rule `applies_to`, external standard `applies_to`, or curated viewpoint `focus`/`includedNodeIds` references a non-existent `concept` or `relationship`.
- **`CMP_GLOSSARY_DUPLICATE_TERM` (`error`):** Duplicate normalized preferred term or synonym in `glossary.yaml`.
- **Semantic "Compiles-but-Misbehaves" Lints (inspired by `open-ontology`'s `lint()` pass):**
  - **`LNT_ORPHAN_CONCEPT` (`warning`):** Declared `Concept` has zero outgoing relationships, zero incoming role participations, zero subtypes/supertypes (beyond implicit `Any`), and zero mappings.
  - **`LNT_UNMAPPED_IDENTIFYING_REL` (`warning`):** A `ConceptMapping` maps an `EntityType` in `link_mappings`, or maps non-identifying relationships, while one of its `identify_by` relationships has no `referent_mapping`.
  - **`LNT_DERIVATION_UNBOUND_ROLE` (`warning`):** An ontology `derived_by` or `requires` expression references an identifier that matches neither a role variable nor a declared `<Concept>.<relationship>` path.
  - **`LNT_DEAD_METRIC_OR_FIELD` (`info`):** Hidden semantic-model field (`extended_metadata.hidden: true`) is not referenced by any `primary_key`, `unique_keys`, `Dataset.Relationship`, `Metric`, or `OntologyMapping`.
