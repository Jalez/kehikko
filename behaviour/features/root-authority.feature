@world:handoff
Feature: Root authority when more conversations appear

  @UC-AGENT-6 @UC-SPACE-3
  Scenario: Only the authenticated starter can monitor its own run during ambiguity
    Given Root has started Review
    When another conversation and another module appear at Root
    Then only the starter can read and watch Review, without gaining new starts
    And stopping the parent ends the starter's access

  @UC-AGENT-6 @UC-KEH-1
  Scenario: Reconfirming Root permits layout changes until replacement
    Given another conversation and another module appear at Root
    When I reconfirm the original Root conversation
    Then only that conversation can swap and remove layouts singly and in batches
    When I replace Root with a conversation the parent started
    Then the former Root loses access and the replacement can orchestrate but cannot edit layouts
