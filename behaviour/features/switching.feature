@world:screens
Feature: Switching kehikkos from the footer
  @UC-KEH-1
  Scenario: A shared module moves with me and survives a quick change of mind
    Given I have two arrangements sharing Alpha with Beta in the first and Gamma in the second
    When I click the second arrangement in the footer
    Then Alpha glides across with its page intact and Gamma takes over from Beta
    When I return to the first arrangement and immediately reverse
    Then only Alpha and Gamma take input and Alpha still has the same page

  @UC-KEH-1
  Scenario: Horizontal trackpad switching respects reduced motion
    Given I prefer reduced motion
    And I have two arrangements sharing Alpha with Beta in the first and Gamma in the second
    When I scroll horizontally towards the second arrangement
    Then Gamma takes over from Beta without moving Alpha through intermediate positions

  @UC-KEH-1
  Scenario: Navigating a crowded footer by keyboard
    Given more kehikkos than fit in my narrow footer
    When I go to the last kehikko with End
    Then the last kehikko is selected and in view
    When I press Right from the last kehikko
    Then the first kehikko is selected and in view

  @UC-KEH-1
  Scenario: Managing another kehikko without switching
    Given I have two arrangements sharing Alpha with Beta in the first and Gamma in the second
    Then each name and its up chevron share one highlight without resizing on hover
    When I start deleting the second arrangement and cancel with Escape
    Then both arrangements remain and focus returns to the second menu button
    When I open Settings for the second arrangement
    Then I can rename the second arrangement while the first stays selected

  @UC-KEH-1
  Scenario: Copying an inactive arrangement
    Given I have two arrangements sharing Alpha with Beta in the first and Gamma in the second
    When I open Save as layout for the second arrangement
    Then the layout takes the second name while the first stays selected
    When I cancel saving and duplicate the second arrangement
    Then the copy takes the second name and both originals remain

  @UC-KEH-1
  Scenario: Switching and managing entries in a crowded section
    Given more kehikkos than fit in my narrow footer
    When I group the other kehikkos in a Review row and scroll it sideways
    Then the row scrolls without changing my kehikko
    When I scroll sideways over the section label
    Then the first Review entry opens and the last entry’s menu targets only that entry

  @UC-KEH-1
  Scenario: Keeping a manual footer order
    Given I have two arrangements sharing Alpha with Beta in the first and Gamma in the second
    When I drag the inactive name past the middle of its neighbour
    Then the new order survives reload without switching or opening a menu
    And I can restore the order with Alt and an arrow
