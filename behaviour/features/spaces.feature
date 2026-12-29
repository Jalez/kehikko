@world:kehikot
Feature: Spaces at every depth
  A project holds a tree of spaces to any depth, and every space works the same however deep it is.
  The root space holds all of a project’s spaces and is called Root. It is the one exception: it is the project’s own, so it is not renamed, moved or deleted.

  @UC-SPACE-1
  Scenario: An older agent can still create a space and a sub-space by tool name
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an older agent creates Archive and adds Notes with the original space tools
    Then Archive contains Notes and both edits appear in the answers

  @UC-SPACE-1
  Scenario Outline: I can make a space inside any space
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent makes a space "Notes" in <space>
    Then "Notes" is in the tree directly under <space>

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-KEH-1
  Scenario Outline: A new space uses its parent’s kehikko unless one is chosen
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And I count the project’s kehikot
    When an agent makes a space "Notes" in <space> without choosing a kehikko
    Then "Notes" uses the kehikko of <space>
    And no kehikko was made

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-KEH-1
  Scenario Outline: A new space asked to have a new empty kehikko gets one named after it
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent makes a space "Notes" in <space> with kehikko: {}
    Then "Notes" uses a new kehikko called "Notes"

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-KEH-1
  Scenario Outline: Whoever makes a space chooses its kehikko
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And the project has a kehikko "Review"
    When an agent makes a space "Notes" in <space> with the kehikko "Review"
    Then "Notes" uses "Review"
    And no kehikko called "Notes" was made

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario Outline: I can rename a space
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent renames <space> to "Renamed"
    Then the space is called "Renamed", in the same place, with what was under it

    Examples:
      | space                 |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario: Root is called Root, and is not renamed, moved or deleted
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent asks for its place at the project itself
    Then it is told it is in the root space, called Root
    When an agent tries to rename Root, move it or delete it
    Then each is refused
    And the spaces are still Auth › Login › Errors and Billing › Invoices › Overdue

  @UC-SPACE-1
  Scenario Outline: I can move a space under any space, or up to Root
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent moves Billing › Invoices under <space>
    Then Invoices is directly under <space>
    And Overdue is still under Invoices
    And Billing no longer holds it

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1 @UC-KEH-1
  Scenario Outline: A space that moves takes its kehikko and its modules with it
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Billing › Invoices uses the kehikko "Ledger"
    And the module Alpha is set up in Invoices to show only red
    When an agent moves Billing › Invoices under <space>
    Then Invoices still uses "Ledger"
    And Alpha in Invoices still shows only red

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario Outline: A space cannot move into itself
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent tries to move <space> into itself
    Then it is refused, saying a space cannot move into itself
    And <space> is where it was

    Examples:
      | space                 |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario Outline: A new space says what it provides, in at most 10 words
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent makes a space "Notes" in <space> without a summary, and then with one of 11 words
    Then both are refused, saying a space needs a summary of at most 10 words, and no "Notes" is made
    When it makes "Notes" with the summary "Loose notes while working"
    Then "Notes" says it provides "Loose notes while working"

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-SPACE-1
  Scenario Outline: Anyone can change what a space says it provides
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When an agent describes <space> as "Does its part now"
    Then <space> says it provides "Does its part now", and nothing else about it changed

    Examples:
      | space                 |
      | Auth                  |
      | Auth › Login › Errors |
