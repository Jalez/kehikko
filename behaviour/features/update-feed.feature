@world:update-feed
Feature: Reading module updates from Kehikot's signed feed
  Kehikot learns about module releases from one file it signed. A copy that is unsigned, or signed by any other key,
  is not used, whatever it says. Until Kehikot has its key, no copy is asked for at all.

  @UC-MOD-4
  Scenario: A feed signed with Kehikot's key is used
    Given the update feed says Sample 1.1.0 "Starts twice as fast", signed with Kehikot's key
    When I check for updates
    Then the Updates menu shows "Starts twice as fast" under Sample 1.1.0

  @UC-MOD-4
  Scenario: An unsigned feed is not used
    Given the update feed says Sample 1.1.0 "Starts twice as fast", unsigned
    When I check for updates
    Then the Updates menu shows nothing from the feed under Sample 1.1.0
    And the log says the feed was not used, because "it is not signed"

  @UC-MOD-4
  Scenario: A feed signed with another key is not used, even one that names Kehikot's key
    Given the update feed says Sample 1.1.0 "Starts twice as fast", signed with another key that names Kehikot's
    When I check for updates
    Then the Updates menu shows nothing from the feed under Sample 1.1.0
    And the log says the feed was not used, because "its signature is not by the key this host trusts"

  @UC-MOD-4
  Scenario: Until Kehikot has its key, no feed is asked for, and the log says why
    Given Kehikot's public key is still the placeholder
    Given the update feed says Sample 1.1.0 "Starts twice as fast", signed with Kehikot's key
    When I check for updates
    Then the feed was not asked for, and the log says it is off because the key is still the placeholder
    And the Updates menu shows nothing from the feed under Sample 1.1.0
