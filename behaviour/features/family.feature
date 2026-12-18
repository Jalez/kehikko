@world:kehikot
Feature: A space knows its parent and its sub-spaces
  A child space reports to its parent space and works through it with me. So every space’s conversation is told its parent, if it has one, and its sub-spaces, if it has any — at every depth.

  @UC-AGENT-1
  Scenario Outline: A conversation is told its place as its space’s path, Root as Root
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When a conversation is for <space> and asks where it is
    Then it is told it belongs to <space>, in the same words at every depth

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-AGENT-1
  Scenario Outline: A conversation in a space is told its parent space
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When a conversation is for <space> and asks where it is
    Then it is told its parent is <parent>

    Examples:
      | space                 | parent                                  |
      | Root                  | none: it works with the person directly |
      | Auth                  | Root                                    |
      | Auth › Login › Errors | Auth › Login                            |

  @UC-AGENT-1
  Scenario Outline: A conversation in a space is told its sub-spaces
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When a conversation is for <space> and asks where it is
    Then it is told its sub-spaces are <children>

    Examples:
      | space                 | children         |
      | Root                  | Auth and Billing |
      | Auth                  | Login            |
      | Auth › Login › Errors | none             |
