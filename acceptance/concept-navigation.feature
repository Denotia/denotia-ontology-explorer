Feature: Fluid concept navigation, verbalizations, and provenance

  Scenario: Start with business concepts, then follow a relationship to detail
    Given the Flights workspace is open without a selected declaration
    Then the concept map shows circular business concepts and named connections, not fields or SQL tables
    When I choose "Airport" from the map or the starting concept list
    Then I see its direct connections and a side panel with its definition and declared attributes
    When I follow a related concept the side panel follows the selection
    And I can return to the concept map without reimporting the workspace

  Scenario: Navigate between related concepts and restore viewport via browser history
    Given a valid workspace with concepts "property.lease.lease", "property.asset.asset", and "property.asset.category"
    And "property.lease.lease" relates to "property.asset.asset" which relates to "property.asset.category"
    When I open concept "property.lease.lease" and pan the focused graph viewport
    And I follow the relationship to "property.asset.asset"
    And I follow the relationship to "property.asset.category"
    Then the URL encodes concept "property.asset.category"
    When I use Browser Back
    Then concept "property.asset.asset" is selected
    When I use Browser Back again
    Then concept "property.lease.lease" is selected
    And its previous graph zoom, pan, and hop focus are restored

  Scenario: Render Ossie verbalizations with interactive role links
    Given concept "Store" declares ternary relationship "ships_to_in_days" with roles "Store:destination" and "NrDays"
    And verbalization "{Store} ships to {Store:destination} in {NrDays}"
    When I open concept "Store"
    Then I see the rendered verbalization with clickable role chips for "Store", "destination", and "NrDays"

  Scenario: Inspect exact read-only source provenance and handle missing definitions honestly
    Given concept "property.lease.lease" has a declared description
    And concept "AirportName" has no declared description
    When I open "property.lease.lease" and click its description provenance badge
    Then the read-only source drawer highlights the exact file, YAML path, line, and column
    When I open "AirportName"
    Then the overview explicitly states "No definition declared" without generating prose

  Scenario: Synchronized Table view parity for focused graph
    Given I am viewing a 2-hop Concept Graph for "Flight"
    When I switch the view mode from "Graph" to "Table"
    Then the accessible table lists the exact same projected concepts and relationships with keyboard navigation
