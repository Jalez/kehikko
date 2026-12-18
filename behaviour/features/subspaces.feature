@world:kehikot
Feature: I start and stop a space running its sub-spaces from its header
  A space with sub-spaces has one control in its header: Start sub-spaces while it is not running them, Stop while it is. There is no separate line saying it runs them, and what it did in them is in my Inbox, each with Take back.

  @UC-SPACE-3
  Scenario Outline: Start sub-spaces becomes Stop, and Stop becomes Start sub-spaces
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And <space> has a sub-space Next, in one chain with its other sub-spaces
    And a conversation of Alpha placed in <space> is live there and acts as its parent
    And I switched off <space>’s running of its sub-spaces
    Then the header of <space> offers Start sub-spaces
    When I press Start sub-spaces
    Then its conversation is told it may start work in its sub-spaces
    And the same place in the header is Stop
    When I press Stop
    Then the header of <space> offers Start sub-spaces again

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |
