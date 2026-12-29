@world:header
Feature: Editing and removing a module's header choices

  @UC-MOD-2
  Scenario: I edit or remove the second choice without switching to it
    Then I can reselect the current choice, cancel, edit and confirm removal on the second row without selecting it

  @UC-MOD-2
  Scenario: A module can check which edit I authorised once
    Then the pass identifies the exact edit and cannot be used twice

  @UC-MOD-2
  Scenario: A changed choice cannot receive an old edit
    Then the module receives nothing if the revision changed or the action is unavailable

  @UC-MOD-2
  Scenario: Only my press on a current choice can authorise a change
    Then the host refuses an agent press, a missing pass or a choice withdrawn while issuing the pass
