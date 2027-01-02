@world:kehikot
Feature: The Inbox remembers what I did with it
  The Inbox is one record of what modules need, are doing and have said. What I have seen stays seen and what I dismissed stays away — across restarts, and when a module says the same thing again.

  @UC-INBOX-1
  Scenario: A finished item I have seen stays seen after a restart
    Given the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)
    When I see "Tests pass"
    And the app restarts
    And Alpha tells the Inbox the same list again
    Then "Tests pass" is still seen
    And "Pick a colour" still needs me

  @UC-INBOX-1
  Scenario: An item I dismiss leaves at once and stays away after a restart
    Given the module Alpha told the Inbox "Pick a colour" (needs me) and "Tests pass" (done)
    When I dismiss "Pick a colour"
    Then "Pick a colour" is put away at once
    When the app restarts
    And Alpha tells the Inbox the same list again
    Then "Pick a colour" is still put away

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: I clear a batch an agent proposed with one press, and the agent is told
    Given two modules each left an item in my Inbox, and an agent is placed in the project
    When the agent proposes clearing both
    Then it is told my one press decides, not a yes in its conversation
    And nothing is cleared yet
    When I press Clear them on the proposal
    Then both items are put away, and the proposal no longer asks me
    And the agent is told what was cleared
    When I press Clear them on it again
    Then I am told it no longer asks, and nothing changes

  @UC-INBOX-1
  Scenario: A direct message leaves the question in Needs you
    Given a conversation of the agent module Alpha asks me "Which name should the parser have?"
    When another conversation suggests a name in a message
    Then the question still needs me and the message reaches Alpha

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: Only my named answer resolves one of two decisions
    Given Alpha has two decisions for the same conversation
    When another conversation reports progress and Alpha works and finishes
    And I open one decision in its conversation
    Then both decisions still need me
    When I answer the older decision and the host restarts
    And a delayed landing arrives for both decisions
    Then only that decision has my answer and its message identifies it
    When I dismiss the other decision and the host restarts
    Then the other decision is put away without an answer
    And only its conversation gets one dismissal report even after Undo and another press

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: Dismissing a group tells each reporting conversation only about its own current items
    Given Alpha has two decisions for the same conversation
    When I dismiss a group including a stale item and an unknown conversation
    Then each known conversation gets one private report for its own dismissed items

  @UC-INBOX-1
  Scenario: A conversation keeps asking while it writes its closing reply
    Given Alpha reports a single decision for its conversation
    When the same turn makes another model call
    Then the single decision still needs me
    When the turn finishes four seconds after asking
    Then the single decision still needs me
    When the host restarts and Alpha repeats both updates
    Then the single decision still needs me
    When Alpha goes silent
    Then the single decision still needs me
    When Alpha withdraws the decision after I type my answer
    Then an agent reading the Inbox finds nothing needing me

  @UC-INBOX-1
  Scenario: A conversation finishes without reporting the intervening model call
    Given Alpha reports a single decision for its conversation
    When the turn finishes four seconds after asking
    Then the single decision still needs me

  @UC-INBOX-1
  Scenario: A decision its conversation went past leaves Needs you
    Given a conversation of the agent module Alpha ends its turn asking me to decide "Push the branch?"
    When that conversation later says it finished
    Then the decision is put away as answered
    And an agent reading the Inbox finds nothing needing me

  @UC-INBOX-1 @UC-AGENT-3
  Scenario Outline: I can press a choice or write my own answer
    Given Alpha asks for my decision with Approve and Deny
    When I answer from the Inbox with "<reply>"
    Then Alpha receives my words "<reply>" via the Inbox
    And my answered question is dismissed and cannot be sent twice

    Examples:
      | reply                  |
      | Approve                |
      | Deny                   |
      | Please wait for Monday |

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: Write to a conversation without answering its question
    Given Alpha asks for my decision with Red and Blue
    When I write "Start with the parser" to Alpha from the Inbox
    Then Alpha receives my words "Start with the parser" via the Inbox

  @UC-INBOX-1 @UC-AGENT-3
  Scenario Outline: An open question survives the move to the Inbox
    Given Alpha has a question in the former mailbox and <count> successor container
    When the mailbox retires into the Inbox
    Then the Inbox alone occupies column <column>
    When I answer from the Inbox with "Approve"
    Then Alpha receives my words "Approve" via the Inbox
    And my answered question is dismissed and cannot be sent twice

    Examples:
      | count | column |
      | no    | 0      |
      | one   | 5      |

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: A late press cannot approve a different request
    Given Alpha asks for my decision with Approve and Deny
    When Alpha replaces the question before my press
    Then the new question remains unanswered and Alpha gets no approval

  @UC-INBOX-1
  Scenario: A stopped conversation stays visible while only a permission prompt needs me
    Given Alpha reports a stopped conversation and another waiting for permission
    Then only the permission prompt needs me and both records remain open

  @UC-INBOX-1
  Scenario: A parent’s stalled run leaves the uninstall decision first
    Given the Inbox still holds a stalled run and a retired module offer
    Then only uninstalling needs me and the stalled run stays visible as status

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: A question and a report to the parent stay in its messages
    Given Alpha receives a question and a report addressed to its conversation
    Then Alpha reads both and neither needs me
    And the header separates agent questions from personal counts across projects

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: Write to a verified conversation in the right project
    Given the same conversation name is listed in two projects but known in only one
    Then only the verified project offers Write to and the relayed question still needs me

  @UC-INBOX-1
  Scenario: A step decision survives a restart and reaches one available conversation
    Given two steps share a decision in a nested space without a conversation
    When I answer the waiting step and the host reloads
    Then one saved answer waits and reaches the fallback when the primary is offline

  @UC-INBOX-1
  Scenario: Opening a decision's external action needs a fresh press
    Given two steps share a decision in a nested space without a conversation
    Then Next cannot open the external action and a visit does not answer the step

  @UC-INBOX-1 @UC-AGENT-2
  Scenario: Only the authorized parent can resolve a relayed question
    Given I allow a parent to answer two questions from its child
    When a different session replies and then the parent replies to the first relay
    Then only the first question records the parent as answering

  @UC-INBOX-1 @UC-AGENT-3
  Scenario: An explicit chat resolution survives a stale activity replay
    Given Alpha has two decisions for the same conversation
    When Alpha omits both questions and reports them again
    Then both decisions still need me
    When Alpha confirms a chat answer to the first decision
    Then no completion notice appears for the decision
    When Alpha omits both questions and replays them after a restart
    Then only the second decision returns

  @UC-INBOX-1
  Scenario: Only a fresh answer resolves a replacement decision
    Given Alpha reports a single decision for its conversation
    When Alpha replaces its single decision before my answer arrives
    And I answer the replacement decision
    Then an agent reading the Inbox finds nothing needing me

  @UC-INBOX-1
  Scenario: A dismissed single decision stays dismissed
    Given Alpha reports a single decision for its conversation
    When I dismiss the single decision and Alpha repeats it
    Then an agent reading the Inbox finds nothing needing me

  @UC-INBOX-1 @UC-AGENT-3
  Scenario Outline: Go to the asking conversation from Inbox or the agent header
    Then the synthetic host routes the <route> opening

    Examples:
      | route    |
      | explicit |
      | ordinary |

  @UC-INBOX-1
  Scenario: Tracker updates narrow and settle a question across reconnect
    When tracker updates arrive for an Inbox question after it was shown to me
    Then a closed unmerged change is recorded without an approval
