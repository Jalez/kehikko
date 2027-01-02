@world:handoff
Feature: Root authority when more conversations appear

  @UC-AGENT-6 @UC-SPACE-3
  Scenario: Peers can read run status while starter controls stay scoped
    Given Root has started Review
    When another conversation and another module appear at Root
    Then peers can read run status and only the starter can watch Review
    And stopping the parent ends the starter's access

  @UC-AGENT-6 @UC-KEH-1
  Scenario: Reconfirming Root permits layout changes until replacement
    Given another conversation and another module appear at Root
    When I reconfirm the original Root conversation
    Then only that conversation can swap and remove layouts singly and in batches
    When I replace Root with a conversation the parent started
    Then the former Root has status only and the replacement can orchestrate with layout restrictions
