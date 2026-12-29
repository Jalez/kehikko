@world:kehikot
Feature: A page drawn by the desktop inside a module

  @UC-MOD-1
  Scenario: Only the document that opened a native page controls it
    Given a module has opened a native page inside its frame
    Then another frame cannot place or close that page
    And reloading closes the page and any late opening

  @UC-MOD-1
  Scenario: A module keeps its own renderer when native pages are unavailable
    Then a missing grant, absent desktop or rejected native open leaves the module its fallback

  @UC-CONT-1
  Scenario: A native page stays inside its frame
    Then the host adds the frame position and hides a native page outside its bounds

  @UC-MOD-8
  Scenario Outline: The host background clears only while a native page is visible
    Given I open the host in the <theme> theme
    Then the host background is <colour>
    When a native page becomes visible
    Then the host root, body and module frame are transparent
    When the last native page is hidden
    Then the host background is <colour>

    Examples:
      | theme | colour |
      | dark  | black  |
      | light | white  |
