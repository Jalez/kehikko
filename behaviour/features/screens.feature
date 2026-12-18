@world:screens
Feature: Going from space to space
  The space picker takes me to any space, at any depth, and Root. Going into a space shows that space’s own kehikko.

  @UC-SPACE-2 @UC-KEH-1
  Scenario Outline: Going to a space with the space picker shows its own kehikko
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Root uses the kehikko "Overview"
    And I am looking at Billing
    When I go to <space> with the space picker
    Then the bar says I am in <space>
    And the kehikko shown is <kehikko>

    Examples:
      | space                 | kehikko  |
      | Root                  | Overview |
      | Auth                  | Auth     |
      | Auth › Login › Errors | Errors   |
