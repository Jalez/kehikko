@world:kehikot
Feature: A space's primary agent hands out its work, and its secondary takes over at a usage limit
  A space hands work to its sub-spaces and gets their reports. Its primary agent does that, with no other role for me to choose. While the primary is out of usage, the secondary does it, and hands it back when the limit resets. Private messages, waiting tasks and watches stay with the conversation they belong to until I move them.

  @UC-AGENT-6
  Scenario: The primary agent's conversation hands out the work, whichever agent came first
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Beta has a conversation in Auth, which hands out its work
    When Alpha opens a conversation in Auth
    Then Alpha's conversation reads what Auth has open and hands out its work
    And Beta's conversation is refused in words that name Alpha as the primary agent and no setting of a parent
    And the header of Auth asks me nothing

  @UC-AGENT-6
  Scenario: Another agent alone in a space is told which agent hands out its work
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    When Beta alone has a conversation in Auth
    Then Beta's conversation is told that Alpha hands out the work and has no conversation there

  @UC-AGENT-6
  Scenario: The secondary takes over while the primary is out of usage, and hands it back
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    When Alpha says it is out of usage
    Then Beta's conversation is told once that it takes over from Alpha
    And my Inbox says once that Beta takes over
    And work Beta starts in Login runs with Beta, and it is told why
    And Alpha's watch stays with Alpha, and the header of Auth offers me to move it
    When Alpha's limit resets
    Then Alpha's conversation hands out the work of Auth again and still has its watch
    And both conversations are told once that it was handed back

  @UC-AGENT-6
  Scenario: A run that meets a usage limit before it does anything did not start, and the other agent can do the same task
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    When that run ends on Alpha's usage limit
    Then the space's work says it did not start because Alpha is out of usage, and it is not at work
    And my Inbox says “Fix sign-in” did not start: out of usage
    And Beta can start “Fix sign-in” in Login, and close the run that did not start

  @UC-AGENT-6
  Scenario: A start failure reported before the usage event still releases the space
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha reports starts asynchronously
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    When Alpha reports that the start failed
    And that run ends on Alpha's usage limit
    Then the space's work says it did not start because Alpha is out of usage, and it is not at work
    And my Inbox says “Fix sign-in” did not start: out of usage
    And Beta can start “Fix sign-in” in Login, and close the run that did not start

  @UC-AGENT-6
  Scenario: A delayed start confirmation preserves the run's usage-limit outcome
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha reports starts asynchronously
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    When that run ends on Alpha's usage limit
    Then the space's work says it did not start because Alpha is out of usage, and it is not at work
    When Alpha confirms the start after it hit the limit
    Then Beta can start “Fix sign-in” in Login, and close the run that did not start

  @UC-AGENT-6
  Scenario: A run that worked before it met a usage limit stopped, and what it left is read before its task goes on
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    And that run has worked
    When that run ends on Alpha's usage limit
    Then the space's work says it stopped because Alpha is out of usage, and to read what it left first
    And my Inbox says “Fix sign-in” stopped: out of usage
    And Beta's conversation is told that it stopped, and to read what it left before going on
    And Beta can start “Fix sign-in” in Login, and close the run that stopped

  @UC-AGENT-6
  Scenario: With no secondary I am asked one question, and my answer lets that agent take over
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    When Alpha says it is out of usage
    Then a start by Alpha's conversation is refused in words that name Alpha and say who chooses
    And my Inbox and the header of Auth ask who takes over from Alpha, and offer Beta
    When I let Beta take over
    Then Beta's conversation is told once that it takes over from Alpha
    And the header of Auth asks no more who takes over

  @UC-AGENT-6
  Scenario: Several conversations of the primary agent: I choose one by its title, and what waits moves in the same press
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    When Alpha opens a second conversation in Auth, “Plan the release”
    Then both are refused in words that send me to the header of Auth
    And the header of Auth asks which of the two, by title and when each was last active
    When I choose “Plan the release” there without saying what moves
    Then nothing is chosen, and the watch stays where it was
    When I choose “Plan the release” there with the watch it names
    Then “Plan the release” hands out the work of Auth and has the watch
    And the header of Auth asks me nothing

  @UC-AGENT-6
  Scenario: Only the originating parent can retire an obsolete child request
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    And Login asks for a terminal and separately asks about release timing
    And the child has no host connection
    When the parent retires the obsolete child request after reassigning the work
    Then only the terminal request is put away without an answer and I can undo it
    And a new question in the retired slot appears again

  @UC-AGENT-6
  Scenario: An obsolete child request key expires when Login asks again
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    And Login asks for a terminal and separately asks about release timing
    When Login replaces the obsolete child request with the same timestamp
    Then the old revision cannot retire the new question or a permission prompt

  @UC-AGENT-6
  Scenario: A successor does not inherit authority over an obsolete child request
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    And Login asks for a terminal and separately asks about release timing
    When Alpha says it is out of usage
    Then Beta can read the run but cannot retire Alpha’s decision

  @UC-AGENT-6
  Scenario: A waiting child has separate decisions and a program prompt
    Given the project’s spaces are Auth › Login › Errors and Billing › Invoices › Overdue
    And Alpha is the primary agent and Beta is on the kehikko beside it
    And Beta is the secondary agent
    And Alpha and Beta each have a conversation in Auth, and Alpha watches Login
    And Alpha started “Fix sign-in” in Login
    And Login asks for a terminal and separately asks about release timing
    And Login waits with a turn question and a program permission prompt too
    When the parent retires the legacy release question and the turn question separately
    Then the terminal question and program permission still wait
