@world:kehikot
Feature: Kehikot says the module protocol it has
  Whether a module's release can run here is decided by the module protocol Kehikot says it has. That is the protocol
  it is built with, never an older number, and when a release is refused for it, I am told the protocol is what is
  missing, not a Kehikot I already have.

  @UC-MOD-4
  Scenario: Kehikot says the module protocol it is built with
    When I ask Kehikot which module protocol it has
    Then it says the protocol its package pins, as installed

  @UC-MOD-4
  Scenario: A release my Kehikot is new enough for, but whose protocol it lacks, names the protocol
    Given Journeys 1.28.12 works with Kehikot 0.28.2 and later, with module protocol 2.202
    And I have Kehikot 0.28.2, which says module protocol 2.197
    When I read Journeys' line in Updates
    Then I am told "1.28.12 is out; it needs module protocol 2.202 or later; this Kehikot has module protocol 2.197."
    And an agent is told "1.28.12 needs module protocol 2.202 or later; this Kehikot has module protocol 2.197."
