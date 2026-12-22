# A review survives two handoffs

Run `bun test ./behaviour/handoff/handoff.behaviour.ts` from the combined checkout
of #1165, #1166 and #1167. This standalone Gherkin runner stays outside the
shared feature registry. Run it explicitly alongside the main suite.

The [use cases](../../docs/use-cases.md) are UC-OBJECTIVE-1, UC-AGENT-1,
UC-AGENT-2 and UC-SPACE-3. Root follows a review while coordinating two
dependent steps. An older session replies in the same space. Only the current
reviewer's final report should lead to the selected evidence in Fix.

Each restart closes SQLite and reconstructs the host objects from the same
scratch file. The scenario records delivery before closing and acknowledges
after reopening. It separately checks pending wakes, coordinator messages,
notifications, queued starts and first turns. The replacement must see the
previewed excerpt and have no access to the original message.

The fixture supplies session facts, capacity and a local agent transport.
It calls the follow reconciliation and delivery hooks directly. It does
not exercise network transport, polling timers, actual process death,
tracker access or the later approval and merge steps.
