@world:on-screen
Feature: Updating a module I have on screen
  A module on screen is updated by itself once I leave it alone, and never when that would lose something I typed in it.

  @UC-MOD-4
  Scenario: A module I have not touched is updated at once
    Given the module Sample on my screen
    When Kehikot finds a new version of it
    Then it is updated

  @UC-MOD-4
  Scenario: A module I just used is updated when I have left it alone
    Given the module Sample on my screen
    Given I have just used it, and it holds nothing unsaved
    When Kehikot finds a new version of it
    Then it is not updated, and I am told when it will be
    When I leave it alone for a few minutes, and Kehikot looks again
    Then it is updated

  @UC-MOD-4
  Scenario: A module holding text I have not saved is not updated
    Given the module Sample on my screen
    Given I have typed in it and not saved
    When Kehikot finds a new version of it
    When I leave it alone for a few minutes, and Kehikot looks again
    Then it is not updated, and I am told why

  @UC-MOD-4
  Scenario: A module I have used that cannot say whether anything is unsaved is not updated
    Given the module Sample on my screen
    Given I have used it, and it does not say what it holds
    When Kehikot finds a new version of it
    When I leave it alone for a few minutes, and Kehikot looks again
    Then it is not updated, and I am told why
