@world:screens
Feature: The primary agent wears a crown
  The agent module that is this space’s primary agent — the one its starts and shared news go to — wears a gold crown in its container’s header, and no other container does.
  Where the header shrinks to the module’s icon, the icon wears a small crown. I can make another agent primary from its container, and the crown moves at once.

  @UC-AGENT-4
  Scenario: Restore a missing primary from the warning
    Given the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at
    And Alpha is this space’s primary agent
    And Beta is secondary and only Notes remains on the kehikko
    When the page opens
    And I press Add module in the warning naming Alpha and Beta
    Then I can add Alpha from its open row and the warning disappears

  @UC-AGENT-4
  Scenario: The primary agent wears a crown that says so, and no other container does
    Given the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at
    And Alpha is this space’s primary agent
    When the page opens
    Then Alpha’s header wears a crown beside its name that says “Primary agent of this space”
    And Beta’s and Notes’s headers wear none
    And Alpha’s Container menu says it is the current primary agent

  @UC-AGENT-4
  Scenario: Making another agent primary moves the crown at once, and back from the crown
    Given the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at
    And Alpha is this space’s primary agent
    When the page opens
    And I press “Make primary agent” in Beta’s Container menu
    Then Beta wears the crown, and Alpha no longer does, with nothing reloaded
    When I press Beta’s crown and pick Alpha
    Then the crown is back on Alpha

  @UC-AGENT-4
  Scenario Outline: Where the header shrinks to the icon, the icon wears the crown
    Given the agent modules Alpha and Beta are on the kehikko I look at, Alpha drawn so that <form>
    And Alpha is this space’s primary agent
    When the page opens
    Then Alpha’s icon wears a small crown that says “Primary agent of this space”
    And Beta wears none

    Examples:
      | form                                 |
      | its menus are icons, about 280 px     |
      | its menus are one “⋯”, under 220 px  |
      | it is folded to its header           |
      | it is a tile                         |

  @UC-AGENT-4
  Scenario: The crown is drawn at every width and folded, in light and in dark
    Given the agent modules Alpha and Beta are on the kehikko I look at, Alpha drawn so that its header has its words, about 380 px
    And Alpha is this space’s primary agent
    When the page opens
    Then Alpha wears the crown at about 380, 280 and 170 pixels, folded and as a tile, in light and in dark

  @UC-AGENT-4
  Scenario: A secondary agent keeps its silver crown when it becomes a tile
    Given the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at
    And Alpha is this space’s primary agent
    When the page opens
    And I make Beta secondary in its Container menu
    Then Beta wears a silver crown and Alpha keeps its gold crown
    When I reopen the page with Beta as a tile
    Then Beta’s centered icon wears one silver crown
    When I clear the secondary agent from Beta’s Container menu
    Then Beta loses its silver crown and Alpha stays primary

  @UC-AGENT-4
  Scenario: Edit ranked agents for an inactive nested space from Root
    Given the agent modules Alpha and Beta, and Notes, which is no agent, are on the kehikko I look at
    And Alpha is this space’s primary agent
    And Gamma joins the layout shared by Root and Auth › Login › Errors
    When the page opens
    And from Root I choose Beta, Alpha and Gamma in order for Errors
    Then Root still shows Alpha and only Errors has the three ranked agents
