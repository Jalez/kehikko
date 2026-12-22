@world:primary
Feature: Selected findings reach the next implementer
  A coordinator can attach a report or an exact excerpt without opening its mailbox to the new conversation.

  @UC-FINDING-1
  Scenario: A preview binds the evidence to one recipient
    Given a private review report to the coordinator
    When the coordinator previews a selected excerpt
    Then only the approved recipient can start with the previewed evidence

  @UC-FINDING-1
  Scenario: A queued assignment survives restart and parent replacement
    Given a private review report to the coordinator
    When the coordinator queues the previewed finding
    Then after restart a successor can dispatch that selection without mailbox access

  @UC-FINDING-1
  Scenario: A correction while waiting prevents dispatch
    Given a private review report to the coordinator
    When the coordinator queues the previewed finding
    And the reviewer supersedes the finding
    Then the stale assignment is refused with a reason
