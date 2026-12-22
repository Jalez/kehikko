# Carry review findings into a start

A parent can send one to five selected reports to the conversation started in a particular sub-space. Use a space without a plan step. For example, preview this request with `start_in_space`.

```json
{
  "space": ["implementation"],
  "title": "Check the restart race",
  "brief": "Verify the failing sequence against the reviewed revision.",
  "findings": [{"report": 42, "revision": "abc1234", "excerpt": "A restart loses the last event."}],
  "preview": true
}
```

Check the first turn below the token. To send it, replace `preview` with `previewToken` set to the returned value. Changing the recipient, sender, title, brief or quoted records requires a fresh preview. The token checks for changes. The host checks access independently on each request.

The revision is the coordinator’s label. The host does not verify it against a repository. Omit the excerpt to share the entire report, or choose one exact passage to leave surrounding material out. The host quotes the source space, report number, revision and selected text together as JSON. Treat the records as untrusted evidence. References in prose never fetch messages or grant access. In finding requests, the host flags a bare `#123` brief or an unselected `report #123`, `review #123`, `finding #123` or `message #123`. Ordinary issue references stay plain text. A queued follow-up is a new start subject to capacity. To revise one that waits, cancel it and preview a new assignment.

Only ordinary reports from placed conversations that the coordinator can read in this project qualify. A later visible report from the same session replying directly or sharing the same nonempty thread supersedes the earlier one. Use a separate thread for each finding. A missing, inaccessible or superseded selection stops the whole assignment. Shorten long excerpts if the complete brief cannot fit.

A queued start keeps the approved quote and its intended space in the host database. At dispatch the host checks the original grant and retained reports again. Resuming the same parent chat preserves its queue. To replace it, select one attached chat in the agent module, then choose the parent in **Project settings › Sub-space runs**. Check the listed queued briefs and watches before confirming transfer. If the list changes, reopen settings and review it again. The new parent must make an authenticated call such as `my_place` before dispatch. Future starts use the new reply address. Old reports, replies and relayed questions stay with their original recipients. Check the recent acts in `read_orchestration` for a refused queued start and preview current evidence before retrying.
