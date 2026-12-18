@world:screens
Feature: A container's footer, filter and find, and focus mode
  A module says what its footer shows and what it can be narrowed by; the host draws both on its container, and what I
  press there reaches the module. Find searches what a module's page shows, in one bar the same for every module. In
  focus mode a container's header stays out of the way until I point at it.

  @UC-BAR-1
  Scenario: A module's footer says what it says, and my press reaches it
    Given the module Alpha, with a footer and a filter, is on my kehikko, and I have opened the app
    Then Alpha's footer says "Ready"
    When I press "Compact" in Alpha's footer
    Then Alpha is told I pressed "Compact"

  @UC-BAR-1
  Scenario: I narrow what a module shows with its filter
    Given the module Alpha, with a footer and a filter, is on my kehikko, and I have opened the app
    When I choose "Open only" in Alpha's filter
    Then Alpha is told to show open ones only
    And the kehikko keeps that choice for Alpha's container

  @UC-BAR-1
  Scenario: I find words in a module's page
    Given the module Alpha, with a footer and a filter, is on my kehikko, and I have opened the app
    When I press the find key in Alpha's container and type "row 42"
    Then the find bar over Alpha says "1 of 1"
    When I close the find bar
    Then the find bar over Alpha is gone

  @UC-BAR-1
  Scenario: I press the find key while I am reading a module's page
    Given the module Alpha, with a footer and a filter, is on my kehikko, and I have opened the app
    When I click in Alpha's page and press the find key there
    Then the find bar over Alpha opens, ready for what I type
    When I type "row 42"
    Then the find bar over Alpha says "1 of 1"

  @UC-BAR-1
  Scenario: PROBE the find key pressed by script focus in Alpha's page
    Given the module Alpha, with a footer and a filter, is on my kehikko, and I have opened the app
    Then PROBE the find key pressed by script focus

  @UC-CONT-2
  Scenario: In focus mode a container's header shows while I point at it
    Given focus mode is on, and the module Alpha is on my kehikko, and I have opened the app
    Then Alpha's header is out of the way
    When I point at Alpha's page
    Then Alpha's header shows
    When I point away from Alpha
    Then Alpha's header is out of the way
