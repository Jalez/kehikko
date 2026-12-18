@world:shown
Feature: A shown page proves the person showed it
  When I show a module’s container, its page is told so with a one-time pass the host vouches for as mine, the way a press of mine is.
  What the module starts because I showed it — a dev server’s lease — then counts as mine, not an agent’s.

  @UC-MOD-1
  Scenario: Showing a module’s page hands it a pass that counts as mine, once
    Given Alpha’s page is open, hidden
    When I show Alpha’s container
    Then Alpha’s page is told it is shown, with a pass
    And the host vouches for that pass as mine, for showing Alpha
    And only once
    When I hide it
    Then Alpha’s page is told it is hidden, with no pass
