@world:objectives
Feature: Keep my open changes ready for review
  Checklist stays in charge of the standard. I can leave the host to notice regressions without giving it permission to push.

  @UC-OBJECTIVE-1
  Scenario: A conflict interrupts a passing change
    Given I maintain my open changes under Build
    When the target moves and my passing change develops a conflict
    Then one repair survives a restart and waits for a new green revision
    And maintenance follows new changes and ends when they leave Build

  @UC-OBJECTIVE-1
  Scenario: Repeated cancellations need one decision
    Given I maintain my open changes under Build
    When the agent lacks capacity or is waiting for permission
    Then no work starts and a human judgment stays human
    When successive current pipelines are canceled
    Then one blocker survives restart and my answer reaches the replacement owner once
