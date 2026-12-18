# kehikot-connector — any app connected in one conversation (design)

**Status: approved and built: §1 (the skill), §2 (routes) and §3 (the door's tools, `connect_app` with them). Its first run in an app is next (§5).**
It replaces hand-built PRs per app. The receiving side (#974) stays as it is.

The idea in one line: **the app sends what happened, Kehikot decides where it goes.** A skill wires the smallest
sender into any app. Routing lives in Kehikot, so it changes live with no redeploy, from the page or by an agent.

## 1. The skill: `kehikot-connector`

Kehikot ships it like its other skills (`skills/kehikot-connector/SKILL.md`). An agent runs it in **any** project's
conversation. It takes one conversation, and the person answers one question.

1. **Read the app** (read only): its stack, its server error hook (`handleError`, Express error middleware, a
   Python `excepthook`…), its client entry, any existing "report a problem" dialog, and same-origin iframes and canvases.
2. **Ask once**, with choices: *"Relay these? runtime errors (server and page) · reports to an agent from «the
   dialog it found» · … — and send each to: «spaces from read_map» · Inbox · agents · start a conversation when nobody
   is there."* The answer becomes routes (§2), not code.
3. **Register** with the door's `connect_app {name, kinds, envFile}`. Kehikot makes the app and writes its key **straight
   into the app's env file**. It refuses a file that is not inside the project or that `git check-ignore` does not
   ignore. **The key never appears in the tool's answer**, so it never enters a transcript. The answer gives the app's
   id and the file it wrote.
4. **Set routes** with `set_connection_route`, one call per kind, from the answer in step 2, before anything is sent.
5. **Wire the sender** in a worktree branch of the app, never the person's checkout. It is one small file, copied
   from the end of the skill: Node or Bun, the page with its route, Python; any other stack is written from the
   skill's table of the wire. It reads the URL and the key from the env and POSTs `{id, kind, title, body, data,
   group, attachments}`, **no destination**. It has a 3 s timeout, never throws, and does nothing without the env.
   Then the two or three hooks to call it from.
6. **Prove it**: send one event of each kind with `test: true` through the sender, see each land where its route says
   (`read_inbox`), and open the app's PR. Report.

**As built:** a skill is one file here, so the senders are in `SKILL.md` and not beside it.
`behaviour/harness/connectedApp.ts` (for `behaviour/features/connector.feature`) takes them out of the served text and runs them against a real host, so a sender
that does not work fails there. `connect_app` records the kinds, so a sender says no `hello`. The canvas picture is
told in words, not as code: nothing here could run it.

The person approves only the step-2 question and the app's PR. Nothing else asks for a token, an account or a scope.

## 2. Routing in Kehikot, changed live

A route belongs to an app: **kind → where**. It is read on every event, so a change applies to the next event.

| field | meaning |
|---|---|
| `kind` | an exact kind (`bug.runtime`), or `*` for the app's other kinds |
| `spaces` | one or more spaces of the app's project, followed when moved (by last id, as now); `[]` = the event's own `target`, else the Inbox under "Arrived, not placed" |
| `to` | `inbox`, `agents`, or both |
| `start` | start a conversation when nobody is in the space (held to the space-run limits, one per item an hour: #979's rule, moved from the app to the route) |

- **Resolution:** the exact kind's route, else `*`. If there is no route, the event's own `target` is used: the old
  env `TARGET`, now only a default for apps wired before this. Else the Inbox under Arrived. Several spaces: one item
  per space, deduped as now.
- **On the page** (Settings › Connected apps, each app): a row per kind the app has said (`hello`) or sent. Each row
  has a space picker, Inbox and Agents toggles, and "start when empty". An unrouted kind shows as such.
- **As built:** the store, the one writer and the page's rows are `server/connect/routing.ts`; where an event goes is
  `placing` in `server/connect/deliver.ts`. `spaces` absent in an edit keeps them, `null` takes the route
  away, and `[]` names no space: the event goes where its own target says, else to Arrived. In a route's own spaces, agents need a conversation (not Root) and `start` needs agents: asking for one without the
  other is refused, and dropping one drops what needed it. An event is news in the Inbox unless the person's
  **route** makes it need them (`severityAt`): it sends the kind to the Inbox and the app's `hello` says that kind
  needs an answer, or it sends it to agents and nobody takes it (nobody there, or the start failed). Nothing an event
  says of itself raises it; `severity: "fyi"` lowers it. With no route it is news. A route's space that is gone, or that
  was picked in a project that is no longer the app's home, sends the event to Arrived, saying so.
- **To agents** is to ONE conversation: the space's own (`Orchestration.spokesOf`), never every session in it or under
  it. With nobody there, the route's `start` decides.
- **A test event** (`kehikot.test`, or any event with `test: true`) lands where its route says, low in the Inbox,
  tells no agent, starts nothing, and clears itself after ten minutes. Anything that tries a relay out sends this.
- **The old switch** (one per app, #979): one that was on is, once the host is updated, a `*` route that says only
  `start`. It names no space, so each event still goes where its own target says.
- **Storage:** a `connect_routes` table in `frame.sqlite`. Its space paths are followed when a space moves, as
  `connect_items` is now. It has **one writer**, `editRoutes` (one edit per call, no change means no write), which
  the page (`POST /host/connect/routes`, PAGE_ONLY) and the door both use.

## 3. The door: an agent can route too

- `read_connections`: the apps, their kinds, routes, last events and counts. Never a key, not even its fingerprint.
- `set_connection_route {app, kind, spaces?, to?, start?}`: one edit through `editRoutes`, with the same checks as
  the page. Spaces must be in the app's project.
- `connect_app` (§1.3). The new app lands in the Inbox as *"«name» was connected by an agent: Revoke"*, so the
  person always sees it.
  - **As built** (`server/connect/connectApp.ts`): it writes `KEHIKOT_CONNECT_URL` and `KEHIKOT_CONNECT_KEY` at the end
    of the env file, and connects to the conversation's own project only. Everything that can refuse is checked before
    there is a key, and an app whose key could not be written is taken back. The file must be named like an env file,
    be a plain file (no link) inside the project by its real path, and be ignored by git. An app of the same name in
    the project, or a file that already holds a key, is refused: a new key is the person's. The Inbox line has Revoke
    and Keep it (`server/connect/madeByAgents.ts`).
- **The same rules as `set_tracker_source`:**
  - work a parent started is refused all three acts (settings are the person's);
  - **rotate and revoke stay the person's**, on the page;
  - turning on `start` from the door is refused when the person's rule is *never*.

## 4. What stays, what changes

- **#974 (merged)** stays whole: the endpoint, keys by fingerprint, dedupe and counts, attachments as files,
  Arrivals, the page and its lazy chunk. Added: routes beside the event's `target`.
- **#979 (open, slice 2)**: the start logic stays. **Its per-app switch becomes the route's `start`.** Proposal: merge
  #979 as is (the switch is off by default and harmless), and the routing PR moves it to the route.
- **Storefront's hand-built PR (Storefront stands for the first app)** was merged there before the skill was built. Its
  code is where the senders come from. It works as it is, with its own env names and `KEHIKOT_CONNECT_TARGET`; running
  the skill in that app replaces it with the skill's sender and routes. How an agent changes the app (`fixWith`) goes in
  each event's `data`, which is what the agent is handed.

## 5. Build order, once approved

1. Routes: table, `editRoutes`, resolution, the page rows, the door's `read_connections` / `set_connection_route`.
2. `connect_app` with the key written to the env file only.
3. The skill and its sender templates; first run in Storefront, which replaces its hand-built code.

Each is its own PR, green, with release notes.
