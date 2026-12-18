@world:kehikot
Feature: A space’s sub-spaces are an ordered chain to done
  A space hands work to its sub-spaces whenever it belongs to one; its own conversation plans, splits, hands out, reviews and integrates. The sub-spaces are best an ordered chain: each follows the one before, and the chain is done when its last link is.
  An agent places a new sub-space in the chain as it makes it (follows), and I keep or take back that link. Its conversation is told which sub-space is next up, and which are linked to no sibling — a suggestion, never forced.

  @UC-SPACE-3
  Scenario Outline: An agent places a new sub-space after the one it follows
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When a conversation for <space> splits its work into Design, then Build following it
    Then Build comes after Design, as an agent’s link I can take back

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-3
  Scenario Outline: Its conversation is told which sub-space is next up
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When a conversation for <space> splits its work into Design, then Build following it
    Then my_place says which sub-space of <space> is next up — never Build, which waits for Design — and where to read how to structure them

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-3
  Scenario Outline: A sub-space linked to no sibling is said, with where it would fit
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When a conversation for <space> splits its work into Design, then Build following it
    When the conversation makes Docs without placing it in the chain
    Then it is told Docs is linked to no sibling, with the sibling it would follow

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |
