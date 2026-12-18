@world:screens
Feature: An agent shows me a web page on the kehikko
  An agent hands a web address to the module on my kehikko that shows pages, through the page I have open. It is shown
  there and nowhere else: never in my own browser.

  @UC-WEB-1
  Scenario: An agent shows a page in the module that shows pages
    Given the module Browser, which shows web pages, is on the kehikko I have open
    When an agent shows "https://example.com/design" as "Design document"
    Then the agent is told the module that shows pages has it
    And an agent reading the kehikko finds "https://example.com/design" the last address shown
