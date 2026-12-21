Feature: Deterministic local business concept search

  Scenario: Find a concept by glossary synonym with match explanation
    Given concept "example.asset.unit" has glossary preferred term "Asset Unit" and synonym "Resource"
    When I search for "Resource"
    Then "Asset Unit" appears in "Business Concepts"
    And the result displays match explanation "Matched synonym: Resource" with highlighted text

  Scenario: Find a concept by Polish profile term with ASCII-folded matching
    Given concept "example.lease.lease" has Polish profile label "Wynajmujący" on relationship "lessor_legal_entity"
    When I search for "wynajmujacy"
    Then the matching concept/relationship appears in results
    And the result explains "Matched profile term [pl]: Wynajmujący"

  Scenario: Exact preferred-label matches strictly outrank prefix, token, and fuzzy matches
    Given concepts "Lease", "Lease Amendment", and "Lease Option"
    When I search for "Lease"
    Then "Lease" appears first before "Lease Amendment" and "Lease Option"
    And repeating the same query returns results in the exact same deterministic order
