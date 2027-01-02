@world:kehikot
Feature: Recording performance
  When Kehikot is slow I record what it spends its time on, and get a folder with a summary I can send. While nobody
  uses it, it does nothing that would show up there.

  @UC-PERF-1
  Scenario: I record a few seconds of an idle app, and it stayed quiet
    Given the app is open, and nobody uses it
    When I record performance for 5 seconds
    Then the recording is saved in Kehikot's logs folder, with its summary
    And the summary names no file contents, issue titles, message text or names of spaces
    And the summary shows no stall of the host
    And the summary shows that nobody asked the host anything, and no module called it
    And the summary shows that the host made no outside calls
