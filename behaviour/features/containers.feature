@world:kehikot
Feature: Arranging containers
  I put a module on the kehikko as a container, move it, resize it, and fold it to its header and open it again. The
  kehikko keeps what I did, after a restart too, and an agent reading the kehikko finds each container where I left it.

  @UC-CONT-1
  Scenario: I place a container, move it and resize it, and it stays where I put it
    Given the module Alpha is installed, and I have opened the app on my project
    When I place Alpha on the kehikko
    Then an agent reads Alpha on the kehikko where I placed it
    When I move Alpha and make it wider
    Then an agent reads Alpha at its new place and size
    When the app restarts
    And I open the app on my project
    Then an agent reads Alpha at its new place and size

  @UC-CONT-2
  Scenario: I fold a container to its header and expand it again
    Given the module Alpha is installed, and I have opened the app on my project
    And I have placed Alpha on the kehikko
    When I fold Alpha's container
    Then an agent reads Alpha folded to its header, where it was
    When I expand Alpha's container
    Then an agent reads Alpha open again, as tall as before

  @UC-CONT-2
  Scenario: Forty containers made tiles all fit the kehikko, each the same height
    Given forty containers, eight across, fill the kehikko I have open
    When an agent makes every one of them a tile
    Then an agent reads all forty as tiles of one height, none reaching past the bottom of the kehikko
    When an agent puts every one of them back
    Then an agent reads all forty where they were, at the height they had
