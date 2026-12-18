@world:screens
Feature: A kehikko fits the window
  The kehikko is drawn to fit the app: what is on it is all in view, and neither the app nor the kehikko scrolls. In a
  narrow window it is the same arrangement, fitted again.

  @UC-CONT-3
  Scenario Outline: A kehikko filled side by side fits the app with no scrolling, in a <window> window too
    Given Alpha and Beta side by side fill the kehikko I have open
    When the window is <window>
    Then the app does not scroll, down or across
    And the kehikko does not scroll, and shows Alpha and Beta

    Examples:
      | window |
      | wide   |
      | narrow |
