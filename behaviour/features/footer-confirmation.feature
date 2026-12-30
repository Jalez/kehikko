@world:header
Feature: Confirming a module footer action

  @UC-BAR-1
  Scenario: Only a second press on the same unchanged action confirms it
    Then changing a footer action or arming another cancels confirmation and holding Enter cannot confirm
