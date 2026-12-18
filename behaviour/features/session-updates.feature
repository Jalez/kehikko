@world:agent-module
Feature: Updating a module that runs agent sessions
  An agent module is on screen all day. Its update goes in by itself as soon as nothing in it is under way, and never in the middle of a turn.

  @UC-MOD-4
  Scenario: An agent module with no session running is updated at once
    Given the agent module Sample on my screen, with no session in it
    When Kehikot finds a new version of it
    Then it is updated

  @UC-MOD-4
  Scenario: An agent module is updated when none of its sessions is busy
    Given the agent module Sample on my screen, with 2 sessions, 1 of them in the middle of a turn
    When Kehikot finds a new version of it
    Then it is not updated, and I am told it waits for 1 of 2 sessions
    When that turn ends, and Kehikot looks again
    Then it is updated
