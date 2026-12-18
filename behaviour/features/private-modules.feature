@world:private-module
Feature: Updating a module from a private repository
  A module I can read on GitHub updates like any other, with the login my own GitHub CLI has.
  Every step also checks that the login goes to GitHub alone, and is never logged or kept.

  @UC-MOD-4
  Scenario: A private module’s update is downloaded at once, with my own login
    Given the module Sample 1.0.0 is installed from a private repository
    And Sample 1.1.0 is published there, with its download
    When Kehikot looks for updates
    Then Sample is 1.1.0

  @UC-MOD-4
  Scenario: A private module’s release that needs a newer Kehikot is held back
    Given the module Sample 1.0.0 is installed from a private repository
    And Sample 1.1.0 is published there, with its download
    And Sample 1.1.0 needs a newer Kehikot than mine
    When Kehikot looks for updates
    Then Sample is still 1.0.0
    And I am told 1.1.0 needs a newer Kehikot

  @UC-MOD-4
  Scenario: With no login it does not wait for a download it cannot see
    Given the module Sample 1.0.0 is installed from a private repository
    And Sample 1.1.0 is published there, with its download
    And my GitHub CLI is not logged in
    When Kehikot looks for updates
    Then it goes on to install 1.1.0 from its source, with no wait
