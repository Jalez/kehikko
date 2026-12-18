@world:kehikot
Feature: A module's settings, how-to, introduction and skills, and my own modules
  A module says what can be set, how to use it, what it is (before it ever runs) and which skills it offers my agent;
  Kehikot shows each and does what I press, and nothing else. A module of my own, from a repository only I can read, is
  added from there and installed like any other.

  @UC-MOD-7
  Scenario: I change a module's setting, and an agent reads what I chose
    Given the module Alpha, with a setting only I may change, is installed, and I have opened the app on my project
    When I set Alpha's Greeting to "Hei" in Settings
    Then Alpha's settings say the Greeting is "Hei"
    And an agent reading Alpha's settings is told the Greeting is "Hei", and that only I may change it

  @UC-MOD-7
  Scenario: An agent cannot change a setting only I may change
    Given the module Alpha, with a setting only I may change, is installed, and I have opened the app on my project
    When an agent asks Alpha itself to set the Greeting to "Moi", passing itself off as me
    Then Alpha refuses it
    And Alpha's settings say the Greeting is "Hello"

  @UC-MOD-7
  Scenario: I read how to use a module, and watch another's introduction before it ever starts
    Given the module Alpha, which says how to use it, is installed
    And the module Beta is installed and not started, with an introduction in its copy
    When I open "How to use" for Alpha
    Then it says "Alpha keeps a greeting for each project."
    When I watch Beta's introduction
    Then its first slide is "Meet Beta"
    And Beta has still not been started

  @UC-MOD-7
  Scenario: I install a module's skill for my agent, and remove it
    Given the module Alpha, which offers the skill alpha-notes, is installed
    When I read alpha-notes and install it
    Then alpha-notes is in my agent's skills, as Alpha's
    When I remove alpha-notes
    Then alpha-notes is no longer in my agent's skills

  @UC-MOD-7
  Scenario: I add a module of my own from my private repository, and it is installed
    Given the module Mine is in my private repository someone/kehikko-mine on GitHub
    When I check someone/kehikko-mine in My modules
    Then I am shown Mine and its summary, from a private repository
    When I add it, and wait for its install
    Then My modules says Mine is installed
