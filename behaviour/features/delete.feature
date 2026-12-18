@world:kehikot
Feature: Deleting a space can be undone
  Deleting a space marks it deleted: it leaves the tree and the picker and waits under Deleted, with everything filed under it kept, until I restore it with one press.
  Only I delete a space for good. An agent asks first and is told what is filed under it.

  @UC-SPACE-1
  Scenario Outline: Deleting a space first says what is filed under it, and changes nothing
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent asks to delete <space> without confirming
    Then it is told what is filed under <space>, and to ask again with confirm
    And <space> is still in the tree, and nothing is under Deleted

    Examples:
      | space                 |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario Outline: A deleted space leaves the tree and waits under Deleted
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent deletes <space>, the person having said so
    Then <space> is not in the tree
    And <space> is under Deleted

    Examples:
      | space                 |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario Outline: I restore a deleted space with one press, back where it was with what was under it
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And <space> uses its own kehikko
    When an agent deletes <space>, the person having said so
    When I press Restore on <space> under Deleted
    Then <space> is back where it was, with the spaces that were under it
    And it still uses its own kehikko
    And nothing is under Deleted

    Examples:
      | space                 |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario: A deleted space whose parent is gone comes back under Root
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent deletes Auth › Login › Errors, and then Auth › Login
    And I press Restore on Errors
    Then Errors is directly under Root
    And Login is still under Deleted

  @UC-SPACE-1
  Scenario: Only my own page restores a deleted space or deletes it for good
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent deletes Billing, the person having said so
    When a request from anywhere but my page asks to restore Billing, or to delete it for good
    Then both are refused
    And Billing is still under Deleted
