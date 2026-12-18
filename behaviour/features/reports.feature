@world:kehikot
Feature: What conversations report
  A module may show me what each conversation last said it is working on. When a conversation has ended, the module is told, so that what it shows is true now.

  @UC-AGENT-2
  Scenario: A module that shows what conversations report is told when one of them has ended
    Given a conversation of Alpha that is at work reported "Writing the parser" to Beta
    Then Beta reads the report, and no conversation has ended
    When the conversation says it is done
    Then Beta is told that conversation has ended
    When the conversation goes back to work
    Then Beta is no longer told it ended
