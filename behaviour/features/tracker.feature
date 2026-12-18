@world:tracked
Feature: My issues stay current without using up my GitHub limit
  GitHub gives me one hourly limit for everything I and my agents do. Kehikot spends its part of it on what changed, never to read the same thing again, and when its part is used it waits without calling that an error.

  @UC-TRACK-1
  Scenario: Only what changed is read, after a restart too
    Given a project whose GitHub issues were read
    When the app restarts and reads again, with nothing new on GitHub
    Then none of my limit is spent
    When somebody closes an issue and the app reads again
    Then the issue shows as closed
    And that one issue is all that was asked for

  @UC-TRACK-1
  Scenario: When Kehikot’s part of the limit is used, it waits and says so once
    Given a project whose GitHub issues were read
    When its part of the limit is used, an issue is closed, and the app would read three times
    Then nothing is spent
    And no source is called failed, and the Trackers menu says why it waits
    And the log says it once
    When the limit starts again
    Then the issue shows as closed, and the menu says nothing
