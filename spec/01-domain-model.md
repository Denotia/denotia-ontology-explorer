# 01 — Canonical Domain Model

## 1. Purpose and Design Principles
The Canonical Domain Model (`contracts/canonical-model.schema.json`) is the single, immutable, UI-independent in-memory graph produced by the ingestion pipeline (`ADR-002`). All UI screens, Cytoscape graph projections, accessible tables (`ADR-003`), search indices, lineage traversals, and exports are pure projections over this model.

Three non-negotiable invariants govern the canonical model:
1. **Lossless Representation:** Every imported construct—including n-ary relationships, unary flags, compound `identify_by` keys, nested `referent_mappings`, recursive `link_mappings` trees, `annotations`, `nonportable_extensions`, and unrecognized fields—is preserved without flattening away semantics.
2. **Three-Layer + Companion Separation (`ADR-004`):** Every node and edge declares its architectural `layer` (`ontological`, `logical`, `physical`, or `companion`) so projections never conflate a business concept with a logical SQL dataset or physical table.
3. **Mandatory Provenance:** Every node, edge, assertion, constraint, and diagnostic carries a `SourceLocation` pointing to the exact document, JSON/YAML path, 1-based start/end line and column, and character offsets—except synthesized Ossie built-in primitives, which carry `origin: "builtin"`.

---

## 2. Architectural Layers (`LayerKind`)
| Layer | Value | Source Artifacts | Primary Constructs |
|---|---|---|---|
| **Ontological** | `"ontological"` | `*.ontology.yaml` (`ontology/ontology.json`) | `Ontology`, `Concept` (`EntityType`, `ValueType`, `BuiltIn`), `OntologyRelationship` (unary / binary / $n$-ary), `Constraint` (`requires`), `Derivation` (`derived_by`) |
| **Logical** | `"logical"` | `*.semantic_model.yaml` (`core-spec/ossie-schema.json`), `*.mapping.yaml` (`ontology/mapping.json`), embedded `ontology_mappings` | `SemanticModel`, `Dataset`, `Field`, `DatasetRelationship`, `Metric` (dataset-scoped & model-scoped), `OntologyMapping`, `ConceptMapping`, `LinkMappingNode` |
| **Physical** | `"physical"` | `dataset.source`, `nonportable_dialects`, `field-status.yaml` | `PhysicalRelation` (`DATABASE.SCHEMA.TABLE` or SQL source), `SourceFieldLedgerEntry`, `ExternalSystem` (only when explicitly evidenced) |
| **Companion** | `"companion"` | `model.yaml`, `glossary.yaml`, `business-vocabularies.yaml`, `profiles/**/*.yaml`, `derivations/*.yaml`, `rules/*.yaml`, `standards/*.yaml`, `reference-data/**/*.yaml`, `semantic-gaps.yaml` | `Domain`, `GlossaryTerm`, `Vocabulary`, `VocabularyValue`, `Profile`, `ProfileAnnotation`, `DescriptiveDerivation`, `BusinessRule`, `ExternalStandard`, `ReferenceDataList`, `SemanticGap` |

---

## 3. Canonical Identifier Scheme
Because workspaces can load multiple standalone ontologies (`flights.ontology.yaml`, `foaf_owl_import.yaml`), enterprise multi-domain registries (`example.lease.lease`), semantic models, and companion catalogs simultaneously, every canonical node ID MUST be deterministic, workspace-unique, and collision-free:

- **Built-in Concepts:** `builtin:<ConceptName>` for the 8 Apache Ossie built-ins (`Any`, `Boolean`, `Date`, `DateTime`, `Decimal`, `Float`, `Integer`, `String`).
- **Domain (from `model.yaml` or Ontology container):** `domain:<domainIdOrOntologyName>`
- **Ontology Concept:**
  - When concept names are already globally namespace-qualified inside a governed `model.yaml` registry (e.g., `example.lease.lease`): `concept:<conceptName>` (with alias resolution from `(ontologyName, conceptName)`).
  - When concept names are ontology-local (e.g., `Flight` in `Flights`, `Person` in `foaf`): `concept:<ontologyName>::<conceptName>`.
  - Display routing uses `encodeURIComponent(node.id)` in `/concept/:conceptId`, with human-friendly lookup aliases when unambiguous.
- **Ontology Relationship:** `<ownerConceptId>#rel:<relationshipName>` (matching Ossie's `<Concept>.<relationship>` dot-identification rule, e.g., `Flight.operated_by` or `example.lease.lease.asset`).
- **Semantic Model:** `smodel:<modelName>`
- **Logical Dataset:** `dataset:<modelName>::<datasetName>`
- **Logical Field:** `field:<modelName>::<datasetName>.<fieldName>`
- **Dataset-Scoped Metric:** `metric:<modelName>::<datasetName>.<metricName>`
- **Model-Scoped Metric:** `metric:<modelName>::<metricName>`
- **Physical Relation:** `phys:<normalizedSourceIdentifier>` (linked from `Dataset.source`)
- **Ontology Mapping Document:** `mapping:<mappingName>`
- **Companion Nodes:** `glossary:<termKey>`, `vocab:<vocabId>`, `vocabval:<vocabId>::<value>`, `profile:<profileId>`, `drv:<derivationId>`, `rule:<ruleId>`, `std:<standardId>`, `reflist:<refDataId>::<listId>`, `gap:<gapId>`.

---

## 4. Core Node Specifications

### 4.1 Ontology `Concept` Node (`kind: "concept"`)
Models an `OntologyComponent` in `ontology/ontology.json` or an Ossie built-in primitive:
- `conceptType`: `"EntityType" | "ValueType" | "BuiltIn"`
- `ontologyId`: owning ontology node ID (`null` for built-ins)
- `domainId`: owning domain ID when registered in `model.yaml` (`null` otherwise)
- `localName`: declared `concept` string (e.g., `"Flight"` or `"example.lease.lease"`)
- `preferredLabel`: resolved display label in priority order:
  1. Glossary preferred `term` targeting the concept (without narrowing `relationship`),
  2. `annotations["rdfs:label"]` / `annotations["skos:prefLabel"]` if string,
  3. humanized `localName` (preserving original `localName` as `qualifiedName` subtitle).
- `description`: exact `description` string or `null`
- `iri`: `{ raw: string, expanded: string | null, prefix: string | null }` when `iri` is present (resolved against ontology-level `prefixes`)
- `extendsIds`: ordered list of supertype `Concept` node IDs. Note:
  - In Ossie semantics, every `EntityType` with empty `extends` implicitly has supertype `builtin:Any` (stored as an edge with `origin: "implicit_builtin"` so explicit vs. implicit supertypes remain distinguishable).
  - Every `ValueType` must directly or transitively extend one of the 7 built-in value types (`Boolean`, `Date`, `DateTime`, `Decimal`, `Float`, `Integer`, `String`).
- `identifyByRelationshipIds`: ordered list of `OntologyRelationship` IDs declared in `identify_by` (`identityKind`: `"none" | "simple" | "compound"`).
- `requires`: array of `{ expression: string, provenance: SourceLocation }`
- `derivedBy`: array of `{ expression: string, referencedIds: string[], parseStatus: "parsed" | "opaque", provenance: SourceLocation }`
- `aiContext`: normalized `{ instructions?: string, synonyms: string[], examples: string[], rawExtras?: Record<string, unknown> }`
- `annotations`: lossless `Record<string, unknown>`

### 4.2 `OntologyRelationship` Node (`kind: "ontology_relationship"`)
**Critical Modeling Rule:** In Apache Ossie, relationships can be **unary** (`Flight.canceled` — 1 role), **binary** (`Flight.operated_by(Carrier)` — 2 roles), or **ternary / $n$-ary** (`Flight.registers_longitude_series(DateTime, DegreesLongitude)` or `Store.ships_to_in_days(Store:destination, NrDays)` — 3+ roles), and relationships themselves carry `derived_by`, `requires`, `verbalizes`, `multiplicity`, `iri`, `annotations`, mappings, glossary terms, and profile annotations!

Therefore, every Ossie ontology relationship MUST be normalized as a **first-class canonical node (`kind: "ontology_relationship"`)** plus role edges—NOT merely a lossy binary `{source, target}` edge:
- `ownerConceptId`: the `Concept` under which the relationship is declared (always plays Role `0`).
- `name`: local relationship name; `qualifiedName`: `<OwnerConcept>.<name>`.
- `arity`: integer $\ge 1$ (`1 + roles.length`).
- `roles`: ordered array of `RoleBinding`:
  - Role `0`: `{ position: 0, conceptId: ownerConceptId, roleName: null, implicitFirstRole: true }`
  - Roles `1..n-1`: `{ position: i, conceptId: targetConceptId, roleName: role.name ?? null, implicitFirstRole: false, annotations: role.annotations ?? {}, provenance }`
- `multiplicity`: `"ManyToOne" | "OneToOne" | null`
  - **Semantic distinction:** When `multiplicity` is `null`/omitted on an Ontology `Relationship`, links have unconstrained set semantics (many-to-many). By contrast, when `cardinality` is omitted on a Logical Semantic Model `Dataset.Relationship`, Ossie defaults it to `"ManyToOne"`. The canonicalizer MUST NOT confuse these two defaults!
- `isIdentifying`: boolean (`true` if listed in `ownerConcept.identify_by`).
- `verbalizes`: array of parsed `VerbalizationTemplate`:
  - `raw`: exact string (e.g., `"{Airport} has average- departure {Delay}"` or `"{Store} ships to {Store:destination} in {NrDays}"`)
  - `tokens`: sequence of literal text segments, constraint-hyphen markers (`"average-"`), and bound role placeholders (`{ placeholder: "{Store:destination}", rolePosition: 1, conceptId, roleName: "destination" }`).
- `requires` and `derivedBy`: structured expression arrays with parsed dependency edges (`isRecursive: true` when self-referencing, e.g., `Person.ancestor_of`).

*Graph Projection Note:* For clean visual rendering on binary relationships (`arity === 2`), Concept Graph projections collapse `Concept A → OntologyRelationship → Concept B` into a single visual compound edge by default. Unary relationships appear as flags; $n$-ary relationships retain a labeled circular connector with ordered roles. Presentation never changes the canonical declaration.

### 4.3 Logical Semantic Model Nodes (`SemanticModel`, `Dataset`, `Field`, `DatasetRelationship`, `Metric`)
Directly mirror `core-spec/ossie-schema.json`:
- `Dataset` (`kind: "dataset"`): `source` string, `primaryKey: string[]`, `uniqueKeys: string[][]`, `description`, `aiContext`, `nonportableExtensions`, and `BACKED_BY_PHYSICAL` edge to `PhysicalRelation`.
- `Field` (`kind: "field"`): `datasetId`, `name`, `displayName`, `label`, `datatype` (`String | Integer | Decimal | Float | Boolean | Date | Time | DateTime | DateTimeTz | Opaque | null`), `dimension` (`{ isTime: boolean, effectiveIsTime: boolean }` computed per `ossie-schema.json` rules), `expression` (`{ sql?: string, nonportableDialects: DialectExpression[] }`), `extendedMetadata` (`defaultAggregation`, `defaultTimeGranularity`, `hidden`, `groupLabels`).
- `DatasetRelationship` (`kind: "dataset_relationship"`): `fromDatasetId`, `toDatasetId`, `fromColumns`, `toColumns`, `declaredCardinality`, `effectiveCardinality` (defaults to `"ManyToOne"` when omitted).
- `Metric` (`kind: "metric"`): `scope` (`"dataset" | "model"`), `ownerId` (`datasetId` or `semanticModelId`), `name`, `displayName`, `datatype`, `expression`, `extendedMetadata` (`desiredDirection`, `hidden`, `groupLabels`), and parsed `REFERENCES_FIELD` / `EVALUATES_METRIC` (`AGG(...)`) edges.

### 4.4 Mapping Nodes (`OntologyMapping`, `ConceptMapping`, `LinkMappingNode`)
Preserve the exact structure of `ontology/mapping.json` (and deprecated embedded `ontology_mappings`):
- `OntologyMapping` (`kind: "ontology_mapping"`): `isEmbeddedDeprecated: boolean`, `isDraftUnbacked: boolean` (`true` when `semantic_model_ref` is omitted in draft correspondence files like `asset-catalog.mapping.yaml`), `ontologyRef`, `semanticModelRef`.
- `ConceptMapping`: binds `targetConceptId` to:
  - `objectMappings`: each containing either a direct SQL `expression` (for ValueTypes or simple-identified EntityTypes) or a recursive tree of `referentMappings` (`{ relationshipId, expression?, referentMappings? }`) tracing how compound or foreign-entity keys are constructed from `DATASET.field` columns.
  - `linkMappings`: recursive tree (`children[]`) where depth $d \ge 1$ corresponds to role tuple prefix length $d$; any tree node naming a `relationship` asserts a mapping to an `OntologyRelationship` of arity $d$, binding each ancestor node's `object_mapping` to Role $0..d-2$ and the current node's `object_mapping` to Role $d-1$.

### 4.5 Companion Semantic Nodes
When enterprise companion files are imported (`model.yaml` or standalone YAML/JSON):
- `Domain` (`kind: "domain"`): `namespace` (e.g., `example.lease`), `ontologyDocumentId`, `dependsOnDomainIds[]`.
- `GlossaryTerm` (`kind: "glossary_term"`): `term`, `synonyms[]`, `targetConceptId`, `targetRelationshipId?`, `definition`, `status` (`curated | ai_generated | derived | null`).
- `Vocabulary` (`kind: "vocabulary"`) & `VocabularyValue` (`kind: "vocabulary_value"`): `exhaustive: boolean`, `targets[]` (`conceptId` + optional `relationshipId`), `values[]` (`value`, `definition`, localized terms).
- `Profile` (`kind: "profile"`): `profileId`, `countryCode`, `description`, `annotations[]` (`targetConceptId`, `targetRelationshipId?`, `localDefinition`, `labels: Record<lang, string>`, `localTerms: Record<lang, string[]>`).
- `DescriptiveDerivation` (`kind: "descriptive_derivation"`): `derivationId`, `name`, `status: "descriptive_non_executable"`, `portability`, `output`, `inputs[]` (`conceptId`, `relationshipId?`, `role`), `formulaDescription`, `unitAndScaleRules[]`, `conditionsAndGuards[]`, `sourceMethodRefs[]`.
- `BusinessRule` (`kind: "business_rule"`): `ruleId`, `ruleKind` (`consistency | plausibility | non_derivation | other`), `severity` (`error | review | warning | info`), `countryCode?`, `statement`, `appliesTo[]`, `relatedDerivationIds[]`, `onViolation`.
- `ExternalStandard` (`kind: "external_standard"`): `standardId`, `name`, `publisher`, `identifier?`, `alignment` (`asserted | declared_by_definition | candidate`), `countryCode?`, `appliesTo[]`, `note`.
- `ReferenceDataList` (`kind: "reference_data_list"`): `referenceDataId`, `countryCode`, `targetConceptId`, `parentResolution` (`resolved | unresolved | none`), `nonInferenceNote`, `valuesCount`, `sampleValues`.
- `SemanticGap` (`kind: "semantic_gap"`): `gapId`, `useCase?`, `source?`, `sourceField?`, `observedMeaning`, `candidateDomain?`, `candidateConcept?`, `reason`, `blocking: boolean`.
- `SourceFieldLedgerEntry` (`kind: "source_field_status"`): `source`, `sourceField`, `disposition` (`MAPPED | ENRICHMENT_INPUT | IGNORED | GAP | UNMAPPED`), `targetConceptId?`, `targetRelationshipPath?`, `notes`.
- `SourceVocabularyStatus` (`kind: "source_vocabulary_status"`): models `vocabulary-status.yaml` entries binding a downstream/source application enum (`sourceVocabulary`) to an enterprise `Vocabulary` with status `SHARED | PARTIAL | REUSED | APPLICATION | UNRESOLVED` and sentinel-exclusion `notes` (e.g., `Unknown` / `NOT_STATED` excluded from business enums).
- `UseCaseContract` (`kind: "use_case_contract"`): aggregates a downstream/upstream application contract package (e.g., `asset-catalog`) with pinned ontology version, catalog version, field-status disposition counts, vocabulary-status counts, and use-case `SemanticGap` links.
- `CuratedViewpoint` (`kind: "curated_viewpoint"`): `viewId`, `label`, `focusConceptId`, `caption` (narrative explanation of the lens and its semantic boundaries), `includedNodeIds[]`, `layerPreset?`, `positions?: Record<string, [number, number]>`, `routes?: Record<string, { points: [number, number][]; label?: [number, number] }>` (inspired by `open-ontology` curated sub-graph lenses).

---

## 5. Canonical Edge Taxonomy (`EdgeType`)
Every edge in `canonicalGraph.edges` has `{ id, type, layer, source, target, label?, metadata?, origin: "declared" | "implicit_builtin" | "parsed_expression", provenance }`:

1. **Ontological Edges:**
   - `EXTENDS` (`Concept` → supertype `Concept`)
   - `IDENTIFIED_BY` (`Concept` → identifying `OntologyRelationship`)
   - `DECLARES_RELATIONSHIP` (`Concept` → `OntologyRelationship`)
   - `HAS_ROLE` (`OntologyRelationship` → role-player `Concept`, with `{ position, roleName }`)
   - `DERIVES_FROM` (derived `Concept` / `OntologyRelationship` / `Metric` / `Field` → upstream `Concept` / `OntologyRelationship` / `Field` / `Metric`, with `{ isRecursive?: boolean }`)
   - `REQUIRES_REF` (`Concept` / `OntologyRelationship` constraint → referenced `Concept` / `OntologyRelationship`)
   - `DOMAIN_DEPENDS_ON` (`Domain` → upstream `Domain`)
2. **Logical ↔ Ontological Mapping Edges:**
   - `MAPS_CONCEPT_TO_DATASET` (`Concept` ← `ConceptMapping` → `Dataset` / `Field`)
   - `MAPS_RELATIONSHIP_ROLE` (`OntologyRelationship` ← `LinkMappingNode` → `Field` / `Dataset`, carrying `{ rolePosition, expression }`)
   - `RESOLVES_REFERENT` (`ConceptMapping` / `LinkMappingNode` → identifying `OntologyRelationship`)
3. **Logical & Physical Edges:**
   - `DATASET_HAS_FIELD` (`Dataset` → `Field`)
   - `DATASET_HAS_METRIC` (`Dataset` → dataset-scoped `Metric`)
   - `DATASET_JOIN` (`Dataset` → `Dataset`, via `DatasetRelationship`)
   - `REFERENCES_FIELD` (`Field` / `Metric` / `Mapping` expression → `Field`)
   - `EVALUATES_METRIC` (`Metric` → `Metric` via `AGG(...)`)
   - `BACKED_BY_PHYSICAL` (`Dataset` → `PhysicalRelation`)
4. **Companion Edges:**
   - `DESIGNATES_TERM` (`GlossaryTerm` → `Concept` or `OntologyRelationship`)
   - `GOVERNS_VOCABULARY` (`Vocabulary` → `Concept` or `OntologyRelationship`)
   - `ANNOTATES_PROFILE` (`Profile` → `Concept` or `OntologyRelationship`)
   - `DESCRIBES_DERIVATION_INPUT` (`Concept` / `OntologyRelationship` → `DescriptiveDerivation`)
   - `DESCRIBES_DERIVATION_OUTPUT` (`DescriptiveDerivation` → `Concept` / `OntologyRelationship`)
   - `APPLIES_RULE` (`BusinessRule` → `Concept` or `OntologyRelationship`)
   - `ALIGNS_STANDARD` (`ExternalStandard` → `Concept`, `OntologyRelationship`, or `BuiltIn`)
   - `RECOGNIZES_INSTANCES` (`ReferenceDataList` → `Concept`)
   - `RECORDS_GAP` (`SemanticGap` → `Domain` or candidate `Concept`)
   - `CORRESPONDS_SOURCE_FIELD` (`SourceFieldLedgerEntry` → `Concept` or `OntologyRelationship`)
   - `CORRESPONDS_VOCABULARY` (`SourceVocabularyStatus` → `Vocabulary`)
   - `BINDS_CONTRACT` (`UseCaseContract` → `SourceFieldLedgerEntry`, `SourceVocabularyStatus`, `SemanticGap`, or `OntologyMapping`)
   - `INCLUDES_IN_VIEWPOINT` (`CuratedViewpoint` → `Concept` or `OntologyRelationship`)
