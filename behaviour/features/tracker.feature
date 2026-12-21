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

  @UC-TRACK-1
  Scenario: I ask for changes merged during a local calendar window
    Given a report with GitHub, GitLab and an owner pattern
    Then neither read nor refresh permission alone can spend my limit
    And future and oversized intervals are refused before discovery
    When I ask for sixty days spanning the autumn clock change
    Then both trackers return only changes merged inside the interval across pages
    And an owner pattern and every unverifiable page report incomplete history
    And broken source discovery cannot look like empty history

  @UC-TRACK-1
  Scenario: My git remote supplies merge history without a settings file
    Then a merge report in a fresh clone reads its origin

  @UC-TRACK-1
  Scenario: Adopting a review without a conversation leaves the review open
    Given a review request on a change outside my spaces
    When I adopt it three levels deep without a conversation
    Then after a refresh I can open the review or go to that exact space
    And after I review only ordinary activity remains

  @UC-TRACK-1
  Scenario: A green check cannot clear a conflict on a moving target
    Given a reviewed change with passing checks
    When its target moves and the same source conflicts
    Then the new target and conflict are visible alongside the run
    And while approval is pending the branch comparison can still rule out conflicts
    And canceled, incomplete and older runs cannot prove success
    And a complete green rollup can include skipped and neutral jobs alongside a pass
    And a partial reading forgets the earlier verdict

  @UC-TRACK-1
  Scenario: The reading distinguishes a reply from my own review
    Given a reviewer and replies in both trackers
    Then the latest reply by another person and my own activity are separate
    And a short page cannot prove I never reviewed
    And only complete reviewer lists within the limit can establish who still needs to review
