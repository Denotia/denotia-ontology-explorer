Feature: Validation, multi-version Ossie ingestion, and three-layer mappings

  Scenario: Import official Apache Ossie trio and resolve cross-document references
    Given a workspace containing "flights.ontology.yaml", "flights.semantic_model.yaml", and "flights.mapping.yaml"
    When the workspace is imported
    Then zero fatal or error diagnostics are emitted
    And concept "Airport" has simple identifier "code"
    And concept "City" has compound identifier "name, state"
    And relationship "Flight.registers_longitude_series" has arity 3 with roles "Flight", "DateTime", and "DegreesLongitude"
    And mapping "flights_mapping" links "Airport.code" to logical field "AIRPORT.code" backed by physical relation "DATABASE.SCHEMA.AIRPORTS"

  Scenario: Accept enterprise 0.2.0.dev0 ontology registry and draft mapping without semantic_model_ref
    Given an enterprise workspace with "model.yaml", domain ontologies at version "0.2.0.dev0", and draft mapping "asset-catalog.mapping.yaml" omitting "semantic_model_ref"
    When the workspace is imported
    Then the workspace loads without fatal or schema rejection errors
    And a non-blocking compatibility warning notes version "0.2.0.dev0"
    And "asset-catalog" is badged as a draft mapping without a deployed semantic model

  Scenario: Report exact provenance and remediation on duplicate YAML keys and broken references
    Given an ontology document containing a duplicate YAML mapping key and an unresolved "extends" reference "MissingSuperType"
    When the document is validated
    Then diagnostic "SYN_DUPLICATE_KEY" reports the exact file, 1-based line, and column
    And diagnostic "ONT_UNRESOLVED_EXTENDS" reports the path "/ontology/0/extends/0" with a remediation hint

  Scenario: Retain annotations, QName IRIs, and nonportable extensions losslessly
    Given ontology "foaf_owl_import.yaml" declaring prefix "foaf" and annotations "rdfs:label" and "vs:term_status"
    When I inspect concept "Person"
    Then its IRI displays both "foaf:Person" and "http://xmlns.com/foaf/0.1/Person"
    And all declared annotations are visible with source provenance
