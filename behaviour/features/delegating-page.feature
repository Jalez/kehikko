@world:screens
Feature: Who hands out a space's work is asked in its header, and the settings hold limits only
  Where a space's agent has several conversations, its header asks me which one hands out the work: by title, agent and when each was last active, with one button each. There is no other role to choose, so Sub-space runs in Project settings holds limits only.

  @UC-AGENT-6
  Scenario: I choose the conversation in the header, what waits is said in words, and a line says it is done
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha opens a second conversation in Auth, “Plan the release”
    When I look at Auth and press “Who hands out the work?” in its header
    Then I am told that 1 watch moves to the one I choose, with what waits behind a disclosure
    And each conversation is named by its title, “Alpha, primary agent” and when it was active, with one button
    And nothing there is an id or a tool's name
    When I press “Use this one” at “Plan the release”
    Then a line says “Plan the release” hands out the work now
    And “Plan the release” hands out the work of Auth and has the watch

  @UC-AGENT-6
  Scenario: Sub-space runs in Project settings holds limits only
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha opens a second conversation in Auth, “Plan the release”
    When I look at Auth and open Sub-space runs in Project settings
    Then the page holds the limits on runs and messages
    And it offers no conversation to choose
    And nothing there is an id or a tool's name
