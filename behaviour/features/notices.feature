@world:kehikot
Feature: A conversation is not told again what it already read
  When an agent asks a module for something that takes long, such as a test run, the module tells it how that came out. If the agent read the result itself in the meantime, it is not told again: every needless message starts another turn and pushes the project’s history out of what the agent can hold.

  @UC-AGENT-2
  Scenario: A result the conversation read itself never reaches it as a message
    Given two conversations at work, and the queue module Beta
    When Beta tells each of them that its run failed
    And the first conversation reads its result at Beta, which takes its message back
    Then the first conversation has nothing unread
    And the second conversation is still told of its own run

  @UC-AGENT-2
  Scenario: Beta cannot take back what a conversation was told, nor what is another conversation’s
    Given two conversations at work, and the queue module Beta
    Given the first conversation was told of its run, and the second was not yet
    When Beta asks to take both back from the first conversation
    Then nothing is taken back
    And the second conversation is told of its run

  @UC-AGENT-2
  Scenario: It holds when the app restarts in between, and when an answer to Beta is lost
    Given two conversations at work, and the queue module Beta
    Given Beta told the first conversation of two runs, the second of them twice because it got no answer
    When the app restarts
    And Beta takes back the first, and asks again because that answer was lost too
    Then the conversation is told of the other run, once
