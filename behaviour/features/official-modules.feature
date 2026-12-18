@world:kehikot
Feature: Installing a module from the official list, and proposing one for it
  The official list is the modules Kehikot vouches for. Install takes a module from its repository and registers it,
  with nothing asked of me but the press. A module of mine that is not on the list can be proposed for it: an issue in
  Kehikot's own repository, filed with my own GitHub login.

  @UC-MOD-3
  Scenario: I install a module from the official list, and it runs
    Given the official list has the module Sample, published on GitHub
    When I open the official list
    Then Sample is offered, not installed
    When I install Sample, and wait for it
    Then the official list says Sample is installed
    And an agent can use Sample's tools

  @UC-MOD-3
  Scenario: I propose a module of mine for the official list, once
    Given the module Alpha, run from my own checkout of its repository on GitHub
    When I propose Alpha for the official list
    Then a proposal for Alpha is filed in Kehikot's own repository, naming Alpha's repository
    When I propose Alpha again
    Then I am pointed to the proposal already open, and no second one is filed
