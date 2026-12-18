@world:screens
Feature: A module's footer items that live in ⋯
  A module can mark footer items to stand in the footer's ⋯ at every width (protocol 2.206.0): a checklist of what a
  copy takes and the one Copy it sets up. The host draws them only there, never along the row, however wide the
  container is; what the module did not mark is laid out as before.

  @UC-BAR-1
  Scenario Outline: At <width> px the marked items are in ⋯ and not in the row
    Given the module Alpha, with two ticks and a Copy marked for ⋯ in its footer, is on my kehikko
    When Alpha's container is <width> px wide
    Then Alpha's footer row has neither tick nor Copy
    And Alpha's footer ⋯ holds both ticks and Copy
    And Alpha's footer still says "12 references"

    Examples:
      | width |
      | 900   |
      | 380   |
      | 280   |
      | 200   |

  @UC-BAR-1
  Scenario: What the module did not mark stays in the row, and a tick in ⋯ reaches it
    Given the module Alpha, with two ticks and a Copy marked for ⋯ in its footer, is on my kehikko
    When Alpha's container is 900 px wide
    Then Alpha's footer row has "Clear selection"
    When I press "By space" in Alpha's footer ⋯
    Then Alpha is told I pressed "By space"
