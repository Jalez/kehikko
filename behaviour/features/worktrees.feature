@world:kehikot
Feature: A space's own worktree
  A conversation that is about to change files asks for its space's worktree, and gets one folder and branch of its
  own, made the first time. Every conversation of the space gets the same one. Root is the project itself, and has none.

  @UC-WT-1
  Scenario: An agent in a space gets the space's own worktree, the same one every time
    Given the project is a git repository
    And the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And an agent conversation in Auth
    When it asks for its worktree
    Then it is given a folder outside the project, on a branch of Auth's own
    And the folder is a worktree of the project
    When another conversation in Auth asks for its worktree
    Then it is given the same folder and branch

  @UC-WT-1
  Scenario: Root is the project itself, and has no worktree
    Given the project is a git repository
    And an agent conversation at Root
    When it asks for its worktree
    Then it is told Root works in the project folder, and no worktree is made

  @UC-WT-1
  Scenario: A merged worktree stays while an external conversation still uses it
    Given the project is a git repository
    Then automatic cleanup waits for external sessions and processes before reporting removal

  @UC-WT-1
  Scenario: A full project makes room for the next worktree
    Given the project is a git repository
    And the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    Then capacity cleanup makes room only from clean, idle, merged worktrees of finished spaces
