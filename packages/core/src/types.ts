export type LayerKind = "ontological" | "logical" | "physical" | "companion";

export type DocumentKind =
  | "ossie_ontology"
  | "ossie_semantic_model"
  | "ossie_mapping"
  | "companion_model_registry"
  | "companion_glossary"
  | "companion_vocabularies"
  | "companion_profile"
  | "companion_derivations"
  | "companion_business_rules"
  | "companion_external_standards"
  | "companion_reference_data"
  | "companion_semantic_gaps"
  | "companion_field_status"
  | "companion_vocabulary_status"
  | "companion_viewpoints"
  | "unknown_document";

export type NodeKind =
  | "ontology"
  | "domain"
  | "concept"
  | "ontology_relationship"
  | "semantic_model"
  | "dataset"
  | "field"
  | "dataset_relationship"
  | "metric"
  | "ontology_mapping"
  | "concept_mapping"
  | "link_mapping_node"
  | "physical_relation"
  | "external_system"
  | "glossary_term"
  | "vocabulary"
  | "vocabulary_value"
  | "profile"
  | "descriptive_derivation"
  | "business_rule"
  | "external_standard"
  | "reference_data_list"
  | "semantic_gap"
  | "source_field_status"
  | "source_vocabulary_status"
  | "use_case_contract"
  | "curated_viewpoint";

export type EdgeType =
  | "EXTENDS"
  | "IDENTIFIED_BY"
  | "DECLARES_RELATIONSHIP"
  | "HAS_ROLE"
  | "DERIVES_FROM"
  | "REQUIRES_REF"
  | "DOMAIN_DEPENDS_ON"
  | "MAPS_CONCEPT_TO_DATASET"
  | "MAPS_RELATIONSHIP_ROLE"
  | "RESOLVES_REFERENT"
  | "DATASET_HAS_FIELD"
  | "DATASET_HAS_METRIC"
  | "DATASET_JOIN"
  | "REFERENCES_FIELD"
  | "EVALUATES_METRIC"
  | "BACKED_BY_PHYSICAL"
  | "DESIGNATES_TERM"
  | "GOVERNS_VOCABULARY"
  | "VOCABULARY_HAS_VALUE"
  | "ANNOTATES_PROFILE"
  | "DESCRIBES_DERIVATION_INPUT"
  | "DESCRIBES_DERIVATION_OUTPUT"
  | "APPLIES_RULE"
  | "ALIGNS_STANDARD"
  | "RECOGNIZES_INSTANCES"
  | "RECORDS_GAP"
  | "CORRESPONDS_SOURCE_FIELD"
  | "CORRESPONDS_VOCABULARY"
  | "BINDS_CONTRACT"
  | "INCLUDES_IN_VIEWPOINT";

export interface SourceLocation {
  origin: "source";
  documentId: string;
  relativePath: string;
  path: string;
  startLine?: number;
  startColumn?: number;
  endLine?: number;
  endColumn?: number;
  startOffset?: number;
  endOffset?: number;
}

export interface BuiltinProvenance {
  origin: "builtin";
  specRef: string;
}

export type Provenance = SourceLocation | BuiltinProvenance;

export interface WorkspaceFileInput {
  relativePath: string;
  name: string;
  text: string;
}

export interface CanonicalDocument {
  id: string;
  name: string;
  relativePath: string;
  mediaType: "application/yaml" | "application/json";
  detectedKind: DocumentKind;
  schemaVersion: string | null;
  sha256: string;
  byteLength: number;
  exactText?: string;
  prefixes?: Record<string, string>;
}

export interface RoleBinding {
  position: number;
  conceptId: string;
  roleName: string | null;
  implicitFirstRole: boolean;
  annotations?: Record<string, unknown>;
  provenance?: Provenance;
}

export interface CanonicalNode {
  id: string;
  kind: NodeKind;
  layer: LayerKind;
  domainId?: string | null;
  qualifiedName?: string | null;
  localName?: string | null;
  label: string;
  conceptType?: "EntityType" | "ValueType" | "BuiltIn" | null;
  definition?: string | null;
  synonyms?: string[];
  iri?: {
    raw: string;
    expanded?: string | null;
    prefix?: string | null;
  } | null;
  roles?: RoleBinding[];
  multiplicity?: "ManyToOne" | "OneToOne" | "OneToMany" | null;
  verbalizes?: string[];
  attributes?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  nonportableExtensions?: Record<string, unknown>[];
  extensions?: Record<string, unknown>;
  provenance: Provenance;
}

export interface CanonicalEdge {
  id: string;
  type: EdgeType;
  layer: LayerKind;
  origin: "declared" | "implicit_builtin" | "parsed_expression";
  source: string;
  target: string;
  label?: string | null;
  metadata?: Record<string, unknown>;
  provenance: Provenance;
}

export type DiagnosticSeverity = "fatal" | "error" | "warning" | "info";
export type DiagnosticStage = "syntax" | "schema" | "semantic" | "companion" | "lint";

export interface Diagnostic {
  severity: DiagnosticSeverity;
  stage: DiagnosticStage;
  ruleId: string;
  message: string;
  remediation: string | null;
  location: SourceLocation;
}

export interface CanonicalGraph {
  schemaVersion: "2.0.0";
  workspaceId: string;
  ossieVersionsDetected: string[];
  documents: CanonicalDocument[];
  nodes: CanonicalNode[];
  edges: CanonicalEdge[];
  diagnostics: Diagnostic[];
}

export interface ProjectedNode {
  id: string;
  kind: NodeKind;
  layer: LayerKind;
  label: string;
  qualifiedName: string | null;
  conceptType: "EntityType" | "ValueType" | "BuiltIn" | null;
  definition: string;
  provenanceLabel: string;
  attributes?: Record<string, unknown>;
  roles?: RoleBinding[];
  multiplicity?: "ManyToOne" | "OneToOne" | "OneToMany" | null;
  verbalizes?: string[];
  iri?: CanonicalNode["iri"];
}

export interface ProjectedEdge {
  id: string;
  type: EdgeType;
  layer: LayerKind;
  source: string;
  target: string;
  label: string;
  metadata?: Record<string, unknown>;
  provenanceLabel?: string;
}

export interface ProjectionTableRow {
  id: string;
  itemType: "node" | "edge";
  kind: string;
  layer: LayerKind;
  label: string;
  qualifiedName: string;
  summary: string;
  provenanceLabel: string;
}

export interface ProjectionResult {
  viewType:
    | "domain_map"
    | "curated_viewpoint"
    | "concept_neighborhood"
    | "concept_overview"
    | "three_layer_mapping"
    | "derivation_lineage"
    | "business_lineage"
    | "concept_diff";
  anchorNodeId: string | null;
  nodes: ProjectedNode[];
  edges: ProjectedEdge[];
  tableRows: ProjectionTableRow[];
  truncated: boolean;
  totalMatchingNodes: number;
  warnings: string[];
}

export interface SearchMatch {
  field:
    | "preferredLabel"
    | "qualifiedName"
    | "localName"
    | "synonyms"
    | "profileTerms"
    | "vocabularyValues"
    | "iri"
    | "verbalizes"
    | "definition"
    | "aiExamples";
  language?: string | null;
  value: string;
  matchClass: "exact" | "prefix" | "token" | "fuzzy";
  explanation: string;
  ranges?: [number, number][];
}

export interface SearchResultItem {
  nodeId: string;
  label: string;
  qualifiedName: string | null;
  domainId: string | null;
  kind: string;
  layer: LayerKind;
  group:
    | "business_concepts"
    | "relationships"
    | "vocabulary_and_glossary"
    | "metrics_and_derivations"
    | "datasets_and_fields";
  score: number;
  matches: SearchMatch[];
}
