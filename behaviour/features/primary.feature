@world:primary
Feature: Space agents and legacy primary agent settings
  The first scenarios describe the layout choices the host must preserve when migrating. Root and each space then keep their own choices.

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
    Then each space appears once with its exceptions and starts still use the old choices
    When I apply the preview and repeat the operation
    Then new work in Checkout, Billing and Auth routes to Beta with no repeat writes or layout changes

  @UC-AGENT-4
  Scenario: Root and Auth keep independent agents through a layout switch and restart
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    When Root and Auth migrate from Build and Auth chooses Beta
    Then switching Auth to Review and back preserves both spaces after restart
    And hiding Beta cannot give Auth’s work or shared news to Alpha
    And a private message for Alpha stays private even with Beta primary

  @UC-AGENT-4
  Scenario: Conflicting legacy choices pause Root routing until I choose
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    When Root has no remembered layout and I migrate the old settings
    Then Root needs a choice and both original layouts keep their agents

  @UC-AGENT-4
  Scenario: Recovery uses the layout inherited before the project went offline
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    When the project is unavailable during migration and Root switches to Review
    Then Auth recovers Build’s choice when the project returns

  @UC-AGENT-4
  Scenario: Switching between different sole agents requires a space choice
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    When Build holds only Alpha and Review holds only Beta
    Then neither can take Auth’s work or shared news until I choose

  @UC-AGENT-4
  Scenario: Warn only when every assigned agent is missing from this kehikko
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Root assigns Alpha and Beta while Auth assigns neither
    Then loading and unassigned Auth show no missing agents
    And Root names both on an unrelated layout and clears on switching to Beta alone
    And adding either assigned agent clears the warning before settings refresh

  @UC-AGENT-4
  Scenario: A tertiary agent takes over after the secondary and yields when usage returns
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    And Alpha is Build’s primary agent, and Beta is Review’s
    When I assign three distinct agents to Auth › Login
    Then work and delegation follow their order across layouts without changing Root

  @UC-AGENT-4
  Scenario: A stale settings target never redirects to the active space
    Given a project with the kehikot Build and Review, each with the agents Alpha and Beta on it
    Then Space settings keeps Root and nested targets separate even when a target disappears
