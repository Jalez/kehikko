@world:kehikot
Feature: Opening a project
  The app opens on a project, the first time too, with a kehikko of the project's own. I can add another folder as a
  project and switch to it. A project whose folder has gone is said, and nothing is read from or written to it.

  @UC-PROJ-1
  Scenario: The first time the app opens, my project is there with a kehikko of its own, and it is there again after a restart
    When I open the app on my project
    Then the project list has my project, found
    And an agent here is told I am looking at my project, at Root
    When the app restarts
    And I open the app on my project
    Then it shows the same kehikko as before

  @UC-PROJ-2
  Scenario: I switch to another project of mine
    Given I have opened the app on my project
    And I have added the folder "Other" as a project
    When I switch to Other
    Then an agent here is told I am looking at Other, at Root
    And the project list has my project, found

  @UC-PROJ-2
  Scenario: A project whose folder has gone is said, and nothing is written there
    Given I have opened the app on my project
    And I have added the folder "Other" as a project
    When Other's folder is deleted
    Then the project list says Other's folder is missing
    And an agent that goes to Other is told "Kehikot can't find this folder any more. It was moved, renamed or deleted."
    And nothing made Other's folder again
