@world:kehikot
Feature: Sending feedback as an issue
  Feedback on a module goes to that module's own repository on GitHub, as an issue filed with my own GitHub login.
  The repository is the one Kehikot knows the module comes from, never one a page names.

  @UC-FEED-1
  Scenario: I send feedback on a module, and it is an issue in the module's repository
    Given the module Alpha, run from my own checkout of its repository on GitHub
    When I send feedback on Alpha: "The list forgets its order", saying "After a restart the rows come back unsorted."
    Then an issue "The list forgets its order" is filed in Alpha's repository, with what I said
    And the issue says it was sent from Kehikot about Alpha, and where
    And my feedback on Alpha lists it, open

  @UC-FEED-1
  Scenario: Feedback on a module with no repository is not sent anywhere
    Given the module Beta, which runs where no repository is known
    When I send feedback on Beta: "It does not start", saying "Nothing happens."
    Then I am told Beta has no repository to send feedback to
    And no issue is filed
