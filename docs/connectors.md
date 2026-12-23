# Connectors — design (draft for Root and the person)

A **connector** keeps one live link to one outside service (GitHub, GitLab, a
mailbox, Slack, Teams, …) and tells Kehikot *that* something changed there. The
tracker reading is one consumer of that news; the Inbox, agents and modules are
others. Nothing in Kehikot asks a service for news on a clock when a connector
can be told instead.

The bar, from the person: 1000x gains, zero losses — no added CPU, memory or
battery at rest; nothing inbound exposed on the Mac; nothing lost while offline;
no secret outside the machine's keychain; the host names no vendor.

## 1. Baseline: what the tracker costs today

Measured 2026-12-16 on `Jalez/kehikko` (35 issues, 302 pull requests).

| | Before #318 (still in old installs) | `main` today |
|---|---|---|
| What runs | whole listing, every `every` min (default 15) while a page looked at the project in the last 30 min | one conditional probe per source per `every`; a since-read only when the probe says something moved; a whole listing once a day |
| Per run | `gh issue list` + `gh pr list`, 400 each: **1.43 MB, 27.6 s wall, 11 GraphQL points** (`statusCheckRollup` is 1.36 MB of it) | `gh api …/issues?per_page=1` with `If-None-Match`: **304, ~1.2 KB, 0.6 s wall, ~30 ms CPU, 46 MB peak RSS of one `gh` process, 0 rate limit** |
| Per hour, one project, one source, `every` = 15 | 5.7 MB, 44 points | 4 probes: ~5 KB, 0 points, ~120 ms CPU |
| Nobody looking | nothing | nothing |
| Latency to news | up to 15 min (this project: `every: 60` → up to 60 min) | the same: up to `every` minutes |

So bytes and rate limit are already won (#318: ~1000x on bytes). **What is left
is latency** (minutes to an hour) and **the process per probe** (a 46 MB `gh`
spawn each time). A connector's gain is measured on those two: news in about a
second instead of up to `every` minutes, with no process spawned at rest.

### Measured after: local triggers and the peek

One probe, measured on this Mac against `Jalez/kehikko` (304 each time; 20 in a row in one Bun process):

| | `gh api` probe (schedule) | in-process peek (`peek.ts`) |
|---|---|---|
| CPU per probe | ~30 ms | **0.54 ms** |
| Memory | a 46 MB process, spawned and gone | **+0.2 MB** in the host, no process |
| Wall time | 0.6 s | 0.46 s |
| Rate limit | 0 (304) | 0 (304) |

Per hour, one project, one GitHub source:

| | `main` before | with #947, #951, #953 | and the schedule's probe in-process |
|---|---|---|---|
| Somebody actually looking (a page streaming) | 4 `gh` spawns, ~120 ms CPU, news ≤ 15 min | 60 peeks (~32 ms) + 4 spawns (~120 ms), news ≤ 60 s | **64 requests, ~35 ms CPU, 0 spawns**, news ≤ 60 s |
| Looked at, then left (window hidden) | 4 spawns/h **for as long as the host runs** (`lookedAt` leak) | 0 after half an hour | 0 after half an hour |
| Nobody ever looked | 0 | 0 | 0 |
| This Mac's own push or fetch | waits for the schedule | read in ~2 s | read in ~2 s |

A process is spawned only when something did change (the since-read, through
`gh`/`glab`), when there is no token, or when the network fails, and then the CLI
asks as before. So latency goes from ≤ 15 min to ≤ 60 s while looking (~15x), to
~2 s for this Mac's own push or fetch (~450x on the default `every`, ~1800x on this
project's `every: 60`). Probe CPU at rest goes from ~120 ms/h to ~35 ms/h, and
spawns at rest from 4/h (forever, with the leak) to **0**.

One cost of the switch: an ETag kept from a `gh` answer may not match one made
in-process (GitHub's weak ETags follow the encoding), so the first in-process
probe of each address can answer 200 once. That is one since-read, after which
the in-process ETag is kept.

### GitHub's GraphQL points: an hour of them, and the rules since

GitHub prices a query by what it could return, not by what it does: a page of ten issues and ten pull requests with
their people and threads is 15 points, fifty refs named in one query 65, one ref 1, `gh pr view` and one poll of
`gh pr checks` about 1 each. The limit is 5,000 an hour for everything the person and their agents do. In the hour
measured (2026-12-17) Kehikot's share of 2,500 was used in 18 minutes: refs agents had named that the repository does
not have were asked again on every read, a listing found the one or two items that changed, two projects on one
repository each read them, a watch for CI read its change every minute, and `gh pr view` was asked of every left-over
worktree after every read. Since then:

- **What changed is named by REST, then read by number** (`githubSince.ts`): another limit, and a 304 is free. An item
  another project read at the same version is not read again.
- **A ref GitHub said does not exist is remembered** (`goneAgain`): asked again when somebody names it alone, on
  Refresh all, and with the day's whole listing.
- **A watch for CI asks with conditional REST requests** (`ciMoved.ts`) and spends a point only when the pull request,
  its check suites or its statuses moved; a change with no CI after half an hour ends its watch. When its report is
  about to be said, and only then, one REST request names the workflow runs on that commit: the rollup has no run's id.
- **A merged branch's pull request is asked once per version of it** (`pullOnce.ts`), within the share.
- **The share lasts the hour** (`githubPace.ts`): a quarter may go at once, the rest comes free evenly until the reset.
  A background read over that waits, is made when there is room, and is no error. The menu says it once, quietly, when
  the share itself is used. The person's press is not held by the pace or the share, only by the floor.
- **ETags outlive a restart** (`keptProbes.ts`, `frame.sqlite`), believed only when the reading on disk is as new.
- **The lower of GitHub's counters counts.** It answers one login's calls from more than one, each with its own reset.

`githubPointsPerHour` on the scoreboard replays such an hour with three projects (`dev/scoreboard/githubReplay.ts`):
3,580 points before, 24 after. It leaves out the once-a-day whole listing and what agents' own `gh` spends.

## 2. The boundary

### What a connector is

A **module** that declares `declares.connects` in its manifest (protocol,
additive minor): the kinds of source it can link, each a module-chosen word
(`"forge"`, `"mail"`, `"chat"`), never a vendor name the host knows. The host
names no vendor: it learns from the manifest what the module calls itself and
what it can subscribe to.

```ts
declares: {
  connects: [{ kind: 'forge', summary: 'Issues, changes and pushes of a repository' }],
}
```

### Subscriptions — "what we want to stay up to date on"

A subscription is `{ connector, source, cursor }`:

- `source` — an opaque, connector-defined string the person can read
  (`github.com/Jalez/kehikko`, `imap://me@host/INBOX`, `slack:T123/C456`).
- `cursor` — the connector's own resume point (ETag, `since`, IMAP
  `UIDVALIDITY:UIDNEXT:HIGHESTMODSEQ`, Gmail `historyId`, Slack `ts`, Graph
  `deltaLink`). Opaque to the host; the host only keeps it.

The host keeps subscriptions in `frame.sqlite` (machine-level, per project id —
the same as the Inbox), never in the project. Who subscribes:

- the **tracker** subscribes each of its sources (from `trackers.json` and the
  remotes, unchanged; `editTrackers` stays the one writer of that file);
- a **module** that `uses` the new method `connectors.subscribe`;
- **the person**, from the connector's own page.

### How news reaches consumers

The connector calls `connectors.news { source, cursor, hint? }` on the host.
News says *that there is news* and the new cursor — never the content (the
`wake.ts` rule: the stream is not a second way to read). The host then:

1. stores the cursor (so a restart resumes from it);
2. tells the consumers subscribed to that source: the tracker reading starts a
   since-read of that source through its one gate (`refusal`, a new `ReadBy`
   `'news'`, allowed in `schedule` mode only — `manual` and `off` still mean
   what they say); a module gets it in `context.connectors` / the `/host/watch`
   "there is news" line it already re-reads on; an agent sees it in its Inbox
   item or `read_inbox`;
3. the module itself reads the content through its own door when it needs it.

### Credentials and consent

- A connector never hands a secret to the host or to another module.
- Where the service already has a keychain-backed login on the Mac (`gh`,
  `glab`), the connector uses it — nothing new is stored.
- Otherwise the connector stores its token in the macOS Keychain under its own
  service name (Security framework / `security` CLI), and the protocol gets
  nothing new. No token in `.kehikot/`, in `frame.sqlite`, or in a log.
- Linking an account, and any subscription a module (not the person) asks for,
  is an Inbox item the person accepts. Removing the connector removes its
  subscriptions; its Keychain entry is listed for the person to delete.

### Offline: nothing lost

Every subscription has a cursor. On (re)connect, wake from sleep, or start, the
connector reads **since its cursor** first and only then holds the live link.
News missed while offline is therefore one since-read, never a gap. The
tracker's existing safety nets stay: the daily whole listing, the person's
Refresh all, and the schedule — which, while a connector is live for a source,
can stretch from `every` to a long floor (e.g. 6 h) since it is only a guard.

### Zero losses for the tracker

Nothing is taken away: modes, `every`, Refresh, `#look`, since-reads, the daily
whole read all stay. A connector only *adds* reads earlier than the schedule
would have made them, through the same gate and the same since-read. If the
connector is gone or stuck, the schedule is what it is today.

## 3. Per source

| Source | Push with no inbound port | Latency | Cost at rest | Setup (person) | Offline catch-up | Needs a decision? |
|---|---|---|---|---|---|---|
| **Own actions, any forge** | Watch the repository's `.git` (`refs/remotes/**`, `packed-refs`, `FETCH_HEAD`) with FSEvents; a move → probe that source now, then again at +20 s, +1 min, +3 min (the PR, CI) and stop | ~1 s for our own push / fetch | none (kernel FSEvents) | none | n/a (local) | **No — buildable now** |
| **GitHub, conditional** | `GET /repos/{r}/events` or `/notifications` with ETag; 304 free; honour `X-Poll-Interval` (60 s) as a floor | ≤ 60 s while someone looks | one HTTPS request a minute, in-process `fetch` with the `gh auth token` held in memory (no 46 MB spawn) | none; `repo` scope already covers `/notifications` | `since=` | No (it is still a probe: Root/person may prefer 60 s probes or the current `every`) |
| **GitHub, `gh webhook forward`** | GitHub's own websocket forwarder (gh extension): makes a repo hook, streams to localhost | ~1 s | one idle websocket | install extension; token needs **`admin:repo_hook`** | deliveries missed while offline are lost to the forwarder → since-read on reconnect | **Yes: new token scope.** Also: GitHub documents it for development; one forwarder per hook |
| **GitHub App + relay** | App webhooks to the relay (§4), app holds an outbound websocket | ~1 s | one idle websocket | **register a GitHub App; host a relay** | relay keeps a short queue + since-read | **Yes: account + hosting** |
| **GitLab** | No hosted forwarder. ETag probes (the adapter already does them) + local triggers; true push only via relay (project webhook → relay) | probe / ~1 s via relay | as GitHub | webhook needs project Maintainer + relay | `updated_after` | Relay: yes |
| **IMAP IDLE (any mail, Gmail too)** | Held TLS connection; server pushes `EXISTS`/`EXPUNGE`; re-`IDLE` every ≤ 9 min (Gmail drops at ~10) | ~1 s | one idle socket, one tiny keepalive per ~9 min | **app password or OAuth for the mailbox, in Keychain** | `UIDVALIDITY`/`UIDNEXT` (+ `CONDSTORE` `HIGHESTMODSEQ`) | **Yes: a mail credential** |
| **Gmail API** | `users.watch` → Cloud Pub/Sub topic → streaming pull (outbound gRPC) | ~1–5 s | one idle stream; watch renewed every 7 days | **Google Cloud project, OAuth client, Pub/Sub topic** (Pub/Sub may need billing enabled) | `historyId` → `history.list` (about a week) | **Yes: account (+ maybe billing)**. IMAP IDLE does the same job with less setup |
| **Slack** | Socket Mode websocket | ~1 s | one idle websocket | **create a Slack app, app-level token (`connections:write`), install to the workspace** (may need an admin) | `conversations.history` from the last `ts` — note: non-Marketplace apps made since 2025 are throttled to 1 call/min, 15 messages | **Yes: app registration** |
| **Teams / Microsoft Graph** | Change notifications need a public HTTPS `notificationUrl` (or Azure Event Hubs) → **relay**; else delta queries (`…/messages/delta`) — a probe | relay ~1–3 s; delta = probe cadence | websocket to relay, or one delta call per interval | **Entra app registration; tenant admin consent** for channel/chat scopes; subscriptions expire in ≤ 3 days (chats ~1 h) and must be renewed | `deltaLink` | **Yes: account, admin consent, relay** |

## 4. The one optional relay

Only GitHub App / GitLab webhooks / Graph notifications need it. If the person
wants it: **one tiny outbound-only relay** — e.g. a Cloudflare Worker with a
Durable Object on `*.workers.dev`:

- receives a webhook, **verifies its signature**, drops the payload, keeps
  `{ source, deliveryId, at }` for 72 h;
- the app holds **one outbound websocket** to it (nothing inbound on the Mac),
  and gets "news for `source`"; the connector then reads the content from the
  service itself, so the relay never holds anyone's data;
- on reconnect the app asks "since `deliveryId`", and does its own since-read
  anyway.

Cost: Workers free tier (100k requests/day) covers one person by orders of
magnitude, so **$0**, or **$5/month** on the paid plan for headroom. It needs a
Cloudflare account and a per-install secret. **The person decides whether to
have it at all.**

## 5. Order of work (proposed)

1. **Local triggers** (no account, no scope, no money): a project's own push or
   fetch refreshes its tracker sources at once. Host-side, vendor-neutral (git),
   through the tracker's gate as `ReadBy 'news'`. *Starting now.*
2. **Protocol shape**: `declares.connects`, `connectors.subscribe` /
   `connectors.news`, the cursor store in `frame.sqlite`, `context.connectors`.
3. **Forge connector module** (GitHub/GitLab) with in-process conditional
   probes at `X-Poll-Interval` while someone looks, and the tracker consuming
   its news; the tracker's own schedule stretches to a guard while it is live.
4. With the person's go only: `gh webhook forward` (scope), IMAP IDLE (a mail
   credential), Slack Socket Mode (a Slack app), the relay (hosting), Teams
   (Entra app + relay).
