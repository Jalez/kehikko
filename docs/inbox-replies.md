# Inbox replies and migration

A question with `asks.answerHere` offers a text field and any suggested answers.
On a press the host checks the question again, sends the answer as the person's
message to its session, and dismisses that item in the same transaction. An
unsent reply leaves the question open. A program's live permission prompt still
needs the person in that program. **Write to…** sends a separate message via
`inbox.say` and leaves questions open.

At startup, a retired module with a listed successor gives that successor its
rectangle. An existing successor keeps its own position. Questions addressed to
a mailbox the Inbox replaced move into the record with their original message
ids so a reply reaches the conversation that asked.

## Status and conversation addresses

A stalled run wakes its parent. The Inbox shows the stall as ongoing status,
including earlier records and stopped turns without a question. It stays out
of Needs you, Next, personal counts and alerts. Agent questions and reports
addressed to a parent stay in its messages. Open **Agent messages** beside the
Inbox to see the current project's history and delivery states, even when the
Inbox is on the canvas. Only this menu shows **Waiting for agents** and the
number of pending questions. Questions marked **Recipient unavailable** appear separately. A question for the person remains
theirs while a parent may help answer it. Permission prompts and the retired
module uninstall choice still need the person.

The optional 2.209 field `writeTo` on an `inbox.read` item names a conversation
known to the host in that project. Older readers ignore the field. Omit the
action when it is absent. Never derive an address from a thread key or item id.
Use the enclosing project's id for items elsewhere. On a press, `inbox.say`
checks the address again in that project. A message leaves the item open.

## Dismissing an item

When you press Dismiss, the host privately tells the reporting conversation which
item IDs you dismissed. It asks the agent to resend only if it still needs an
answer. Dismissal grants no approval, answers nothing and resends nothing.

The host checks the state, entry time and session captured at the press. It
groups items by exact module and session within the project. Without a known
reporting session, or if a reply address conflicts, dismissal stays local.
Delivery uses normal host report limits. Undo restores visibility only. Repeating
a dismissal of the same revision, even after restart, sends no second report.
Answers, automatic clearing and agent or parent cleanup send none.
