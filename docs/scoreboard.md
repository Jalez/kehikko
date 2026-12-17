# The scoreboard

"A 1000x better app, with all pros and no cons", as numbers that can be held. Every quality a person feels has a
measure, today's number, a target and a space that owns it. **No cons** means no measured number ever gets worse to
buy another: every number CI can measure is gated on every pull request, with its noise stated.

The machine-readable copy is [`scoreboard.json`](../scoreboard.json); this page says the same in words. Targets,
owners and noise change there, by a pull request; today's numbers are measured daily (below).

## Today and the target

Measured 2026-12-14. "Live" is the running app, read only (Monitor, `record_performance`, the app's logs); "CI" is
`dev/perf/bench.mjs` on a scratch host on GitHub's ubuntu runner; "bee" is the browser benchmark.

| quality | today | target | × | owner |
|---|---|---|---|---|
| Idle requests a minute | 150 live idle (the person's reading); 293 live with 12 agents at work | **0.15** | 1000 | POLLING TO PUSH |
| Idle CPU, every Kehikot process | 0.2 % CI host + 8 modules, at rest; 0.3 % CI host alone; 5.8 % live host with agents at work | **0.02 %** | 15 | POLLING TO PUSH |
| Idle wakes a minute | 1,402 CI with a page open (host ~1,100, references 182, queue ~55, six modules 4–16); 1,494 host alone with nothing open | **100** with a page open, **0–6** with nothing open | 14 / 250 | POLLING TO PUSH |
| Memory, every module together | 3.4 GB live (25 modules, with agents' processes); 347 MB live host; 537 MB CI host + 8 modules; 79 MB CI host alone; 610 MB with 16 modules shared, against 660 MB as processes (scratch host, 27 modules); 240 MB live for the module host with 14 modules as Workers | **150 MB** (Kehikot's own) | ≈6 | ONE PROCESS |
| Cold start (host → open kehikko up) | 3.0 s live median, 17.8 s p95 (31 starts); 748 ms CI | **300 ms**, p95 600 ms | 10 / 30 | PERFORMANCE › Startup and memory |
| Module start (started → answering) | 370 ms CI | **30 ms** | 12 | ONE PROCESS |
| p95 click, input → paint | 24 ms bee (Inbox popover; 78 ms to drawn) | **16 ms** | 1.5 | PERFORMANCE › Canvas rendering |
| p95 space switch | 599 ms bee to drawn and greeted (120 ms to paint) | **100 ms** | 6 | PERFORMANCE › Canvas rendering |
| p95 door call | 76 ms live (72 calls, max 119); host's share 3.95 ms CI | **2 ms** | 38 | PERFORMANCE › Door calls |
| Context tokens per merged change | 17.4 M (12.7 B tokens / 728 PRs, 7 days, 41 repos) | **17.4 k** | 1000 | 1000x CONTEXT DIET |
| Problems the person noticed before a machine did | 81 a week (83 defects, 2 found by a check) | **0** | → 0 | CATCH IT FIRST |
| Dead ends | 2,048 findings in 55 classes over 2,080 states on main; 0 in 1,440 with #856 | **0** | → 0 | DEVELOPING › No dead ends |
| UI rule violations (#841) | ≥ 26 (first run, visual jobs only) | **0** | → 0 | UI IMPROVEMENTS › UI invariants |
| Releases that failed after merge | 4 desktop auto-releases of 196 (30 d); main red after merge 3 times (3 d) | **0** | → 0 | GREEN MAIN |
| Flaky tests | 10 runs needed a re-run (3 d: browser 5, visual 4, test 1) | **0** | → 0 | GREEN MAIN |
| Time from issue to merged fix | 4.9 h median, 12.8 h p90 (66 pairs, 30 d) | **30 min**, p90 2 h | 10 | DEVELOPING › Issue intake |
| The page's first load | 552 KB gzip | **150 KB** | 3.7 | PERFORMANCE › Canvas rendering |

## Where 1000x is not physics

- **Idle requests** can reach 1000x: an app whose every read is pushed asks nothing at rest. Today's live calls are
  modules reading on a timer (Monitor's repeats: a module's place ×495 in 5 min, ref watches on their minute,
  `steps.status`, `spaces.*`).
- **Idle CPU**: 1000x of 0.3 % is 0.0003 %, under what a process table can show (10 ms ticks over a minute ≈ 0.02 %).
- **Memory**: every Bun process starts at ~15–20 MB and agents' own CLIs are not Kehikot's; one runtime for the host
  and every non-agent module (ONE PROCESS) is the lever, ≈150 MB.
- **Start, clicks, switches**: one frame (16 ms) is what a person can see; a new process costs ~40 ms before any code.
- **Issue to fix**: CI takes ~13 min and a person may have to decide; 30 min is an agent on it at once.
- **Context tokens**: 97 % are cache reads — long sessions re-reading their context every turn. 1000x (17.4 k) is a
  change that reads only the lines it touches and the rules it must keep, in a fresh short session: at the edge of
  what a change can be made with.
- **Problems, dead ends, violations, failed releases, flakes**: 0 is the target, not a ceiling.

## How each is measured

Each quality's `measure` in `scoreboard.json` says it in full. In short:

- Idle, memory, cold and module start: `dev/perf/bench.mjs` with `ENGINES=http`: a scratch host with 8 official
  modules installed by the host's own install, cold starts each followed, from 60 s after the host started
  (`IDLE_AFTER_MS`, past the start's GC tail), by `IDLE_HTTP_MS` (30 s on CI) left alone with a page's `/host/watch`
  stream open. It counts every call in the host's record of traffic, the CPU and memory of the host and every module,
  and on Linux their wakes: the voluntary context switches of every thread (`/proc/<pid>/task/*/status`, so Bun's
  scavenger and GC helper threads count too; `dev/perf/procs.mjs`). `results.json` has them by thread
  (`idleHostThreads`, each module's `wakesByThread`), and `WAKE_TRACE=60` (Linux, `sudo strace`) adds what each thread
  woke from, traced after the window (`dev/perf/wakeTrace.mjs`).
- Door call: `dev/perf/door-bench.mjs`, the host's share = the door's p95 − the module's own p95 called straight, in the fastest of eight rounds.
- Click and switch: the browser benchmark on bee (`dev/perf/bee-perf.sh`) and WKWebView on CI (`perf.yml`).
- Context tokens, problems noticed, failed releases, flakes, issue to fix: `dev/scoreboard/measure.ts` from the
  transcripts and GitHub. "Found by a check" is read from the issue's words today; from now on an issue carries the
  label `found-by:check` or `found-by:use`.

## The gate

`.github/workflows/scoreboard-gate.yml`, on every pull request: the base (the merge base, measured with the PR's own
`dev/perf/`) and the head are measured on the same runner in the same job, and `dev/scoreboard/gate.mjs` fails the PR
when any number is worse than the base by more than its noise — over both the absolute and the relative allowance:

| number | noise allowed |
|---|---|
| idle requests a minute | 1 /min or 10 % |
| idle CPU, host + modules | 0.5 % of a core or 30 % |
| idle wakes a minute (Linux) | 60 /min or 15 % |
| memory, host + 8 modules | 20 MB or 5 % |
| cold start to the open kehikko up | 80 ms or 15 % |
| host start to healthy | 30 ms or 15 % |
| module start, median | 50 ms or 15 % |
| the page's first load, gzip | 1 KB or 0.2 % |
| the host's share of a door call's p95 | 0.15 ms or 25 % |

Each side is read three times. A start, idle wakes and the door call are judged by the side's best reading, since
noise on a shared runner only adds; the rest by the median. Every number here has a budget too (below): the gate alone
passes a drift, as it did a door call that went from 1 ms to 16 and stayed there (#881, #1033).

**A red that noise may have made is measured again before it counts.** When all that is worse is judged by the best
reading, the job measures both sides three more times, the head first, and judges each side's best of six. The first
time all of the base is measured and then all of the head, so a runner that slows down in between makes a change look
slow: over 163 gates of 16–17 December, module start went red that way on a change whose other runs showed nothing, and
all three of its readings were slower, so no pick of them could tell. The fastest stays the reading: replayed over the
same gates, the middle run raised 4 false alarms on cold start where the fastest raised none. A green gate costs nothing
more, a red one about 18 minutes; with memory or the page's size worse too, it is red at once.

On a scratch host with 8 official modules and no agent at work, idle requests already read 0 (first run, 2026-12-14):
the gate holds that floor, and the live app's 150/min is what real agent modules and pages add on top, which the daily
measurement reads.

Click and space-switch latency, dead ends and UI violations are held by their own suites (the browser benchmark on
bee, `test/lifecycle-model.test.ts` for dead ends (#856), the UI checker's allow list that only shrinks, #841). A number only one side measured is "not measured" in the
table and does not fail. The existing absolute budgets (`dev/perf/budgets.json`, `perf-budget.yml`) stay.

## Budgets: only down

The gate above says a pull request made nothing worse than its base. A budget says more: every number the other spaces
improve has a ceiling, CI holds it, and the ceiling only goes down. When PERFORMANCE, CODE HEALTH, GREEN MAIN or
1000x CONTEXT DIET make a number better, the same pull request lowers its budget, and nobody can lose that gain again.
The list is [`dev/scoreboard/budgets.json`](../dev/scoreboard/budgets.json); `dev/scoreboard/budgets.mjs` judges it.

- **Held on every pull request** (`test`, part of `ci / result`): files over 64 KB and each one's size, lines in a copy,
  UI invariant violations allowed, the tokens the host door gives every agent session and the tokens an hour its wakes
  cost a parent, and the text those wakes put into its conversation in a reference hour of sub-space events, the turns started only to tell a conversation what it already read, and the GitHub GraphQL points of an idle hour
  (`dev/scoreboard/static.ts`, `dev/scoreboard/wakeLoad.ts`, `dev/scoreboard/reportWakes.ts`, `dev/scoreboard/githubReplay.ts`, `test/scoreboard-budgets.test.ts`), and the list itself: a budget removed
  or raised fails the pull request (`budgets.mjs ratchet` against the base).
- **Held by the scoreboard gate's runner** (`scoreboard-gate.yml`, pull requests and main): memory of every process
  together, of the biggest process, and of the biggest Worker; idle wakes a minute; cold start to the first frame and
  to the open kehikko up; event-loop holds over 100 ms and the longest; the page's first load and, apart, its lazy
  chunks; the host's busiest answers to modules. Each budget is the number it was set from with its noise on top, so
  a slow runner does not fail a change and a real step up does.
  The first load (`pageGzipKb`) is what the page fetches to open: `index.html`, its entry chunk and every chunk that
  imports statically, with their CSS and assets, read from Vite's manifest (`dev/perf/firstLoad.mjs`). A chunk only an
  `import()` reaches, a settings page say, is fetched when first opened: it counts in `lazyGzipKb`, not the first load.
  The answers' times (`messageReadMs`, `messageUnreadMs`, `statusRepeatMs`) are in the runner's speed: each round is
  timed between two rounds of fixed work of the call's own shape that runs no host code, a wide SQLite read or an answer
  written as text, and the ratio is scaled to the reference runner (`dev/perf/door-answers-bench.ts`). Of its own shape,
  because GitHub's CPUs differ in kind: beside one SQLite read for all, 15 of 120 measurements of one commit were over
  a budget; beside these, none. The raw numbers are kept beside (`…RawMs`, `rowsYardMs`, `textYardMs`).
  A start's time is the fastest of the runs: noise on a shared runner only adds time, and now and then the host
  notices one module ~400 ms late, which flipped a median (#940). A change that slows every start still shows.
- **Held on main** (`scoreboard-gate.yml`, after each push and each night): CI's running time, read from GitHub: the
  time some job of `ci` ran, with the wait for a runner left out. That wait grows with how many pull requests run at
  once (0 when quiet, 38 minutes at worst on 2026-12-16), not with this code; it is said as `ciQueueMin` and not held.
  A pull request cannot slow runs that already ended, so it is not judged there.

The trend column is every budget a number has had, oldest first: the board's history.

A pull request's checks list a neutral **scoreboard summary** whose title says it in one line, without the log:
`over: pageGzipKb 555.91>555.67 (base same)` (over a budget, and whether its base was already), `worse:
openKehikkoUpMs 649→1042` (worse than its base), or that nothing is. A gate red only on a budget main is already over,
with the base the same, is merged (Root, 2026-12-16).

The page's two sizes are `exact` in `budgets.json`: one commit builds the same bytes every time, so there is no noise
for a change to hide in. Over such a budget, a change that adds 0.01 KB or more is never "base same": the line says
`over: pageGzipKb 555.38>555.25 (base 555.31, adds 0.07)`, and it is not merged until it adds nothing. That holds for
the change that first takes main over as well. (Three changes added 0.25 KB in one night, each "base same" within the
gate's 1 KB.)

<!-- budgets:start — written by `node dev/scoreboard/budgets.mjs board`; edit dev/scoreboard/budgets.json -->

| number | budget | trend (each budget it has had) | held by | lowered by |
|---|---:|---|---|---|
| Memory, every process at rest (host, module host, modules) | 312 MB | 312 | scoreboard gate (runner) | PERFORMANCE |
| Memory, the biggest process | 161 MB | 161 | scoreboard gate (runner) | PERFORMANCE |
| Memory, the biggest Worker’s heap | 4.7 MB | 4.7 | scoreboard gate (runner) | PERFORMANCE |
| Idle wakes a minute, every process (Linux) | 481 /min | 1452 → 513 → 481 | scoreboard gate (runner) | PERFORMANCE |
| Cold start to the first frame (first module page answered) | 613 ms | 613 | scoreboard gate (runner) | PERFORMANCE |
| Cold start to the open kehikko up | 1045 ms | 1045 | scoreboard gate (runner) | PERFORMANCE |
| Idle requests a minute | 1 /min | 1 | scoreboard gate (runner) | PERFORMANCE |
| Idle CPU, every process | 1 % of a core | 1 | scoreboard gate (runner) | PERFORMANCE |
| Host start to answering, the host alone | 321 ms | 321 | scoreboard gate (runner) | PERFORMANCE |
| Module start: started to answering | 658 ms | 658 | scoreboard gate (runner) | PERFORMANCE |
| Door call: the host's share of its p95 | 0.87 ms | 0.87 | scoreboard gate (runner) | PERFORMANCE › Door calls |
| Event-loop holds over 100 ms (cold start and idle) | 1 holds | 1 | scoreboard gate (runner) | PERFORMANCE |
| The longest event-loop hold | 150 ms | 150 | scoreboard gate (runner) | PERFORMANCE |
| The page’s first load, gzip (the entry and its static imports) | 551 KB | 556 → 555 → 551 | scoreboard gate (runner) | PERFORMANCE › Canvas rendering |
| The page’s lazy chunks, gzip (fetched when first opened) | 2.29 KB | 4 → 2.29 | scoreboard gate (runner) | PERFORMANCE › Canvas rendering |
| A project’s messages read by a module (120 of them) | 0.285 ms | 0.319 → 0.298 → 0.285 | scoreboard gate (runner) | PERFORMANCE › Door calls |
| A project’s unread messages, asked by a module (120 of them) | 0.154 ms | 0.171 → 0.154 | scoreboard gate (runner) | PERFORMANCE › Door calls |
| An answer asked again with nothing new (steps.status, 50 steps) | 0.012 ms | 0.021 → 0.018 → 0.012 | scoreboard gate (runner) | PERFORMANCE › Door calls |
| Files over 64 KB | 7 files | 7 | test (every PR) | CODE HEALTH |
| Lines in a copy (8-line runs, server/ src/ dev/) | 1521 lines | 1547 → 1521 | test (every PR) | CODE HEALTH |
| UI invariant violations allowed | 37 violations | 37 | test (every PR) | UI IMPROVEMENTS › UI invariants |
| Tokens every agent session is given by the host door | 39550 tokens | 39654 → 39611 → 39550 | test (every PR) | 1000x CONTEXT DIET |
| Tokens an hour the host’s wakes cost a parent (Root’s 2026-12-14 replayed) | 167117 tokens/h | 2214294 → 167117 | test (every PR) | 1000x CONTEXT DIET |
| Tokens an hour the host’s wakes put into a parent’s conversation (reference hour of sub-space events) | 256 tokens/h | 256 | test (every PR) | 1000x CONTEXT DIET |
| Turns started only to tell a conversation what it already read (the sequence of #1066 replayed) | 0 turns | 0 | test (every PR) | 1000x CONTEXT DIET |
| GitHub GraphQL points an idle hour costs the person (3 projects, replayed) | 24 points/h | 24 | test (every PR) | POLLING TO PUSH |
| CI running time (ci, push to main, median of 10; waiting for a runner left out) | 11.88 min | 17.05 → 11.88 | CI wall (main) | GREEN MAIN |

Files over 64 KB, each held at its size (no other file may pass 64 KB, and none is added):

| file | ceiling |
|---|---:|
| `CLAUDE.md` | 184 KB |
| `server/server.ts` | 168 KB |
| `test/service-calls.test.ts` | 80 KB |
| `server/trackers/reading.ts` | 80 KB |
| `src/App.tsx` | 72 KB |
| `docs/README.md` | 68 KB |
| `test/space-checkout.test.ts` | 68 KB |

<!-- budgets:end -->

### Budgets held in other repositories

A number measured by a bench that runs in a module or kit repository is held by that repository's own CI, in the same
format and with the same ratchet (a copy of `budgets.mjs`). The host's CI does not run those benches, so they are not in
`budgets.json`:

| repository | number | budget | lowered by |
|---|---|---:|---|
| [kehikko-agent-kit](https://github.com/Jalez/kehikko-agent-kit/blob/main/dev/scoreboard/budgets.json) (#42) | Page CPU, 7 live agent terminals (1 on screen, 6 kept hidden) | 27.4 % | PERFORMANCE › Canvas rendering |
| [kehikko-agent-kit](https://github.com/Jalez/kehikko-agent-kit/blob/main/dev/scoreboard/budgets.json) (#42) | Page memory at most, the same 7 terminals | 449 MB | PERFORMANCE › Canvas rendering |


## The daily measurement

`bun dev/scoreboard/measure.ts --project <the project>`, run daily through the Queue by the SCOREBOARD space's
conversation: it reads main's newest gate artifact (or `--bench <dir>`, a benchmark it ran on a scratch host), the
app's logs, GitHub and the transcripts — all read only — takes what only an agent's tools read (`--set
idle-requests=… --set memory=… --set door-call=…`, from Monitor and `record_performance`), writes
`<project>/.kehikot/scoreboard/latest.json` and `daily.jsonl`, and prints one line, which is posted to Root. It never
writes the machine directory or the running app's data.

## Spaces made for the scoreboard

No space owned these; Root made them on 2026-12-14:

- **CATCH IT FIRST** — machines find every problem before the person does. Owns *problems the person noticed*: 81 of 83
  defects last week were found in use. Each fix carries the check that would have caught it; Monitor's repeats and
  crash lines file issues by themselves.
- **GREEN MAIN** — main and releases never break; no test flakes. Owns *failed releases* and *flaky tests*: a merge
  queue, a release that rolls itself back, a flake fixed or quarantined the day it shows.
