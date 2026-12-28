@world:kehikot
Feature: A sub-space's question wakes the idle conversation of the space above it
  A sub-space asks the space above it when it needs a decision. That conversation gets one turn for the question, whether or not it watches the sub-space and whether or not I looked at what it said last. Reports do not wake it more than its watches do. When nothing wakes it, I read why beside the question.

  @UC-SPACE-5
  Scenario: A report already previewed for Root gives another conversation no access
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    When a conversation in Auth reports progress to it
    And Alpha has taken the report for Root
    Then a replacement connection with the other Auth key cannot read Root’s report or run Root

  @UC-SPACE-5
  Scenario Outline: An idle conversation gets one turn for a question, whatever its watch
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation has <watch>
    And Root's conversation finished its turn and I looked at it
    When a conversation in Auth asks it a question
    Then the question is typed into Root's conversation once
    And I read that the question was delivered and not answered
    When Root's conversation answers it
    Then no question waits for a reply

    Examples:
      | watch                               |
      | no watch                            |
      | an open watch on Auth               |
      | a watch on Auth that a report ended |

  @UC-SPACE-5
  Scenario: A conversation that is no longer listed as open still gets the question
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation finished its turn and left the Inbox
    When a conversation in Auth asks it a question
    Then the question is typed into Root's conversation once

  @UC-SPACE-5
  Scenario: A turn that stopped without finishing does not hold the question
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation stopped without finishing
    When a conversation in Auth asks it a question
    Then the question is typed into Root's conversation once

  @UC-SPACE-5
  Scenario: A second conversation in Root does not hold a question asked of the first
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation finished its turn and I looked at it
    And I opened a second conversation in Root and have not said which hands out its work
    When a conversation in Auth asks it a question
    Then the question is typed into Root's conversation once

  @UC-SPACE-5
  Scenario: Another conversation of the sub-space waits at a permission prompt
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation finished its turn and I looked at it
    And the other conversation in Auth waits at a permission prompt
    When a conversation in Auth asks it a question
    Then the question is typed into Root's conversation once

  @UC-SPACE-5
  Scenario: A report does not wake a conversation whose turn I looked at
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation finished its turn and I looked at it
    When a conversation in Auth reports progress to it
    Then nothing is typed into Root's conversation

  @UC-SPACE-5
  Scenario: The question waits while the conversation is at my permission prompt, then comes once
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation waits at a permission prompt
    When a conversation in Auth asks it a question
    Then nothing is typed into Root's conversation
    And I read that the question waits for my answer to that conversation
    When I answer the prompt and Root's conversation finishes its turn
    Then the question is typed into Root's conversation once
    When Root's conversation works and finishes again
    Then nothing more is typed into Root's conversation

  @UC-SPACE-5
  Scenario: The question waits while the conversation is at work, then comes once
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation is at work
    When a conversation in Auth asks it a question
    Then nothing is typed into Root's conversation
    And I read that the question waits for that turn to end
    When Root's conversation works and finishes again
    Then the question is typed into Root's conversation once

  @UC-SPACE-5
  Scenario: Stop holds the question until I start the sub-spaces again
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation finished its turn and I looked at it
    And I stopped Root's sub-spaces
    When a conversation in Auth asks it a question
    Then nothing is typed into Root's conversation
    And I read that the question waits because the space is stopped
    When I start Root's sub-spaces again
    Then the question is typed into Root's conversation once

  @UC-SPACE-5
  Scenario: A sub-space is told where to report after I looked at the space above
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root has a conversation that hands out its work, and Auth has two of its own
    And Root's conversation finished its turn and I looked at it
    Then a conversation in Auth is told to report to Root's conversation
