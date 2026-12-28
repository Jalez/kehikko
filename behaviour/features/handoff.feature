@world:handoff
Feature: Keep one review handoff through coordinator restarts
  Root needs the current review to reach a fresh implementer even when the start queue is full.

  @UC-OBJECTIVE-1 @UC-AGENT-1 @UC-AGENT-2 @UC-SPACE-3
  Scenario: The host restarts after delivery and again while the repair waits
    Given Root follows the current review under a two-step objective
    When an older session in Review replies and the current reviewer reports progress
    Then only the current review can complete the follow
    When Root receives the final handoff and restarts before acknowledging it
    Then Root can acknowledge the same event once and sees one assignment with the final report
    When Root previews an excerpt and queues the repair at capacity
    Then after restart the replacement receives exactly the preview without access to the report
    And another restart repeats no wake, assignment or start

  @UC-AGENT-6
  Scenario: A reserved review slot survives restart without implying a working turn
    Given Root follows the current review under a two-step objective
    When the host restarts before it hears from the reviewer
    Then the review reserves a slot without claiming work in the read and wake
    And starting, idle, finished, permission and timed out turns are distinguished
    And a long tool call counts until the quiet limit releases it
