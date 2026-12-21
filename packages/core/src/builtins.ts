import type { CanonicalNode } from "./types.js";

export const OSSIE_BUILTIN_CONCEPTS = [
  { name: "Any", description: "Most general entity type", isEntity: true },
  { name: "Boolean", description: "Most general boolean value type", isEntity: false },
  { name: "Date", description: "Most general date value type", isEntity: false },
  { name: "DateTime", description: "Most general datetime value type", isEntity: false },
  { name: "Decimal", description: "Most general decimal value type", isEntity: false },
  { name: "Float", description: "Most general floating point value type", isEntity: false },
  { name: "Integer", description: "Most general integer value type", isEntity: false },
  { name: "String", description: "Most general string value type", isEntity: false }
] as const;

export const OSSIE_BUILTIN_NAMES: ReadonlySet<string> = new Set(
  OSSIE_BUILTIN_CONCEPTS.map((b) => b.name)
);

export const OSSIE_BUILTIN_VALUE_TYPES: ReadonlySet<string> = new Set(
  OSSIE_BUILTIN_CONCEPTS.filter((b) => !b.isEntity).map((b) => b.name)
);

export function createBuiltinConceptNodes(): CanonicalNode[] {
  return OSSIE_BUILTIN_CONCEPTS.map((b) => ({
    id: `builtin:${b.name}`,
    kind: "concept",
    layer: "ontological",
    domainId: null,
    qualifiedName: b.name,
    localName: b.name,
    label: b.name,
    conceptType: "BuiltIn",
    definition: b.description,
    synonyms: [],
    iri: null,
    attributes: {
      builtinRole: b.isEntity ? "EntityTypeRoot" : "ValueTypePrimitive"
    },
    annotations: {},
    extensions: {},
    provenance: {
      origin: "builtin",
      specRef: "apache/ossie/ontology/ontology.md#built-in-concepts"
    }
  }));
}
