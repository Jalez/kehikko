# Following a child run

After dispatch, use the start number from `start_in_space` or `read_orchestration`. For queued work wait for the actual start number. From the same parent conversation call

```json
{"action":"follow","start":42}
```

Set `objective:true` when subscribing to an active objective step. Pausing holds its follow. Stopping the objective or pressing Stop on the parent ends it permanently. Ordinary follows are independent. One-shot space watches work as before.

Use `{"action":"read","start":42}` to read outstanding events. Each identifies its start and originating module and session. A report number points to a message already readable with `read_messages`. The latest visible report replaces routine progress. A report alone never closes the follow. The first observed finished turn carries the latest report number, or records a silent exit if there was none. A failed start may have no session. A decision stays in the list even if the run finishes before you read it.

After handling events through number 3, call `{"action":"ack","start":42,"event":3}`. The cursor persists on this computer. A wake is stored once with its delivery marker. Unacknowledged events remain readable after a restart. Acknowledging the last event completes the follow. Use `{"action":"cancel","start":42}` to end it early. None of these actions starts or stops a child.

Follow notifications share the parent's quiet period and hourly wake limit. Ordinary delivery of messages, permissions and existing watches is independent. A follow tracks one start, not subsequent assignments to that space.

## When a child asks a parent directly

A direct question uses ordinary message delivery. A report watch covers the whole subtree, so progress from a second session can consume it. A question leaves it alone. When the report is addressed to the parent the watch relies on message delivery and adds no second digest. This routing decision proves neither dispatch nor a turn.

For new direct questions to the recorded parent, open **Agent messages** beside the Inbox and look under **Waiting for agents** for the count and questions. The question stays there until that recipient explicitly replies to its message number and original sender, or the message leaves history. The expanded list also shows report evidence. A batch result describes the provider call. A host read can precede input. Neither proves a turn, acknowledgement or a decision. A separate message without a reply link cannot close the question.

If the host cannot reach a provider before dispatch, it schedules one targeted check after five seconds, or folds it into the next knock. The retry expires after one minute and rechecks the parent, controls and read state. A lost response leaves dispatch uncertain. The host never resends a message body or starts a session to recover a knock.

### Delivery claims

Providers that opt into durable delivery preview unread messages through the existing authenticated messages.read call. A preview counts eligible messages after its optional exclusive message number. It may run while the parent works. The host checks parent controls again at claim time. A worker waiting for permission only blocks its own session.

The claim reserves the exact eligible prefix in SQLite before input. A provider with a narrower filter can claim an ordered subset using filtered=true. Skipped messages remain available. Concurrent notes can take later messages while a claim is pending. A provider that reports rejection before any write releases the batch for one more attempt, including across restart. A second rejection exhausts that retry. Missing receipts and uncertain writes stay reserved. Submission means the provider reported writing input. It cannot confirm that a turn started or that the agent saw the question.

Older providers keep their existing cursor behavior. An old host cannot recover a batch lost after the cursor moved. There is no replay from history.

## Retiring an obsolete child request

Closing a run leaves its questions alone. If you reassigned work and one of the child’s decisions is obsolete, check the item in `read_inbox`. From the conversation that started it, copy the matching start and retire revision from `read_orchestration`. Call `close_run` with all three fields together.

```json
{"start":42,"retire":"<current revision>","why":"The build moved to another worker."}
```

This puts away just that revision, even if the child is offline. Earlier records the parent action and the person can undo it. The run stays unchanged. No answer is sent. A replacement question needs a fresh review. Each question has its own revision, including older turn questions and migrated decisions. Other questions stay open even when the child is waiting. Program permissions stay with the person.
