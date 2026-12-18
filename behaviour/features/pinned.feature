@world:screens
Feature: A space's own kehikko, and pinned places drawn as spaces are
  Every space has its own kehikko. Wherever the bar lists spaces — the space picker and the pinned places — that
  kehikko is drawn in a border of its own, and says so, so it reads at a glance as "this space's kehikko"; the one on
  screen keeps its own mark besides. A pinned place is drawn by the same row as a space in the picker, so it shows
  what that row shows.

  @UC-SPACE-2 @UC-KEH-1
  Scenario: The space picker draws each space's own kehikko in a border of its own
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And I am looking at Billing
    When I read Login's row in the space picker
    Then it names Login's own kehikko in a border of its own, not as the one on screen
    When I read Billing's row in the space picker
    Then it names Billing's own kehikko in a border of its own, marked as the one on screen

  @UC-SPACE-2 @UC-KEH-1
  Scenario: A pinned place shows what its space's row shows
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And I have pinned Login with its own kehikko, and Auth with Billing's kehikko
    And I am looking at Billing
    When I open the pinned places
    Then the pin of Login is drawn by the space picker's row: its name, where it is, and its own kehikko in a border of its own
    And the pin of Auth names Billing's kehikko without a border, marked as the one on screen
    And the pin of Login shows the same kehikko mark as Login's row in the space picker
