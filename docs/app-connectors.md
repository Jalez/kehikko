# App connectors — design, and slice 1 as built

The person's own apps (any app) **decide what they relay** into Kehikot, and may
**name where it goes**. Kehikot **receives, validates and delivers**: to the named target when there is one, by its
own routing when there is not, and never silently drops anything. No app and no vendor is known to the host; an app
describes itself.

Part of CONNECTORS (`docs/connectors.md`): the same rules hold — nothing inbound from the internet, nothing lost
offline, no added cost at rest, secrets never in a project, the host names no vendor.

**Decided (Root, for the person):** design A; server apps through an SSE feed the app serves; unplaced events in
the Inbox; agents propose routes, never place them. Pilot app: storefront. **Slice 1 is built** (§6).

## 1. The contract an app speaks

### Hello (once, and again when it changes)

```http
POST /connect/v1/hello            Authorization: Bearer <app token>
{ "app": "storefront", "name": "Storefront", "version": "3.2.0",
  "kinds": [
    { "kind": "order.failed", "summary": "An order could not be fulfilled", "severity": "needs-you",
      "fields": { "orderId": "string", "customer": "string", "reason": "string" } },
    { "kind": "deploy.done", "summary": "A deploy finished", "severity": "fyi" } ] }
```

The app says what kinds of event it has and their shape; the host shows that to the person when they place a kind.
It is a description, not a permission: the token decides what the app may do.

### Events

```http
POST /connect/v1/events           Authorization: Bearer <app token>
{ "id": "ord-81723-failed",                  // the app's id: the same id twice is one event (dedupe)
  "kind": "order.failed",
  "at": "2026-12-16T14:02:11Z",
  "title": "Order 81723 failed: card declined",   // one line, text only
  "body": "…",                                    // optional, text only, capped
  "data": { "orderId": "81723", "customer": "…", "reason": "card_declined" },  // capped JSON
  "link": "https://storefront.example/orders/81723",  // optional, shown as text the person may open
  "target": "kehikot:storefront/space/checkout/payments?to=inbox" }  // optional
```

Answers `202 { delivered: [ …where it went… ] }`, or `200` for a duplicate `id`, or a refusal saying why in one
sentence (unknown kind is NOT a refusal: it is delivered as an unplaced event and the kind is learned).

### Target grammar — one string, all parts optional

`kehikot:<project>/space/<path>[@<kehikko>][#<module>]?to=<delivery>&role=<who>`

| Part | Means | Resolved against |
|---|---|---|
| `<project>` | a project by name or id | the projects the app's token may reach |
| `space/<path>` | a space by its path of ids at any depth | the live tree; a moved or renamed space is found through the move log (§3) |
| `@<kehikko>` | which kehikko to show it on | the space's kehikot |
| `#<module>` | hand it to one module that `uses` the new `connectors.receive` method | modules on that place |
| `to=` | the delivery kind (below) | default per kind's `severity` |
| `role=` | `agents` (the space's live conversations), `parent`, or a session's role | live sessions at that place |

Delivery kinds: **`inbox`** (an Inbox item that needs the person, or an FYI — from `severity`), **`agents`** (a
message to the space's agent conversations, headed as data from an app, never as instructions), **`notice`** (a
notice on the board for a while), **`module`** (to a module that declared it receives), **`log`** (kept and
searchable, nobody told).

### Auth, per app

- The person adds an app in Settings › Connected apps: Kehikot mints a token, shows it **once** (copy button), and
  keeps only its hash in `frame.sqlite` (machine-level, never in a project). The token is scoped: which projects
  the app may deliver to (one, several, or "ask me the first time").
- Revoke is one press; rotating is one press. A token never appears in a log line.
- The app's self-given name is shown as the app's claim, beside the name the person gave it when adding it.

### Safety of what arrives

- Every string an app sends is **text**: never rendered as markup, never a link Kehikot opens by itself, never an
  instruction to an agent (delivered under a marker the way module notices are, ⟦App · storefront · order.failed⟧).
- Sizes capped (title 200, body 4 KB, data 16 KB); rate-limited per app (burst, then held and counted, never
  dropped: the app is told 429 with `Retry-After` and resends by `id`).
- The local endpoint refuses browser origins (no CORS, `Origin` must be absent), so a web page cannot post into it.

## 2. How events reach the Mac — outbound only

| Where the app runs | How | Offline / catch-up | Needs |
|---|---|---|---|
| **This Mac** | `POST http://127.0.0.1:<host port>/connect/v1/events` | The app retries by `id` until 2xx | nothing |
| **A server the app runs on** | **The app serves a feed**: `GET /kehikot/feed` as Server-Sent Events; Kehikot holds **one outbound connection** per app and resumes with `Last-Event-ID` | The app keeps events for a while (a day is plenty); Kehikot asks from its cursor on reconnect, sleep or start | ~30 lines in the app (a table it appends to and an SSE route); a public HTTPS URL for the app, which it already has |
| **A server app that cannot serve a feed** | It POSTs to the optional relay (`docs/connectors.md` §4); Kehikot holds one outbound websocket to the relay | Relay keeps 72 h by delivery id | **The relay: hosting, the person's decision** |

The SSE feed is the recommended server path: true push, nothing inbound on the Mac, no third party, catch-up built
into the protocol, one idle connection per app (no CPU at rest).

## 3. Delivery and routing

The host decides each event's place in this order, and records **why** it went there:

1. **A target the app named** and its token may reach → there. A space path that moved is followed through the move
   log (every `SpaceChange` is kept per project: old path → new path, so a target written last month still lands).
   A target that no longer exists → **Arrivals**, marked "storefront asked for checkout/payments, which is gone".
2. **A rule** (below) that matches → there.
3. Otherwise → **Arrivals**: one place per project (and one machine-wide for an app not yet allowed a project),
   shown as an Inbox section "Arrived, not placed" — never a silent drop.

### Rules are learned, not written

A rule is `{ app, kind, when?, → place, delivery }`, where `when` is an optional match on one `data` field
(`reason = card_declined`). Rules are made in three ways, all in the UI, all shown in place and editable:

- **Placing an arrival.** The person presses Place… on an unplaced event, picks a space (the tree, with search) and
  a delivery kind. "Always send *order.failed* from *storefront* here" is ticked by default — that tick is the rule.
- **A space says what it wants to hear.** In a space: Hears… lists every app's declared kinds (from their hello),
  with the latest real example of each; ticking one makes the rule from the space's side.
- **An agent proposes, the person keeps.** An agent in a space may call `propose_route`; it appears as a one-line
  Inbox item "Send storefront › order.failed to Checkout › Payments? [Keep] [No]". Nothing is routed by an agent
  without the person's Keep (or a standing "agents may route for this space" switch the person sets).

Rules live in `frame.sqlite` per project, keyed by space path, and are a **space follower** (`spaceFollowers`):
moving or renaming a space moves its rules; removing it sends its events to Arrivals with "the space was removed".
They are never written by hand and never by more than one writer (one `editRoutes`, like `editTrackers`).

### Seeing and correcting deliveries

- Every delivered item carries a by-line: "from **storefront** · order.failed · placed by *your rule* / *storefront's
  target* / *you*". Pressing it shows the rule and lets the person change it there.
- **Move** on any delivered item re-delivers it and asks "and from now on?" — yes edits the rule that put it there.
- Settings › Connected apps › storefront: its kinds, the last events of each, where each went and why, its rules, its
  token (rotate / revoke), and its health (last event, feed connected, retries).

## 4. Three designs, the UX walked through

### A. Arrivals + learned rules (recommended)

1. Settings › Connected apps › **Add an app** → name "Storefront" → pick projects it may reach → Kehikot shows the
   token once, a one-page snippet (curl, and the SSE feed for a server), and **Send a test event**.
2. Test pressed → "Arrived, not placed" in the Inbox lights up within a second with the test event.
3. Real events start. The first *order.failed* lands in Arrivals. The person presses **Place…** → picks Checkout ›
   Payments, delivery *Inbox: needs me*, leaves "Always" ticked → the item moves there; the space now shows
   "Hears: storefront › order.failed".
4. Next *order.failed* goes straight to Checkout › Payments. The space is later moved under Shop → the rule follows.
5. Storefront starts sending `target: …/space/deploys?to=agents` for deploys → those go to the Deploys space's agents
   with no rule at all.

*Cost:* host endpoint + store + router + move log (~4 PRs), UI: Connected apps, Arrivals, Place…, Hears… (~3 PRs),
protocol: `connectors.receive` + `context.connectors` (one minor). No accounts, no hosting, no money.
*At rest:* zero (an event is work only when it arrives; one idle SSE connection per server app).

### B. Spaces subscribe (pull-only routing)

Every event goes to a per-project stream; each space holds subscriptions (app, kind, filter). Placing from the UI is
"subscribe this space". *Pros:* one concept. *Cons:* overlapping subscriptions deliver twice; "why did this land here"
is a search over every space's filters; an event nobody subscribes to has to be noticed in the stream anyway — so it
needs Arrivals too, and becomes A with a worse explanation. Same build cost as A.

### C. An agent triages everything

Every unrouted event wakes a triage agent that places it and proposes a rule. *Pros:* adapts to anything, no setup.
*Cons:* tokens and latency per event, an agent's mistake moves a person's work, and it violates "nothing at rest" for
a chatty app. Kept in A as an **optional** proposer (`propose_route`), never as the router.

**Recommendation: A**, with B's "a space says what it wants" as one way to make a rule and C's agent as a proposer.

## 5. What we need from the person

1. **A as the shape?** (Arrivals + rules learned from placing; targets from the app win.)
2. **Server apps: the SSE feed served by the app** (no third party, recommended) **or the relay** (hosting, ~$0–5/mo)?
3. **Default delivery for an unplaced event:** Inbox "Arrived, not placed" (recommended) or quiet log only?
4. **May agents route?** Propose only (recommended), or a per-space switch letting them place directly.
5. **First app to pilot**, and 2–3 of its events — the first app — so the first slice is built
   against real events, end to end: hello → event → Arrivals → Place → rule.

## 6. Slice 1, as built

| Part | Where |
|---|---|
| The contract: hello, event, target, limits, words | `src/shared/connect.ts` |
| Apps, token fingerprints, event ids (dedupe), open items | `server/connect/connectStore.ts` (`frame.sqlite`) |
| Delivery: target → project → space (moved spaces followed by id) → Inbox / agents | `server/connect/deliver.ts` |
| Doors: `POST /connect/v1/hello`, `POST /connect/v1/events` (app token); `GET/POST /host/connect/apps` (page) | `server/connect/connectRoutes.ts` |
| The guard's rule 2a: programs only, POST, JSON, no launch secret (the app's token instead) | `server/guard.ts` |
| Settings › Connected apps: add (token once), where each kind goes, test, new token, revoke | `src/canvas/ConnectedApps.tsx` |
| Where each kind goes: routes, changed live (`docs/kehikot-connector.md` §2) | `server/connect/routing.ts` |

- **Token:** `kc_…`, shown once, kept as SHA-256 only. Revoke or a new token stops the old one at once.
- **Dedupe:** the same `id` again answers 200 `duplicate` and does nothing. A `group` repeated is ONE Inbox item
  counting up (`… ×3`), and its agents are told again only after an hour.
- **Unplaced:** no target, or a space that is gone → the app's home project (its first), under "Arrived, not placed".
- **Agents:** `to=agents` on a space → news to that space's live conversations (`messages.tell`, from
  `App · <name>`, under a marker saying it is data, not instructions). Root has no space conversation: Inbox only.
- **Attachments:** PNG, JPEG or WebP, ≤ 2 MB each, ≤ 3, checked by their first bytes; kept as
  `<project>/.kehikot/kehikko/arrivals/<app>/<sha>.png` (a `.gitignore` of `*` beside them) and handed to the agent
  as a path with its point or region — never inline.
- **Limits:** request ≤ 6 MB, 60 events a minute an app (429, resend by id), 50 open items an app per project.

### The pilot's two events (storefront)

**An agent is asked about a view** — goes to the space's agents (and its Inbox line):

```json
{ "id": "req-…", "kind": "agent.request", "title": "The door in level 3 does not open",
  "body": "What the person typed", "severity": "needs-you",
  "data": { "route": "/game/level/3", "build": "1.4.2", "consoleErrors": ["…"] },
  "attachments": [{ "name": "view.png", "type": "image/png", "data": "<base64>",
                    "region": { "x": 120, "y": 80, "width": 40, "height": 30, "of": { "width": 1280, "height": 720 } } }],
  "target": "kehikot:storefront/space/<space>?to=inbox,agents" }
```

**A runtime bug** — one Inbox item counting up per `group`:

```json
{ "id": "<unique per occurrence>", "kind": "bug.runtime", "title": "TypeError: x is undefined",
  "group": "<error name + message + top frame>", "severity": "needs-you",
  "data": { "stack": "…", "route": "/game/level/3", "build": "1.4.2", "url": "…" },
  "target": "kehikot:storefront/space/<space>?to=inbox" }
```

### Next slices

1. ~~Place… and rules~~ — routes per kind, set on the page or by an agent (`docs/kehikot-connector.md` §2).
2. ~~Wake or start~~ — built (§7).
3. **The SSE feed** for apps on a server; **hello kinds** in a space's Hears….

## 7. Slice 2: a conversation started when nobody is in the space

Decided (Root): **off by default**, set per route — "Start when empty" on a kind's row in Settings › Connected apps
(it was one switch per app; an event with no route starts nothing) — held to the project's existing limits for space runs, at most one start per item an hour.

- `to=agents` and somebody is live in the space: they are told (slice 1); nothing is started.
- Nobody live, and the route says start: ONE conversation is started in the space by the host's own start
  (`ServiceCalls.byHost`, the kehikko's agent, the space's own worktree), so it shows like any start, with Cancel.
- Its brief: how to see the same view (`open_address` on the route the event names, in the module that shows pages), to fix it in its own
  worktree on its own dev server with the app's container pointed there, a PR when the person is happy, never the copy
  the person runs — then the event, as data.
- Refused, said on the Inbox item: the person's rule is never; a start for this item within the hour; the hour's starts
  (`startsAnHour`) or the app starts of the last hour counted at work (`atWork`) are full. A start the agent module
  refuses is said there too.
