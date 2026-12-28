@world:kehikot
Feature: Agents and modules
  Every agent module reaches Kehikot through the same door, so what one agent can do, any can. A module I uninstalled is gone until I install it again.

  @UC-AGENT-2
  Scenario: A conversation outside any project can send a message once it names its place
    Given a conversation that Kehikot does not know, in no project
    When it sends a message to the project
    Then it is told to name its place first, and nothing is sent
    When it names the project as its place and sends the message again
    Then the message is sent
    And it can read the message back

  @UC-AGENT-2
  Scenario: Only an explicit reply links an answer to a question
    Given a conversation that the agent module Alpha placed in the project
    When an outside conversation asks Alpha a question
    Then Alpha sees how to reply to that exact question
    And a malformed reply is refused even with a destination
    And the sender sees only the explicit answer linked to the question
    And Alpha sees no reply example for the answered question
    When the outside conversation asks four more questions
    Then Alpha sees one reply example and a short list of unanswered question IDs

  @UC-AGENT-1
  Scenario: A replacement connection proves its own identity before running sub-spaces
    Given the project has a space Auth, and the agent module Alpha
    And Alpha starts a conversation at Root, and one in Auth
    When the Root conversation reconnects without its key and names Root
    Then it sees its connection’s limits and how to recover its place
    When it presents its own key on the replacement connection
    Then it can read orchestration while another connection still cannot

  @UC-AGENT-1
  Scenario: Kehikot knows which conversation used a module’s tools
    Given a conversation that the agent module Alpha placed in the project
    And a module installed a moment ago, that shows who calls whom
    When the conversation uses that module’s tools
    Then the call is said to be from Alpha’s conversation
    When someone uses them with a key Kehikot never gave
    Then that call is said to be from no conversation

  @UC-AGENT-2 @UC-INBOX-1
  Scenario: A message does not answer a permission prompt: only I do
    Given a conversation of the agent module Alpha is stopped at a permission prompt
    When another conversation sends it a message
    Then the sender is told that only I can answer the prompt
    And the prompt still needs me
    When I answer the prompt, and the conversation works on
    Then nothing is said to wait for me any more

  @UC-AGENT-3
  Scenario: Adopting is a skill any agent conversation can use
    When an agent module installs Kehikot’s adopt skill
    Then the skill says how to read what no space holds and how to place each item
    When an agent asks what is waiting to be adopted in a project that tracks nothing
    Then it is told nothing is waiting

  @UC-AGENT-3
  Scenario: A conversation at Root gets the orchestrator’s skill by itself, and one in a space does not
    Given the project has a space Auth, and the agent module Alpha
    When Alpha starts a conversation at Root, and one in Auth
    Then the one at Root is handed the skill, which says the spaces do the work
    And the one in Auth is not
    When the context of the one at Root is cleared, and Alpha asks again what it should know
    Then it is handed the skill again
    And it can read the skill at the door too

  @UC-MOD-5
  Scenario: A module I uninstalled stays uninstalled after a restart
    Given the module Alpha is installed
    When Alpha is stopped and I uninstall it
    And the app restarts
    Then Alpha is not in the module list
