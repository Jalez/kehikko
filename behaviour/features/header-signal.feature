@world:header
Feature: Seeing that another conversation here is working
  An agent module tells me in its header when another conversation in this space is working, however narrow its container is, and one press takes me to it.

  @UC-MOD-2
  Scenario Outline: The signal is in the header row at every width, and the name stays
    Given an agent module whose other conversation in this space is working
    When its container is <width> px wide
    Then the header row says "<says>" with its icon, and a press there is the module’s
    And it is drawn once: not also a pinned button nor a row of a menu
    And the name is still in the row, after it

    Examples:
      | width       | says            |
      | 600         | 1 other working |
      | 380         | 1               |
      | 280         | 1               |
      | 200         | 1               |
      | 200, folded | 1               |

  @UC-MOD-2
  Scenario: When no other conversation is working the signal is gone and the row closes up
    Given an agent module whose other conversations here have all finished
    When its container is 200 px wide
    Then the header row has no signal
