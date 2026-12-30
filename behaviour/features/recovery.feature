@world:kehikot
Feature: A module that fails recovers
  Kehikot watches the modules it starts. When one dies, the module list says so, and it comes back on its own or with one press.

  @UC-MOD-6
  Scenario: A module that died is said to have stopped, and I restart it
    Given the module Alpha, which Kehikot starts and an agent is using
    When Alpha's server dies
    Then the module list says Alpha stopped without answering
    When I restart Alpha from its container's menu
    Then Alpha answers again
    And an agent can use Alpha's tools again

  @UC-MOD-6
  Scenario: A module that died comes back without a restart press
    Given the module Alpha, which Kehikot starts and an agent is using
    And I have opened the app on my project
    And I have placed Alpha on the kehikko
    When Alpha's server dies
    Then the module list says Alpha stopped without answering
    And Alpha answers again
    And an agent can use Alpha's tools again

  @UC-MOD-6
  Scenario: Alpha registers while its first answer is still on the way
    Given Alpha registers during a manifest request whose connection breaks
    When I open a kehikko containing Alpha
    Then Kehikot asks again without waiting for the retry timer
    And Alpha answers again

  @UC-MOD-6
  Scenario: I know when a module restart has no confirmed outcome
    Then I get a warning for a stalled restart and the original reason for a refusal
