Feature: Profiles, vocabularies, standards, and derivations

  Scenario: Distinguish base ontology semantics, inherited constraints, and country profile supplements
    Given concept "property.lease.lease" has a base description and Polish profile "pl" annotation "Umowa najmu"
    When I activate profile "pl" and open "property.lease.lease"
    Then the base description and Polish "local_definition" are displayed in separate labelled sections
    And each constraint and business rule displays its origin classification and source provenance
    And the Polish profile does not overwrite the base concept definition

  Scenario: Navigate glossary terms, open business vocabularies, and non-inferential reference data
    Given vocabulary "lease_activity" has "exhaustive: false" and targets "property.lease.lease.activity_type"
    And Polish reference data list "subcategories" has "resolution: unresolved" for parent category
    When I open "property.lease.lease"
    Then I can navigate to vocabulary "lease_activity" and back to "property.lease.lease"
    And "lease_activity" is explicitly badged as non-exhaustive
    When I inspect reference data list "subcategories"
    Then an explicit non-inference warning states that parent categories must not be inferred from subcategory names

  Scenario: Trace formal Ossie derivations and descriptive non-executable derivations safely
    Given ontology relationship "Airport.average_departure_delay" has a "derived_by" expression
    And companion derivation "property.lease.drv.periodic_rent_from_unit_rate" has status "descriptive_non_executable"
    And a semantic-model metric has only a non-portable dialect expression without "sql"
    When I inspect "Airport.average_departure_delay" in the Derivation view
    Then I see upstream input "Flight.departure_delay", the expression, and mapped logical field "FLIGHT.dep_delay"
    When I inspect "property.lease.drv.periodic_rent_from_unit_rate"
    Then it is badged "Descriptive / Non-Executable" and displays its inputs, unit rules, and contractual guards
    When I inspect the non-portable dialect metric
    Then its expression is badged "Opaque Expression" without unverified column lineage claims
