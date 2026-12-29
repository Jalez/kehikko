@world:kehikot
Feature: One space, one kehikko
  Each space shows one kehikko, its own. I can change which kehikko a space uses; the change is per space and remembered.
  A kehikko is only an arrangement. What a module holds in a space belongs to the space, so changing the kehikko loses nothing.

  @UC-KEH-1
  Scenario: I swipe through the footer without coasting past my choice
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When I swipe along the footer and let the trackpad coast
    Then I advance once, can reverse immediately and can keep moving through several kehikot

  @UC-KEH-1
  Scenario Outline: I change which kehikko a space uses, and it stays after a restart
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And the project has a kehikko "Review"
    When I choose "Review" for <space>
    And the app restarts
    Then <space> uses "Review"
    And Billing still uses its own kehikko

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-KEH-1
  Scenario: Only I change which kehikko a space uses
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And the project has a kehikko "Review"
    When a request from anywhere but my page asks for "Review" in Billing
    Then it is refused
    And Billing still uses its own kehikko

  @UC-KEH-1
  Scenario Outline: A module keeps how I set it up in a space when the space changes kehikko
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And the project has a kehikko "Review"
    And the module Alpha is set up in <space> to show only red
    When I choose "Review" for <space>
    Then Alpha in <space> still shows only red
    And Alpha in Billing was never set up

    Examples:
      | space                 |
      | Root                  |
      | Auth                  |
      | Auth › Login › Errors |

  @UC-KEH-1
  Scenario: Organizing the footer without losing arrangements
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When I reopen my footer with named sections
    Then switching follows the rows and removing a section keeps every kehikko

  @UC-KEH-1
  Scenario: Remembering positions across visits and section changes
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    When I reopen my footer with named sections
    Then a move updates the section and keeps the saved order as new names arrive
