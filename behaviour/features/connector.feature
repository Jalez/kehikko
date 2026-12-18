@world:my-app
Feature: My app’s errors reach the space I chose
  One conversation connects an app of mine: the connector skill adds a small sender to it, and a route in Kehikot says where each kind goes. The app never says where, and never shows its key.

  @UC-APP-1
  Scenario Outline: An agent connects my app, and an error it meets is in the Inbox of the space I chose
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And my app, written in <language>, is in the project
    When an agent follows the connector skill, and sends its errors to the Inbox of Auth
    And somebody meets an error in my app
    Then my app answers them as it did before
    And the error is news in the Inbox of Auth, without what was in the address after its “?”
    And the agent was never shown my app’s key

    Examples:
      | language |
      | Bun      |
      | Python   |

  @UC-APP-1
  Scenario Outline: Trying the connection out is quiet, and lands where the real errors will
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And my app, written in <language>, is in the project
    When an agent follows the connector skill, and sends its errors to the Inbox of Auth
    And the agent tries it out
    Then the try is in the Inbox of Auth, and does not need me

    Examples:
      | language |
      | Bun      |
      | Python   |

  @UC-APP-1
  Scenario: An error in my app’s page, and one in a frame inside it, arrive through my app’s own server
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And my app, with a page, is in the project
    When an agent follows the connector skill, and sends its errors to the Inbox of Auth
    And its page meets an error, and so does a game in a frame on it
    Then both are in the Inbox of Auth

  @UC-APP-1
  Scenario: My app works as before while Kehikot is closed
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And my app is in the project
    When an agent follows the connector skill, and sends its errors to the Inbox of Auth
    When I close Kehikot, and somebody meets an error in my app
    Then my app answers them as it did before
    And it is still running, and answers the next one
