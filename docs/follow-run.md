# Following a child run

After dispatch, use the start number from `start_in_space` or `read_orchestration`. For queued work wait for the actual start number. From the same parent conversation call

```json
{"action":"follow","start":42}
```

Set `objective:true` when subscribing to an active objective step. Pausing holds its follow. Stopping the objective or pressing Stop on the parent ends it permanently. Ordinary follows are independent. One-shot space watches work as before.

Use `{"action":"read","start":42}` to read outstanding events. Each identifies its start and originating module and session. A report number points to a message already readable with `read_messages`. The latest visible report replaces routine progress. A report alone never closes the follow. The first observed finished turn carries the latest report number, or records a silent exit if there was none. A failed start may have no session. A decision stays in the list even if the run finishes before you read it.

After handling events through number 3, call `{"action":"ack","start":42,"event":3}`. The cursor persists on this computer. A wake is stored once with its delivery marker. Unacknowledged events remain readable after a restart. Acknowledging the last event completes the follow. Use `{"action":"cancel","start":42}` to end it early. None of these actions starts or stops a child.

Follow notifications share the parent's quiet period and hourly wake limit. Ordinary delivery of messages, permissions and existing watches is independent. A follow tracks one start, not subsequent assignments to that space.
