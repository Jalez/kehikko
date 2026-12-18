@world:kehikot
Feature: Running a module from my own folder
  Kehikko development runs an official module from my own copy of it while I work on it, and puts it back on its
  release when I say. Kehikot only reads my folder: it never writes there.

  @UC-DEV-1
  Scenario: I run an official module from my own folder, then from its release again
    Given the official module Sample, run from its release
    And my own copy of Sample in a folder of mine
    When I turn on Kehikko development and pick my folder for Sample
    Then Sample runs from my folder, and it is my copy that answers
    When I put Sample back on its release
    Then Sample runs from its release, and it is the release that answers

  @UC-DEV-1
  Scenario: A folder that is not a copy of the module is refused
    Given the official module Sample, run from its release
    And a folder of mine that holds some other program
    When I turn on Kehikko development and pick that folder for Sample
    Then I am told the folder is not Sample
    And Sample still runs from its release
