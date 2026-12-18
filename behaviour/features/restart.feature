@world:kehikot
Feature: Restarting Kehikot
  Many agent conversations may be open when Kehikot restarts, for an update or by itself. They all reconnect at once, and none of them should need me for it.

  @UC-AGENT-3
  Scenario: A restart of Kehikot costs no agent conversation its tools
    Given the module Alpha, which Kehikot starts when an agent uses it and which takes its time to start
    And fifty agent conversations with the tools of Kehikot and of Alpha
    When the app restarts, and every conversation reconnects at once
    Then every conversation has the tools it had, and none waits for me to reconnect it
