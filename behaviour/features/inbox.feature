@world:kehikot
Feature: The Inbox remembers what I did with it
  The Inbox is one record of what modules need, are doing and have said. What I have seen stays seen and what I dismissed stays away — across restarts, and when a module says the same thing again.

  @UC-INBOX-1
  Scenario: A finished item I have seen stays seen after a restart
    Given the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)
    When I see "Tests pass"
    And the app restarts
    And Alpha tells the Inbox the same list again
    Then "Tests pass" is still seen
    And "Pick a colour" still needs me

  @UC-INBOX-1
  Scenario: An item I dismiss leaves at once and stays away after a restart
    Given the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)
    When I dismiss "Pick a colour"
    Then "Pick a colour" is put away at once
    When the app restarts
    And Alpha tells the Inbox the same list again
    Then "Pick a colour" is still put away

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: I clear a batch an agent proposed with one press, and the agent is told
    Given two modules each left an item in my Inbox, and an agent is placed in the project
    When the agent proposes clearing both
    Then it is told my one press decides, not a yes in its conversation
    And nothing is cleared yet
    When I press Clear them on the proposal
    Then both items are put away, and the proposal no longer asks me
    And the agent is told what was cleared
    When I press Clear them on it again
    Then I am told it no longer asks, and nothing changes
