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

  @UC-TRACK-1 @UC-AGENT-3
  Scenario Outline: A watch on a change's CI reports exactly which run was canceled
    Given a conversation watches a change on <forge> while its CI runs
    When that run is canceled
    Then the conversation is told once, naming the run, its page and its commit
    And the change's head and when it was read
    And that the run is current, and that who canceled it is unknown
    And GitHub was asked for its runs only for that report

    Examples:
      | forge  |
      | GitHub |
      | GitLab |

  @UC-TRACK-1
  Scenario Outline: A push while CI runs moves the watch to the new head
    Given a conversation watches a change on <forge> while its CI runs
    When a newer commit is pushed, the older run is canceled and the app restarts
    Then nothing is told yet
    When the newer commit's run passes
    Then the report is of the newer run, and says the older one was superseded
    And it does not say CI was canceled

    Examples:
      | forge  |
      | GitHub |
      | GitLab |

  @UC-TRACK-1
  Scenario: A canceled run of an older head is reported as superseded
    Given a conversation watches a change on GitLab while its CI runs
    When a newer commit that starts no CI is pushed, and the older run is canceled
    Then the report names the older run and says a newer head superseded it

  @UC-TRACK-1
  Scenario: A run started again on the same commit supersedes the canceled one
    Given a conversation watches a change on GitHub while its CI runs
    When that run is canceled by a newer one on the same commit
    Then the report names both runs and says the canceled one is superseded

  @UC-TRACK-1
  Scenario: A second pipeline on the same commit supersedes the first
    Given a conversation watches a change on GitLab while its CI runs
    When a second pipeline starts on the same commit and passes
    Then the report is of the second pipeline, and says the first was superseded

  @UC-TRACK-1
  Scenario: What the tracker does not say about a run is said to be unknown
    Given a conversation watches a change on GitHub while its CI runs
    When that run is canceled and GitHub does not say its runs
    Then the report says it is unknown whether a newer run took its place

  @UC-TRACK-1
  Scenario: A pipeline on the merged result is not called the head's
    Given a conversation watches a change on GitLab whose pipelines run on the merged result
    When that pipeline passes
    Then the report names it and says it is unknown whether it tested the head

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

  @UC-TRACK-1 @UC-INBOX-1
  Scenario Outline: A push after my review says why the review is back
    Given a change on <forge> in one of my spaces that I am asked to review
    When I approve it and the app reads that
    And a newer commit is pushed and its CI is canceled
    Then the card says there are new commits since I approved, not that a question waits
    And it names the commit I reviewed and the head now
    And it says apart that CI was canceled
    And opening the review shows what changed since mine
    And an agent in that space reads the same in the Inbox and in the tracker
    And when I approve the new head, nothing asks me any more

    Examples:
      | forge  |
      | GitHub |
      | GitLab |

  @UC-TRACK-1
  Scenario: A push that replaced the commit I reviewed still leads to what changed
    Given a change on GitHub in one of my spaces that I am asked to review
    When I approve it and the app reads that
    And the push replaced the commit I reviewed
    Then opening the review compares the two commits, which the change itself no longer can

  @UC-TRACK-1
  Scenario: A reviewed commit the app never read is said to be unknown
    Given a change on GitLab in one of my spaces that I am asked to review
    When I approve it and a newer commit is pushed before the app reads again
    Then the tracker says the reviewed commit is unknown and leads to the whole change
