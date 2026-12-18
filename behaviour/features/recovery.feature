@world:kehikot
Feature: A module that fails recovers
  Kehikot watches the modules it starts. When one dies, the module list says so, and one press restarts it.

  @UC-MOD-6
  Scenario: A module that died is said to have stopped, and I restart it
    Given the module Alpha, which Kehikot starts and an agent is using
    When Alpha's server dies
    Then the module list says Alpha stopped without answering
    When I restart Alpha from its container's menu
    Then Alpha answers again
    And an agent can use Alpha's tools again
