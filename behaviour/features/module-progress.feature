@world:on-screen
Feature: Following a module download

  @UC-MOD-3 @UC-MOD-4
  Scenario: Slow downloads start without a jump backwards
    When the first download reading takes a few seconds during installs and updates
    Then each progress bar holds its place and then advances
