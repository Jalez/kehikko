@world:primary
Feature: Each kehikko has its own primary agent
  When a kehikko has more than one agent on it, I choose which one is its primary: work started there and the news to that place go to it. Another kehikko of the same project keeps its own choice, or none.

  @UC-AGENT-4
  Scenario: Each start and each piece of news goes to its own kehikko’s primary agent
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    And the space Auth uses Review, and Billing uses Build
    Then a start I press on Build goes to Alpha, and one on Review to Beta
    And work started in Auth › Login goes to Beta, and in Billing › Invoices to Alpha
    When a module tells every session in Auth some news
    Then on Build only Alpha’s session is handed it, and on Review only Beta’s

  @UC-AGENT-4
  Scenario: A kehikko with no primary never borrows another kehikko’s
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Review has none
    And the space Auth uses Review, and Billing uses Build
    Then a start I press on Review asks me which agent, Alpha or Beta
    And so does work started in Auth
    And a start on Build still goes to Alpha

  @UC-AGENT-4
  Scenario: Work in a space no kehikko is remembered for goes to the primary of the kehikko I have open
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    And no space has a kehikko of its own yet, and my page has Review open
    Then work started in Auth goes to Beta, Review’s primary, not to the project’s first kehikko’s

  @UC-AGENT-4 @UC-TRACK-1
  Scenario: An item I adopt while on a kehikko brings its conversations to that kehikko
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And no space has a kehikko of its own yet
    When I adopt an item into Auth while I am on Review
    Then its conversations are placed on Review, not on the project’s first kehikko
    When Auth uses Build, and I adopt another while on Review
    Then they are placed on Build, the kehikko Auth shows

  @UC-AGENT-4
  Scenario: A secondary agent is marked on one kehikko without changing where work goes
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    And the space Auth uses Review, and Billing uses Build
    When I make Beta secondary on Build
    Then only Build remembers Beta as secondary when reopened, with Alpha still receiving starts and news
    When a module tells every session in Auth some news
    Then on Build only Alpha’s session is handed it, and on Review only Beta’s
    And older choices still work and the two roles always belong to different agents

  @UC-AGENT-5
  Scenario: Only my approval changes future starts across the project
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Review has none
    And the space Auth uses Review, and Billing uses Build
    And Checkout shares Build and other kehikot already use Beta, lack it, are full or keep it secondary
    When Root requests the Beta project preview twice at my direction
    Then one preview reaches my page without changing settings
    When I preview Beta across the project
    Then each kehikko appears once with its exceptions and starts still use the old choices
    When I apply the preview and repeat the operation
    Then new work in Checkout, Billing and Auth routes to Beta with no repeat writes or layout changes
