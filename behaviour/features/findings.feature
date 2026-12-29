@world:primary
Feature: Selected findings reach the next implementer
  A coordinator can attach a report or an exact excerpt without opening its mailbox to the new conversation.

  @UC-FINDING-1
  Scenario: A preview binds the evidence to one recipient
    Given a private review report to the coordinator
    When the coordinator previews a selected excerpt
    Then only the approved recipient can start with the previewed evidence
    And the child brief reminds it to close only its own resolved or superseded requests before handoff
    And the reminder never displaces task text at the brief limit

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

  @UC-FINDING-1
  Scenario: Canceling the queue entry while a start waits
    Given a private review report to the coordinator
    When the coordinator queues the previewed finding
    Then canceling the queue entry during dispatch prevents the claim

  @UC-FINDING-1
  Scenario: Stopping the parent while a start waits
    Given a private review report to the coordinator
    When the coordinator queues the previewed finding
    Then stopping the parent during dispatch prevents the claim

  @UC-FINDING-1
  Scenario: Replacing the parent while a start waits
    Given a private review report to the coordinator
    When the coordinator queues the previewed finding
    Then replacing the parent during dispatch prevents the claim
