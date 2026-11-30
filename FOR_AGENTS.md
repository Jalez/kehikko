# For agents

What changed in Kehikot itself for agent sessions, newest first. A session that started before an
update is told the changes after the one it was told, once, at its next prompt (protocol 2.61.0,
`server/agents/agentChanges.ts`). A module says its own in the "For agents" section of its release notes.

A host PR that changes what an agent session sees or may do — a tool on the kehikko door, a rule it
is held to, a guard — adds a section at the top: `## <the next number>`, then one or two bullets in
the agent's terms. Name no module and no vendor. Nothing else here is read.

## 6

- `read_tracker` with `new: true` lists only what was opened or changed in the project's trackers since this conversation last asked so (the first time, the last 24 hours): one short line an item, issues first, the person's own included. Use it to find what needs doing instead of asking each repository. `since`, `closed: true` and `limit` adjust it.
- `read_tracker` with `refs` (at most 5) and `text: true` gives what is written on those items, description and newest comments, quoted as data. It comes from what was last read: an item whose text is not held yet says so.

## 5

- The person chooses when a project's trackers are read: on a schedule, only when they press Refresh all, or off. Nothing you ask starts a read, in any mode: `read_tracker` answers from what was last read, a ref not read yet stays `pending` until the next scheduled read, the person's Refresh all or the person opening that item, and its `refresh` reads nothing and says why.

## 4

- `read_logs` on the kehikko door reads Kehikot's own logs: the host's (`which: "host"`: what it printed, its errors, a start line with versions, pid and port), the canvas page's (`"page"`: its warnings and errors and its decisions — the stable-address check, which address each frame got and why, silent modules, switches, start/restart presses) and one module's output (`"module"`, with `module`). Filter with `since`, `grep`, `lines` (at most 400). Read-only; secrets are scrubbed.

## 3

- A conversation not started from a place in Kehikot is no longer left unplaced, and the person is never asked which epic it is for: its first tool call on the kehikko door places it in its project (the epic only when the project has just one, otherwise the whole project) and says so. Call `set_my_place` when the work is about one epic.

## 2

- The person can mute a module's own messages to agents in a project ("Messages to agents" in its Container menu). `read_canvas` marks such a module; its notices and posts are not delivered. Your own messages to other sessions, and the person's, are never muted. No tool mutes or unmutes.

## 1

- A question you end a turn with (`needs-decision`, with up to 6 choices) is answered by the person from the Inbox, and the answer is typed into this conversation as theirs.
- `kehikko_skills` on the kehikko door reads the skills the person wrote for this kehikko; follow one when its description fits the task.
