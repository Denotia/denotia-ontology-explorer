Feature: Business lineage across Ontological, Logical, and Physical layers

  Scenario: Trace a concept from evidenced source to consumer in Business mode
    Given the imported workspace contains evidence linking a source package through business concepts, mappings, and derivations to a consuming target
    When I search for the business concept and choose "Show Business Lineage"
    Then I see the source origin, business concept journey, and consuming target in left-to-right order
    And logical datasets, fields, and SQL expressions are collapsed by default in "Business" mode
    And every displayed hop exposes a clickable provenance badge

  Scenario: Progressive drill-down across Business, Semantic + Logical, and Full Technical modes
    Given I am viewing Business Lineage for derived relationship "Airport.average_departure_delay"
    When I switch detail level to "Semantic + Logical"
    Then ontology relationships, mappings, and logical dataset "FLIGHT" appear without losing the journey anchor
    When I switch detail level to "Full Technical"
    Then field "FLIGHT.dep_delay", physical source "DATABASE.SCHEMA.FLIGHTS", and the derivation expression are shown

  Scenario: Missing source or consuming application metadata is never invented
    Given concept "Airport" maps to "AIRPORT.code" on physical table "DATABASE.SCHEMA.AIRPORTS" with no declared source application metadata
    When I open Business Lineage for "Airport"
    Then the source application lane explicitly states "Source system not declared"
    And no application name is inferred from "DATABASE", "SCHEMA", or "AIRPORTS"

  Scenario: Downstream impact context and accessible narrative list parity
    Given concept "Flight" has downstream derived relationships on "Airport" and "Route"
    When I select "Downstream" mode in Business Lineage
    Then dependent concepts and derived measures are listed in the Impact Summary without operational SLA claims
    When I toggle to the "Narrative / Table" view
    Then every hop is described in ordered accessible business prose matching the graph projection
