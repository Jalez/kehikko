# Kehikko host — notes for agents

## The app names no module and no vendor

- The whole app is module agnostic and vendor agnostic, not only the Inbox:
  no text a person or an agent reads — MCP door instructions and tool
  descriptions, the skills the host ships, the intro and tour, settings,
  notices, errors — names a specific module (Journeys, Flows, Factory, Test
  runs…) or an agent vendor (Claude, Codex, OpenAI…). Modules come and go and
  agent modules will come from more vendors. Say "a module that shows steps",
  "every container that follows a walk", "an agent session", "your agent"; a
  module's name reaches the screen only from data (its registration,
  `modules.json`, its manifest). Comments that say which module does something
  say "a module" too, unless they document code that handles one by id.
- Nor does CODE decide by a module's id: what a module is to the host (opens
  files, holds live sessions, an event's sound, installs skills for its agent,
  shows steps) is a manifest declaration. `test/module-agnostic-ids.test.ts`
  fails on an official module id in any string in `server/` or `src/`; its
  allowlist holds only compatibility fallbacks (each commented with when it
  goes) and examples in MCP tool descriptions.
- `test/module-agnostic-text.test.ts` scans every string, template and JSX text
  in `server/`, `src/host/`, `src/shared/`, `src/canvas/`, `src/app/` and
  `src/App.tsx`, and
  `skills/*/SKILL.md`, for the names in `modules.json` and the vendors. A word
  that is genuinely data goes in its `ALLOWED` list with a reason; never a
  sentence.

## Every refusal has a way out

- A state the page shows as a problem (a red Updates row, a "needs you" sentence, a container
  notice) offers a press that gets out of it, or names the act only the person can take ("stop it
  there") and that act gets out. A button drawn in that state is one the server takes.
- The lifecycle model (`test/lifecycle/model.ts`) walks every state a module reaches and
  holds each to that; `test/lifecycle-model.test.ts` fails on a dead end. It presses the real code:
  `planHalt` (`haltPlan.ts`, the restart guard's order), the route desks, `proveListener`, and what the
  page draws from — `rowShows`/`rowPresses`, `noticeOf`, `runControl`, `restartable`. A new button
  is drawn from one of those, or added to `offered` in the model.
- A new refusal or error sentence in the restart, stop, update or identity guards goes in
  `REFUSALS` (`test/lifecycle/refusals.ts`) with its way out — a press, the person's act, `wait`, or `none` for one the
  page never reaches. The binding test reads those files and fails on a sentence with no entry.
- A refusal whose way out is somebody else's act (`STARTED_OUTSIDE`, a takeover refused) is sent
  with `external: true`, and the row offers no retry for it: pressing again changes nothing.
- An update never swaps a module's folder under a process it could not stop: the release is held
  (`ReleaseWaits.hold`) and goes in at the next restart, "Restart now" included.
- The real-process soak is `dev/keep-update.drive.mjs` (kept module, updated while running, host
  relaunched, each offered press pressed): a change to the update or restart path runs it.

## Versions follow semver

- Kehikot, its modules and the protocol follow Semantic Versioning, and CI
  enforces it. Nobody bumps the app's version by hand; you declare the kind.
- Every PR's `## Release note` starts with one line:
  `Kind: breaking` (something removed, or no longer working the same way),
  `Kind: feature` (something a person can now do or see that they could not
  before), `Kind: fix` (something that should already have worked now does),
  or `Kind: none` (nothing a person notices; no line after it). Then the one
  release-note line. The `release note` check fails a PR without a valid kind,
  and warns at a fix whose words say something new ("can now", "adds"): a
  feature filed as a fix gets a patch and is listed under "Fixed".
- The app's next version is the largest kind among the merged PRs: while 0.x,
  breaking or feature → next minor (0.7.100 → 0.8.0), fix → next patch; from
  1.0, breaking → major, feature → minor, fix → patch. Removing something a
  person or a module relies on — even moving it out to a module — is `breaking`.
- The rule is the protocol's `bumpFor` (its release-notes doc), which the
  desktop's planner and every module's version check use. Rules and the
  planner: Jalez/kehikko-desktop, CLAUDE.md "Versions follow semver".

## Merge requests

- One coherent change per branch and pull request, cut from the latest `main`
  and named `feat/...`, `fix/...`, `docs/...` and so on.
- The agent opens the PR itself once the change is committed, pushed and the
  checks pass (`bun run typecheck && bun test`, `bun run check:storage`). It never
  merges: that stays the person's.
- The description has a fixed shape: `## TL;DR` (2-4 sentences: what changes for
  the person or reviewer, and why), `## Test plan` (`- [ ]` items a human can run
  through), `<details><summary>Implementation details</summary> ... </details>`,
  then the `## Release note` with its `Kind:` that the `release note` check reads.
- A decision worth outliving the PR goes in a numbered ADR file under docs/adr. An
  accepted ADR is not re-argued: a new one supersedes it.

## Where code goes

- `test/import-boundaries.test.ts` holds which folder may import which, for the
  page and the server; read it before adding an import across folders. A new
  server folder goes in its `SERVER`, and a folder it does not name fails.
- The page and the server meet only in `src/shared/`, which reads nothing of
  either: no React, no `document`, no request. The page's half of a subject is
  its own file in `src/host/`.
- A new server file goes into a folder of `server/`; the files directly under it
  only put the server together (`COMPOSITION`).
- A route is declared in its desk's table, registered in `server/routeTables.ts`.
  A write only the page may make says `pageOnly: true` there; `PAGE_ONLY` in
  `server/guard.ts` is built from those (and the adopt desk's `ADOPT_ROUTES`), so
  add nothing to it by hand.
- `test/complexity.test.ts` holds every function of `src/` and `server/` to a
  cognitive complexity of 60. Those over it when the guard came are in
  `test/complexity-baseline.json` with the score each may not exceed. A failure is
  answered by splitting the function, never by changing the limit; delete an entry
  when its function comes under the limit or is gone, and rename it with its
  function. Raising or adding an entry is a deliberate edit, its reason in the PR.
- `test/doc-paths.test.ts` fails on a path this file, `FOR_AGENTS.md`,
  `for-agents/` or `docs/README.md` names that is not here: a file that moves takes its mentions along.

## Where data lives

- `.kehikot/` mirrors the tree of spaces (protocol 2.136.0). Root is the project
  itself and is a space like any other — no rule, path or reader may treat it,
  the top level or any depth specially:
  ```
  .kehikot/project.json
  .kehikot/modules/<m>/                        Root's (the whole project's) files
  .kehikot/modules/host/space.json             Root's record — THE SWITCH
  .kehikot/spaces/<id>/modules/<m>/            that space's files
  .kehikot/spaces/<id>/modules/host/{space.json, epic.json, state.json}
  .kehikot/spaces/<id>/spaces/<id>/…
  ```
  A module keeps a space's data in `moduleDir(p, id, space)` /
  `moduleFile(p, id, name, space)` (`[]` or `null` is Root), made with
  `ensureModuleDir` from `/serve`; never a file named for an epic, part or
  space, never a path into the tree built by hand. Every disk walk of the tree
  is the protocol's `spaceFoldersUnder` (a subtree is just a folder walk; Root's
  subtree is the whole project); an in-memory walk is `eachSpace`/`mapSpaces`.
  Never `join(ROOT|HERE|import.meta.dir|process.cwd()|__dirname, 'data', …)`,
  never `homedir()` for storage.
- The host writes the tree's folders, and only the host: `server/base/hostTree.ts`
  (`writeTree`: a move is ONE folder rename logged in `modules/host/moves.json`,
  a new folder is made beside and renamed in, the path budget is
  `LIMITS.SPACE_PATH`; a permanent delete removes the space's folder with what
  every module filed for it, after the preview names it). Epics stay whole as
  `epic.json` in the folder of the space that holds the epic (the epic writers
  edit text in place). Reach the host's files only through `hostRoot`/`hostPath`/
  `epicFile`/`newEpicFile`/`stateFile`/`keepsEpics` in `server/base/hostData.ts`,
  which answer the tree once Root's `space.json` is there and the flat layout
  before; never `moduleFile(…, HOST_ID, …)`. `HOST_ID` stays `kehikko` on the wire.
- The move (`server/projects/treeMigration.ts`, at start and when a project is
  added): staged in `.kehikot/.tree-staging-<stamp>`, read back (tree shape and
  every file's bytes), renamed in, `migrated.json`, Root's `space.json` LAST. A
  crashed run's leftovers are put aside as `.tree-abandoned-<stamp>`, never
  removed. `.kehikot/host/` is kept as it was and NEVER written again; an older
  Kehikot that changes it afterwards is said once in the Inbox, nothing merged.
  A `.kehikot` git tracks is not moved by itself (opening a project never
  changes what git tracks): it is read flat and the Inbox offers "Move this
  project's data into the tree of spaces" (`server/inbox/treeOffer.ts`,
  host list `kehikko.tree`); the person's press does the same move and leaves
  it as uncommitted changes. No tool presses it. `move_to_tree` (door) is
  how an agent that meets a project not moved gets it moved now (`ask`: the
  same `migrateTree` as at start, saying why when it refuses) or, for a
  `.kehikot` git tracks, has the line shown to the person again; it never
  moves a tracked `.kehikot` itself.
  The Storage view lists what is left from before and only the person removes
  it (`POST /host/storage/before`, `PAGE_ONLY`, no tool). Each module moves its
  own flat `.kehikot/<m>/` (`adoptRootFolder`/`copyIntoTree`, `moved.json`);
  until then the host reads both layouts (`server/projects/treeReaders.ts`), and
  an unofficial module's flat folder stays readable.
- Before the tree (and in a project not moved yet) the host's folder was
  `.kehikot/host/` (`.kehikot/kehikko/` before protocol 2.2.0, renamed once by
  `server/base/hostFolderMove.ts`). Its files: epics/state, `kehikot.json`,
  `trackers.json`, the tracker reading, dispositions, `data-versions.json`,
  `settings.json` (the project's base branch; `server/git/baseBranch.ts` is its
  one writer, `POST /host/base-branch` in `PAGE_ONLY`) — on the tree they are in
  Root's `modules/host/`.
- The ONE exception: `<project>/.kehikot/project.json` (protocol 2.1.0,
  `projectFile`), the project's permanent id, written only by the host
  (`server/base/projectIdentity.ts`; `identify` in `server/projects/projects.ts`) and kept
  out of git with `withProjectFileIgnored`. Never in the home folder; a
  read-only folder keeps its id in `projects.uid` only. Nor is it ever written
  where git tracks it (a committed `.kehikot/`: every worktree and clone carries
  one id): the folder met second keeps its id in `projects.uid`, with what the
  file says in `projects.carries` (`keepId`, `idFileIsOurs`). Opening a project
  must never change what git tracks; whether a folder is a project is
  `isFolderOf`, never a comparison of ids of your own. Nothing else goes at
  the top of `.kehikot/` but `modules/` and `spaces/` (and, after the move,
  what is kept from before). A project is its id: `projects.uid` beside the path,
  a moved folder is relinked (`relinkProject`, "Locate…"), and the paths it had
  are in `project_paths`. `/host/is-project` (`isProjectAnswer`) answers a
  project with its `id`, and a path in `project_paths` of a project still here
  with `movedTo` and `id` (protocol 2.3.0) — only when the folder at it is not
  itself a project; never the list. A pinned container is the same project by
  `projectId` (`whileFrozen`) and is told the new path.
- A folder renamed or moved on the same volume is followed by itself:
  `projects.bookmark` (frame.sqlite, a machine-level cache) holds macOS
  bookmark data minted through `bun:ffi` in `server/base/bookmarks.ts`;
  `followProjects` resolves it at start, every few seconds for a missing
  project and on `GET /host/projects`, and relinks only to a folder carrying
  the project's own id (never one in the Trash, never home, never another
  project's). The page says it once (`followed`, `src/canvas/Followed.tsx`).
  Off macOS it is a no-op and "Locate…" is the way back.
- This host never creates a project's folder: every write under a project
  makes its folders through `makeUnderRoot` (`server/base/projectRoot.ts`), and
  `test/project-writes.test.ts` fails on any other folder-making call in
  `server/`. A folder at a project's path holding nothing but `.kehikot/` that
  the host cannot vouch for (`projects.folder`, the folder's device and inode;
  or, for an older row, born with its `.kehikot/`) is a GHOST an older host
  made: `projectRootExists` says missing, nothing is written into it, a
  bookmark is not followed into one, and "Locate…"/Add relink past it.
- Machine-level state only where the allowlist in `dev/storage-boundary.ts`
  says so (`~/Library/Application Support/Kehikot/` — `modules/` registry,
  `frame.sqlite`, `versions/`, `installed/`, `official-modules.json`, `update-feed.json`, `app-protocols.json`, `my-modules.json`, the Browser module's `browser-profile/`, `keys/` (Review's Factory key), `factory/` (Factory's per-author re-review rules) `layouts/` (the person's own suggested layouts), `run/` (the module host's control socket, 0700), `ci-shots/` (the archives of CI pictures the person opened, at most 200 MB) and `lid-closed.json` (the desktop app's lid-closed setting and its undo record, written only by the app) — `~/Library/Caches/Kehikot/` (what a module can make again: Paper's builds, Browser's HTTP cache; XDG cache dir or `%LOCALAPPDATA%\Kehikot\Cache` elsewhere), `~/.claude*`, `~/Library/Logs/Kehikot`, temp dirs), each with a one-line reason. A one-off exception needs
  `// kehikot-storage: allow <reason>` on the line.
- The machine directory is spelled once, in `server/base/machineDirs.ts`; use its
  helpers.
- Environment: `KEHIKOT_FRAME_DB`, `KEHIKOT_MODULES_DIR`, `KEHIKOT_VERSIONS_DIR`,
  `KEHIKOT_INSTALLS_DIR`, `KEHIKOT_OFFICIAL_CACHE`, `KEHIKOT_UPDATE_FEED` (a URL or `off`; the suite sets `off`), `KEHIKOT_UPDATE_FEED_CACHE`, `KEHIKOT_APP_PROTOCOLS_CACHE`,
  `KEHIKOT_APP_PROTOCOLS` (`off` reads no app tags; the suite sets it), `KEHIKOT_MY_MODULES`, `KEHIKOT_LAYOUTS_DIR`, `KEHIKOT_RUN_DIR`, `KEHIKOT_SHOTS_DIR` (the CI pictures opened), `KEHIKOT_TRY_DIR` (Try it's store, protocol 2.169.0; the host never writes it), `KEHIKOT_ONBOARDING` (`off`: the introduction counts as seen), `KEHIKOT_LOGS_DIR`, `KEHIKOT_BROWSER_PROFILE`, `KEHIKOT_KEYS_DIR`, `KEHIKOT_FACTORY_DIR`, `KEHIKOT_ORIGIN`,
  `KEHIKOT_ORIGINS` (the list passed to modules the host starts),
  `KEHIKOT_HOST` (this host's own origin, set last on every module it starts: the one host a
  module asks and builds its agents' doors on — `server/modules/launch.ts`),
  `KEHIKOT_HOST_PATH` (the folders the host put first on an installed module's
  `PATH`, its own `bun`; a module takes them off with the protocol's `personEnv`
  for what it starts on the person's behalf),
  `KEHIKOT_SEED_PROJECT`, `KEHIKOT_MODULE_ADDRESSES` (`0` turns the modules' stable
  addresses off, `server/modules/moduleProxy.ts`; on by default), `KEHIKOT_WATCH_REPEATS`
  (`1`: the scratch drive's watch on reads answered the same, `server/base/repeats.ts`), `KEHIKOT_LAUNCH_DIR`,
  `KEHIKOT_LAUNCH_REQUIRE` (`1` holds every caller to the launch secret and hands it to modules, `0` only
  carries it; unset, this release's default — `launchRule`, docs/launch-secret.md). Process plumbing between the desktop shell and this host
  (`KEHIKKO_RESTART_FILE`, `KEHIKKO_SHELL_LAUNCH` (the shell opens the page with the launch code), and the shell's own `KEHIKKO_HOST_DIR`,
  `KEHIKKO_PORT`, `KEHIKKO_API_PORT`) keeps its `KEHIKKO_` name.
- Run `bun run check:storage` before finishing; it scans this host,
  the protocol and every registered module, and fails on violations. Its tree
  rules (`flat-module-dir`, `hand-built-tree`, `id-in-module-folder`,
  `host-files-by-hand`, modules only) warn while modules move (`TREE_FAILS`);
  a line kept on the flat layout on purpose says
  `// kehikot-storage: legacy-read <reason>`. `bun dev/storage-boundary.ts
  --project <folder>` lints a project's folder on disk.
- Tests never reach the real machine: `test/setup.ts` (preloaded through
  `bunfig.toml`) points every location above, and `CLAUDE_CONFIG`, at a scratch
  directory and fails a test that leaves one resolving under the real home. A
  test that moves one of those variables restores what it found — never
  `delete`. A new machine-level location goes in that file's `LOCATIONS`.

## The module host (hybrid B, H1–H4)

- `server/moduleHost/` runs modules as Workers in ONE process: `main.ts` is the
  script, `supervisor.ts` holds the Workers, `client.ts` is the host's side,
  `wire.ts` the lines between them.
- The host uses it unless `KEHIKOT_SHARED_RUNTIME=off` (on by default since H6;
  `off`, `0`, `false` or `no` is the rollback, and every module is spawned again):
  `server/supervisor/shared.ts`. `sharedEntry` is the whole placement rule (the
  switch, an installed bundle with `runs: "worker"`, an official id); everything
  else, pinned versions included, is spawned. `Processes.run` is still the only
  place a module starts. The module host starts lazily, in the Nursery as
  `kehikot.module-host`; when it dies its modules count as exited and the next
  one waits a backoff. A compiled host runs `main.ts` when it is started with
  `KEHIKOT_MODULE_HOST` (`dev/build-sidecar.ts`).
- The host talks to it over its stdin/stdout (`KEHIKOT_MODULE_HOST=stdio`,
  `spawnModuleHost`, `moduleHostOver`): never add a socket, tether or IPC
  channel to it. An idle socket costs a Bun loop ~75 wakes a minute at each end;
  a pipe costs none (measured, Bun 1.4.4; upstream: oven-sh/bun#50825). Its own lines go to stderr (its log).
  Its stdin ending is a quit. It is stopped by the `quit` op, then SIGKILL to its
  group after the grace, never by SIGTERM alone: with Workers holding PTYs Bun
  1.4.4 may not deliver it.
- A Worker child is `shared`: `pidOf` is the module host's pid and `shares(id)`
  says so. Never signal it, sample it or list its programs for one module; it is
  stopped by `child.stop` through the module host.
- The watchdog (H4): a preload in each Worker answers a beat with its heap. A round every 10 s beats only when the
  process has run since the last, somebody reads `status`, or 60 s have passed (`roundAsks`, `watchdog.ts`), and a Worker collects
  its garbage only when its own thread has run (`ranSince`): never make an idle round beat, it was ~500 wakes a minute.
  A loop that blocks without using CPU is found within 80 s, one that spins within 30 s. A missed beat marks it `suspect`; over `KEHIKOT_WORKER_HEAP_MB` (512)
  or silent for `KEHIKOT_WORKER_HUNG_S` (20, two beats: a blocked loop is ended
  within 30 s) and it is terminated; the exit says why (`killed`), the host restarts it as a
  crash and says it once in the Inbox. Samples are in `status()`.
- Its socket mode (tests, diagnostics) is `runDir()/module-host-<public port>.sock` (0600, folder
  0700). Its token is `moduleHostToken(launch secret)` — HMAC-SHA256 of
  `'kehikot supervisor'` — never a secret file of its own. The script takes the
  socket and token from `KEHIKOT_MODULE_HOST_SOCKET` / `_TOKEN` and deletes them.
- A Worker gets exactly the `env` it was started with (plus `PORT`). A secret a
  module needs goes there, never into `process.env` of either process.
- It stops only ids it started. A stop is `kehikot.stop`, then `terminate()`
  after the grace; a Worker that threw counts as exit 1 whatever Bun says.

## Kehikot's own logs

- Three kinds, all under `logsDir()` (`~/Library/Logs/Kehikot/`, `KEHIKOT_LOGS_DIR`):
  `host.log` (`server/base/hostLog.ts`: this process's console, uncaught errors and
  rejections, a start line with versions, pid and port), `page.log`
  (`server/base/pageLog.ts`, written at `POST /host/log`) and `modules/<id>.log`
  (`server/base/moduleLog.ts`). The two own logs rotate at 5 MB, three files each.
- One line shape, spelled once in `src/shared/logLine.ts`: ISO time, level, `[area]`,
  message. Scrubbed (`redact`) on the page, at the host as it is written, and
  again as it is read back.
- Never log a token, password, cookie, header value, request body or module
  content (a document's text, a message). Log ids, origins and paths — an
  address through `addressOnly`, never with its query.
- The page's decisions go through `decide(area, message)` (`src/host/pageLog.ts`):
  `addresses` (the stable-address check), `frames` (each frame's address and why,
  a frame followed to a moved module), `quiet`, `switch`, `press`. A new decision
  worth tracing afterwards is a `decide` line, not a `console.log`.
- `/host/log` and `/host/logs/open` are `PAGE_ONLY`; `/host/log` also checks
  `fromThePage` and is bounded (64 KB a body, 100 lines a request, 1000 characters
  a line, 300 lines a minute). `read_logs` at the door and `GET /host/diagnostics`
  only read; they name a file by kind (host, page, a module id), never by path.
- "Record performance" (Settings › About, `record_performance`, `/host/perf*`) writes
  `performance-<date>/` there: the host's own CPU profile, taken in process
  (`server/base/selfProfiler.ts`), and `summary.md`/`summary.json`
  (`server/base/perfSummary.ts`). Nothing in it may name a space, a file or what a
  person wrote: frames are tidied (`tidyUrl`), watcher paths are folders and depths
  (`watchedFolder`), traffic is counted by reason, never by path. A tap it adds is a
  null check while no recording runs. The sidecar keeps function names and embeds
  its source map (`dev/build-sidecar.ts`) so the profile names source files; keep it so.
- Every stall line carries the JS heap before and after (`heapSaid`, `loopStalls.ts`): a heap that shrank says garbage
  collection. The host never wraps the global timers: the CPU profile names a timer's callback by its stack.
- `/kehikko-performance` (`skills/kehikko-performance/SKILL.md`, one of `OWN_SKILLS`) is the agent's way in:
  record through `record_performance`, explain the summary, post it to an issue only on the person's yes.

## The scoreboard's budgets only go down

- `dev/scoreboard/budgets.json` holds a ceiling for every number the scoreboard tracks (memory, idle wakes, cold start,
  event-loop holds, CI wall time, lines in a copy, file sizes, UI violations allowed, tokens sent to agents). CI fails a
  change that goes over one, or that raises or removes one (docs/scoreboard.md, "Budgets: only down").
- Made a number better? Lower its `max` in the same pull request, with a line of `history`, then
  `node dev/scoreboard/budgets.mjs board`. Over one? Make it better again; never raise it.

## Browser tests run on bee

- Browsers (Playwright's Chromium, its headless shell, WebKit) start only on bee,
  our CI machine — never on this Mac, by an agent, a test or a drive. A test
  that launches Playwright or spawns a `dev/` drive is declared with
  `browserTest` (`test/browser-gate.ts`): it runs when `KEHIKOT_BROWSER_TESTS=1`
  and is skipped otherwise, so a plain `bun test` here starts no browser.
  `test/browser-gate.test.ts` fails a test file that reaches a browser any
  other way.
- Run them with `dev/bee-browser-tests.sh <ref>` from this Mac, on a branch or
  sha already pushed: it fetches that ref into a fresh run directory on bee,
  installs, runs the browser tests, streams the output and exits with their
  status; on a failure the log, screenshots and scratch host logs are copied
  to `$TMPDIR/kehikko-bee/<run>/`. `BEE_FULL=1` runs the whole suite there.
  Runs can go at once. `dev/bee-setup.sh` installs the pinned bun and browsers
  (once, idempotent).
- Every agent changing UI behaviour runs the browser tests on bee before its
  PR, and says the result in it.
- They also run in GitHub Actions on every PR and on main (`.github/workflows/browser.yml`,
  GitHub's runners, Chromium and WebKit, three shards, the files bee picks). Before it, only bee
  ran them, by hand, and nine drives went stale against the breadcrumbs and the tree of spaces
  with main failing them unseen. A red `browser` check is a real failure: fix the drive or the app.
- A scratch host's spaces are made through the host's door (`fixtureEpic` in
  `dev/scratch-host.mjs`, `POST /host/spaces`), never by writing files: a scratch project is on
  the tree of spaces (protocol 2.136.0), where the old `.kehikot/host/epics/` is not read. A drive
  that edits an epic's record finds it at `.kehikot/spaces/<id>/modules/host/epic.json`.
- Everything on bee is under `~/kehikko-ci/` of its WSL user, which also runs
  another project's GitHub Actions runner: that runner, `~/.bun` and
  `~/.cache/ms-playwright` are not ours. Kehikko gets no self-hosted runner —
  the repository is public, and one would run strangers' PR code on bee.
- A drive waits on the condition it means, with a ceiling for a loaded machine,
  and reads a module page from the driver (`inPage` in
  `dev/pages-take-input.drive.mjs`): WebKit holds back a cross-origin frame's
  own timers and animation frames by seconds.
- A drive looks for controls by name, and nothing here runs it but bee: a PR that renames,
  moves or removes a control greps `dev/` for it and runs the tests it finds.
- A scratch host counts the introduction as seen (`KEHIKOT_ONBOARDING=off`; a drive about it
  says `on`), and looks as `appearance({ theme, rows })` says: a cookie is not enough
  (`drawnIn` holds it). A press in a module's page waits for `untilPressable`
  (`dev/module-page.mjs`): Playwright does not see the host's cover over it.
- A drive that calls `process.exit` in a `finally` catches first, or a throw reads as
  "all good" (`test/browser-gate.test.ts`).

## The shared layout and the person's view

- `<project>/.kehikot/host/kehikot.json` is the LAYOUT and travels with the
  project: kehikot, names, and every container's module, rectangle, wish,
  grow, pin, prompt, interval and version (`PORTABLE_PLACEMENT_FIELDS`).
  `view.json` beside it is the person's VIEW: the epic, "All epics", picked
  parts and refs, and each container's `collapsed`, `selected` and `filters`
  (`PERSONAL_PLACEMENT_FIELDS`, `PERSONAL_SUBJECT_FIELDS`; `server/projects/view.ts`).
  The host folder's `.gitignore` names `view.json`. A new `Placement` field
  goes on one list or the build fails.
- `kehikot.json` stays `"version": 2`, and a file written since the 56-row
  canvas also carries `"rows": 56`. A host before 56 rows refuses such a file
  ("field this host does not know (rows)") and keeps its own canvases without
  writing over it — the owner accepted that break: a teammate on an older host
  sees layout changes once they update. A file without `rows` is 28 rows and
  is read doubled; it gains `rows` on its next write, never on a read.
  Columns the same way: a file written since the 24-column canvas carries
  `"cols": 24`, one without it is 12 columns and has `x` and `w` read doubled,
  a host before 24 columns refuses it ("(cols)"), and the database marks each
  placement (`placements.cols`, `finerColumns`). Layout files are version 3
  (24 columns); `modules.json` keeps its `layouts` at version 2 so released
  apps still read the published list, and this host doubles them on read. The
  pre-split reader in `test/fixtures/pre-split/reader.ts` is frozen — never
  edit it to pass a test; it confirms the refusal. Legacy personal fields in it are read into
  `view.json` only when there is none, and dropped on the next write. Folds
  are written unfolded (`shared`), so a fold is no diff.

## Suggested layouts, the introduction and the tour

- Layouts: built in (data: `modules.json`'s `layouts`, read by
  `readBuiltInLayouts` into `BUILT_IN_LAYOUTS`, and as published on `main` over
  them by `officialSource.layouts()` — whole or not at all; never module ids in
  code), the project's
  (`.kehikot/host/layouts/<slug>.json`, travels) and the person's own
  (`layoutsDir()`, `KEHIKOT_LAYOUTS_DIR`). Read and saved by
  `server/projects/layouts.ts`; `POST /host/layouts` is in `PAGE_ONLY`. A layout naming
  an official module that is not here says "will install X" and installs only
  on the press in the picker's confirm step, through `/host/official/install`;
  one on no list is "not available" and left out. Never install from a card.
- The introduction (`src/canvas/Intro.tsx`) is a welcome and a pitch, not a
  manual: "Welcome to Kehikot" first, then what Kehikot brings; how controls
  work is the tour's. Each slide's picture is inline SVG animated by CSS
  (`.intro-art` in `index.css`), whose own styles are the FINAL frame, so
  `prefers-reduced-motion` / `data-motion="still"` shows a still that still
  says it. Its ✕ has a row of its own above the picture (`showClose={false}`
  on `DialogContent`). Shown once per `INTRO_VERSION` (`src/shared/onboarding.ts`,
  stored in `frame.sqlite` by `server/settings/onboarding.ts`, `POST /host/onboarding`
  in `PAGE_ONLY`), after Settings' one-time question, and again from Help →
  Introduction. `KEHIKOT_ONBOARDING=off` answers it seen and the tour finished
  — set it on a scratch host you screenshot unless you are shooting these.
- The tour (`src/host/tour.ts` rules, `src/canvas/Tour.ts` the `Guide` and its
  driver.js drawer). WAIT steps (project, epic, parts, kehikko) point at a
  control and move on only when the app's facts say it is done (`Facts`, from
  `App.tsx`; the home folder a fresh host opens by itself is not a picked
  project — `home` on a project); each has frames, most specific first, so it
  follows the person into the menu and the window they open. SHOW steps are
  the explanations after, skipped when not on screen. Waiting draws no overlay
  and leaves the page usable (`data-tour-mode="wait"`, `driver-active` taken
  off) and never takes focus. Every step has "I've got this"; it, Escape and ✕
  pause at the step and point at Help; Help → Continue tour resumes there,
  Restart tour starts from the first step not done.
  A control the tour should find gets a `data-tour` and a frame.
  Every control of the top bar has an explanatory SHOW stop (project, epic,
  parts, kehikko, Pinned and its pin button, Kehikko modules, Settings),
  so someone with a project, an epic and a kehikko — whose WAIT steps are all
  done and so skipped — is walked through the bar and never offered "Create your
  first epic". A new control in the bar gets a stop (`data-tour`, a frame, and
  its place in `test/tour-steps.test.ts`). Stops into the example container are
  counted from the page, not from where the tour stands (`shownExplanations`).
- Layouts are in the kehikko menu (new kehikko… opens the picker) and on the
  empty canvas, never in Help. The built-ins start with Design, Research,
  Development, Review, Learning.

## Manifests

- A manifest must say how the module relates to the parts of an epic
  (`reacts: ['parts']` or a `partless` sentence, not both); the protocol's
  schema refuses one that does not. `look` in `server/modules/discover.ts` marks that
  presence `refused`, and the modules list says the protocol's sentence and
  "Update the module to use it." (`attention` in `src/host/moduleMenu.ts`).

## Modules run from their releases

- The app runs every module from its installed copy under
  `~/Library/Application Support/Kehikot/installed/<id>/` (`installsDir`),
  checked out (detached) at the module's newest RELEASE: the newest `vX.Y.Z`
  tag, no pre-releases, whose protocol need this host meets — the
  `kehikot-module-protocol` pin in that tag's `package.json` (`protocolPin`,
  the rule `describeModule` uses) and the list entry's `protocol`. All of it is
  `server/modules/moduleReleases.ts`; the words are `src/shared/moduleReleases.ts`.
- A module release (built by the module's own release script): an annotated
  `vX.Y.Z` tag on its `main`, `package.json` at `X.Y.Z`, and a GitHub Release
  "<Module> X.Y.Z" whose body is `### What's new` + bullets + `<sub>Built from
  <sha7></sub>`. Its manifest reports the package version.
- Tags are found with `git ls-remote --tags` through the person's git (so a
  private repository works with their `gh`/ssh credentials), cached by
  `TagLister` and asked afresh at most once a minute, and only on a check: a
  reading without `fetch` uses the copy's own tags. A fresh install is put on
  the newest release before `bun install` (`settle`). A start NEVER waits for
  a release check: the copy starts as it is, and the check runs beside it (at
  most every ten minutes, `server/modules/releaseWait.ts`). A newer release it finds
  WAITS, and is put in place (tags already fetched, `git checkout --detach
  refs/tags/<tag>`) only while the module is not running: when the reaper next
  stops it, when it is restarted, or when the person presses Update.
- A stopped process has gone when it has EXITED (`Nursery.ended`), not when it was
  signalled: `stop` sends SIGTERM and returns, and SIGKILL is five seconds later.
  Nothing starts a module again before that (`haltForRestart`, and every start
  that did not answer), and a connection that is taken and not answered is a
  server that hangs, never a free port (`gone`).
- A repository with no release yet: the copy follows `main` as before ("following
  main · no releases yet"), fast-forward only. A copy on `main` moves to the
  newest release that contains its commit; one AHEAD of the newest release is
  held where it is ("running main ahead of 1.6.0") and moves to the first
  release after it. Never moved back, never fast-forwarded along `main` once
  releases exist. A copy with uncommitted changes is not moved.
- The ONE exception to "never moved back": a copy on a release whose need this
  host does not meet (the app was downgraded) steps back to the newest older
  release it meets (`pickStepBack`, needs read from each tag with `git show`,
  never run). It moves on its own, like an update, only when the older
  release's `manifest.ts` declares a literal `dataVersion` at least as high as
  the highest recorded in any project (`dataVersions.ts`) and as the current
  release's, no container is pinned above it, and the copy is not `keep`;
  then the Updates panel and every project's Inbox (done, low) say "<name> was
  moved back to <version>, which works with this Kehikot." Otherwise
  `back.ask` holds the risk, the row asks "Step back to <version>?", and only
  the person's press moves it (`POST /host/updates/step-back`, `PAGE_ONLY`,
  which `allow`s that one move). Never widen this to any other case.
- A module registered from somebody's own checkout (not under `installed/`)
  follows its branch as before; only an installed copy's `Place` carries the
  follower (`placeOf` in `server/server.ts`). Which modules run from a
  person's folder is "Kehikko development" (below); an agent never points a
  registration at a working checkout or a worktree.
- The Updates menu says "Journeys 1.5.0 → 1.6.0", "up to date · 1.6.0",
  "following main · no releases yet" or "running main ahead of 1.6.0"
  (`releaseSaid`), and "What's new" opens the GitHub Release notes of every
  release since the installed one, newest first (`ModuleNotesDialog`, the
  same Markdown-only drawing). `module_versions` says the installed release and
  the newest; `pin_version` pins a container to a release tag (`versions/`).
- Every container's header shows the branch its module is running from, after
  the version: quiet on `main` and on a release (the version chip then says the
  release, `releaseShown`), an amber chip with the reason otherwise (another
  branch, detached elsewhere, behind or ahead, uncommitted changes, not the
  registered folder). It reads the folder the RUNNING process is in
  (`server/modules/source.ts`), so a module somebody started by hand is caught too.
  `bun dev/source.probe.ts` prints the same for every module.
- An agent changing a module works in a git worktree of that module's
  repository, under a folder whose name ends in `.noindex` (e.g.
  `<repository>-worktrees.noindex/<name>`: Spotlight indexes nothing there), and opens a PR; it never edits the installed copy and never runs
  `bun run register`. To see a change running it starts its own dev server from
  the worktree on a spare port (`PORT=… ./run.sh`) — protocol 2.0.0's `serves()`
  will not take over the app's registration from another folder — and stops it
  by pid when done.
- Which Kehikot a release works with: `server/modules/appProtocols.ts` reads the
  `app-v*` tags of this repository (`git ls-remote`, read-only) and each tag's
  `package.json` pin (raw.githubusercontent at the tag's commit, `gh api` when
  refused) into app version → protocol, at most daily, the last good mapping
  kept in `app-protocols.json` (`appProtocolsFile`). The release's need is the
  higher of its pin and the list entry's `protocol`; the first app on the same
  major that meets it is "Works with Kehikot 0.1.39 and later", with an upper
  bound only once an app on a higher major exists. Without the mapping it says
  "Needs a newer Kehikot", never a guessed app. A person reads APP versions
  everywhere ("Kehikot 0.1.129+"); the protocol number is only in a tooltip
  (`worksWithDetail`, `protocolDetailSaid`, the badge's `detail`) and in what
  agents are told. Words and rules:
  `src/shared/worksWith.ts`; per release on `ModuleRelease.works`. Shown in the
  Updates row, "What's new", a module's details (`/host/module-release`) and
  `module_versions`.
- What reaches the app is what is RELEASED (what is merged to main, for a
  module with no release yet); the host itself reaches people only through a
  desktop release, which is automatic (next section).

## Kehikko development (a module from the person's own folder)

- One machine-level switch, Settings › Development › "Kehikko development", off by
  default: off, every OFFICIAL module registered here runs from its release
  (`installed/<id>/`); on, the ones with a development folder run from it, and
  the person can still say "use the release for this one". The rule and the
  moving are `server/modules/development.ts`; the words and shapes
  `src/shared/development.ts`; the page `src/canvas/Development.tsx`. Kept in the
  frame database's `settings` row `development` (switch, folders, choices).
- A development folder is LEARNED from a registration that names a folder
  outside `installed/` (what `bun run register` in a checkout writes), or
  picked by the person; a checkout found under `~/Projects` is only offered.
  A module on no official list is never listed or moved.
- The first start on a machine with official modules registered from folders
  makes the switch ON (nothing moves) with ONE Inbox line; with none, off.
- Moving a module is ONE path, `moveModule` in `server/supervisor/restarts.ts` behind
  `development.move`: a release copy put in place first (`installs.copy`:
  bundle, else git), the module stopped as a restart stops it, the registration
  pointed at the new folder (every other key kept), started, and it must
  answer; otherwise the old registration goes back word for word and the old
  one is started again. A module set to `keep` and running is not moved. Never
  write a registration's `dir` anywhere else.
- A person's folder is only READ (git config, package.json, run.sh). Never
  write, move or remove anything in it; the summary names the folders Kehikot
  no longer uses, for the person to remove.
- An agent module that wrote its own folder into the person's agent config
  points it at the folder it runs from at every start (the agent module's
  job, not the host's: the host never edits that config for it).
- `POST /host/development` is `PAGE_ONLY`; no MCP tool reaches it.

## How the host reaches the app (automatic releases)

- Nobody bumps, writes notes or tags by hand. Every host pull request carries a
  `## Release note` section (`.github/pull_request_template.md`): one line for
  the app's release page (`**Headline of 2-4 words.** One plain sentence.`), or
  `none` when nothing changes for the person. The headline is what What's new
  and the Updates menu show (`src/host/noteChange.ts`); the sentence is folded
  under it. The format is the protocol's (its release-notes doc). The `release note` check
  (`.github/workflows/release-note.yml`) fails a PR without it, whose headline
  is over 6 words, or whose line
  names a module or a vendor.
- kehikko-desktop's `auto-release.yml` runs hourly from its `main`: it compares
  this repository's `main` with the commit the latest app release was built from
  ("Built from Jalez/kehikko@…"), collects the release-note lines of the PRs
  merged in between (skipping `none`), checks them with `dev/module-agnostic.ts`
  as it is at that commit, and when any are left tags the next patch version
  and builds the app from exactly that commit.
- Each push to this repository's `main` starts that run at once
  (`.github/workflows/start-app-release.yml`, with the `DESKTOP_RELEASE_TOKEN`
  secret: a fine-grained token for kehikko-desktop only, "Actions: Read and
  write"). Without the secret it does nothing and the hourly schedule stays the
  only trigger. GitHub can delay that schedule by hours.
- A line refused there fails the release and opens one issue in
  kehikko-desktop. Fix the line by editing the merged PR's description, then
  close the issue; the next hourly run tries again.
- `dev/module-agnostic.ts` is the one list of names the host never says
  (`modules.json`, the unlisted modules, the vendors) and the matcher; the
  source scan in `test/module-agnostic-text.test.ts` imports it. Change it
  there, never in a copy.

## Which Kehikot a release works with

- The app→protocol map comes from `app-v*` tags, read at most daily
  (`server/modules/appProtocols.ts`), so the newest apps may be missing. The RUNNING
  host is always part of the answer (`withRunningHost`): a release whose need
  this host's protocol meets is "Works with Kehikot X and later" (X when the
  map knows it, else "this Kehikot") and is never "Needs a newer Kehikot".
- A check sends the running app's version (`?app=`); when it is newer than the
  newest tag read, the map is read again inside the day, at most once an hour.

## Installed modules are built once, here

- A module that adopted the protocol's `/build` and `/run` (2.17.0) has a
  `build` script that compiles its page into `dist/` and stamps
  `dist/.kehikot-built` with the commit; its `run.sh` serves that build when
  the stamp is `HEAD`, and Vite otherwise. Modules are installed as SOURCE at
  their release tag and built on this machine — nothing is downloaded. All of
  it is `server/modules/moduleBuilds.ts`; the words are `src/host/moduleBuilds.ts`.
- ADOPTION decides whether a copy is built at all (`adoptedReadyBuilt`): it has
  a `build` script AND a `run.sh` that checks the stamp (`dist/.kehikot-built`,
  `STAMP_FILE`) — the protocol template's `run.sh`, which Terminal and Claude
  have. A module with only an old, unrelated `build` (a plain `vite build`, its
  own production path) is NOT built, has no status line and no failure record,
  and its details say "Running from source". The record is in memory, so a
  start drops what 0.1.55 said; `backfill` also drops it for non-adopters.
  Never widen this to "has a `build` script".
- Built after `bun install` at install (`installs.ts`, before the registration
  is written) and after every update (`Place.build`, called by `update()` — so
  the Update press, `ReleaseWaits.apply` and a restart that takes a release).
  Skipped when the stamp already names `HEAD`. A start NEVER builds.
- After the host's own `bun install --frozen-lockfile` in an installed copy
  (install and update; an installed copy's update is frozen too), it writes
  the marker the module's `run.sh` writes, `node_modules/.kehikot-installed`
  (`markInstalled`: empty, as `touch` makes it, newer than `bun.lock` and
  `package.json`), so the first start does not install again.
- One build at a time (`ModuleBuilds` queue; a person's before the background
  pass), never under a running module: one that is running is marked and
  built when it next stops (`whileStopped` in `server/supervisor/moduleUpdate.ts`). While a module's
  own build runs, `begin` does not start it. A ready-built copy is restarted
  on any change by an update (`restartDecision(…, ready)`).
- Only installed copies (`isInstalled`/`isUnder`). A checkout somebody
  registered from their own folder is never built and keeps Vite.
- Failure is never fatal: no script, a failed or timed-out build (3 min), or no
  stamp → it runs from source by its own `run.sh`. The output goes to the
  module's log (`readyLog`, a `--- kehikko built this at` header, not a run's),
  and the host says once per commit that it runs from source.
- Copies installed before this are built once per host start, in the
  background, `nice`d, after the open kehikko's modules are up (`openUp`) or
  two minutes in, skipping anything wanted or running (`backfill`).
- The build runs on the host's own Bun: inside the app, the compiled host with
  `BUN_BE_BUN=1` and a `bun` link to it first on the build's `PATH`
  (`buildBun`). A ready-built module needs Bun `READY_BUILT_BUN` (1.4.0,
  `Bun.spawn({ terminal })`): `whyNoBuilds` checks this Bun and the `bun` on
  the `PATH` modules run with, and `build:sidecar` refuses an older Bun.
- Every `bun install` the host runs for an installed copy (install, update,
  auto-update and `ReleaseWaits.apply` through `update()`, My modules through
  the same install, a pinned version's tree) uses `buildBun()`'s binary and env,
  never the `bun` on the PATH: the modules' `bun.lock` is written by the host's
  Bun, and another Bun can read it as "needs changes" and fail a frozen install.
  A module START of an installed copy gets the same shim first on its PATH
  (`withOwnBun`), so its `run.sh` installs and runs on that Bun too. A checkout
  somebody edits keeps their toolchain. A frozen install that still fails says
  which Bun and keeps the output in the log; it never falls back to a non-frozen
  install.
- The Updates menu says "Preparing Terminal…" while it builds and "Terminal
  runs from source; its build didn't finish (see log)" after a failure
  (`builds` on `/host/updates`, phase `preparing`); a module's details say
  "Ready-built" or "Running from source", with the build's log
  (`build` on `/host/module-release`). That describes what is RUNNING: for a
  process the host started, the line the protocol's `run` prints at its start
  (`<id> serves its built page on … (<sha7>)`, read by `servedAs` from
  `startOfRun` of the module's log); only for a module the host did not start
  is it the stamp on disk (`seen: 'disk'`).

## Modules keep themselves up to date

- "Keep modules up to date automatically": machine-wide, `module-updates` in
  `settings` (`server/modules/autoUpdates.ts`), on by default for new and existing
  installs; `{ updates: { auto } }` on `POST /host/settings`, shown in
  Settings › Modules (This computer) and at the top of the Updates menu. Off is exactly the
  behaviour before it. The rule (`decide`) and every word are
  `src/shared/autoUpdates.ts`; test the table there.
- No check of its own: `AutoUpdates.found` is handed what the existing checks
  read (`GET /host/updates?fetch=1`, quiet or Check now, and the check beside a
  start in `releaseWait.ts`). Never add a check or a timer for it.
- It applies through `updateModule` (the press's path: `update()`, install,
  build, restart rules), one at a time, with `progress` set so the menu and
  What's new show "Preparing…". Not running → now; running off screen → now
  (restarted); running on screen → when off screen (`moved`, from `act`) or at
  the next start; `holdsShells` (its manifest says `holds: ['live-sessions']`,
  protocol 2.33.0; `HELD_SESSIONS_BEFORE_2_33` only for copies that say nothing) or `keep` and running
  → when it stops. Never: pinned containers, only releases needing a newer
  Kehikot (`needsNewer`), a checkout somebody edits, a copy following `main`,
  one `update` refuses. A failure waits for the next check (`RETRY_AFTER_MS`).
  No bundle yet, or a module that could not be stopped, is a WAIT (`waits`), not
  an update: `updated` holds only what happened, once per module and version. The
  bundle is asked for every `BUNDLE_ASK_EVERY_MS` at most; a press asks at once.
  A major jump is applied and marked (`major`), never asked.
- At host start, with the switch on, the first sweep reads every installed
  copy's own tags (`BootWindow.firstLook` in `server/supervisor/boot.ts`; no network) and puts waiting releases in
  place before those modules first start, so the app's "Restart to update"
  brings them along. `auto.pending` holds a queued module back in `begin`.
- `{ updates: true }` on `/host/watch` (`wakes.updatesChanged`) tells pages to
  re-read the menu and What's new. What's new tells an install from before the
  switch once (`NOTES`, `record.told`; a first run records them as told).

## The kehikko reel (the app's footer)

- The kehikko switcher is the app footer's, never the header's: beside the
  project and space crumbs it read as one more of them. `KehikkoFooter`
  (`src/canvas/KehikkoReel.tsx`) is one 28-pixel row under the canvas; every
  rule is `src/host/kehikkoReel.ts` and is what to test.
- The reel: the previous kehikko and the next, smaller and dimmed, either side
  of the open one, which is the kehikko menu (`Canvases.tsx`). ‹ and ›, a press
  on a neighbour, or Alt+Shift+[ / Alt+Shift+] (`reelChord`; not ⌘[ / ⌘], not
  Alt+Shift+N or P) switch. It WRAPS at the ends. Under 300 pixels only the open
  one and the arrows (`reelMode`). The order is the menu's, held through a
  visit (`heldOrder`: Recent would otherwise move the one just stepped to first).
- It draws and switches only: which pages stay mounted is the frames layer's.
- Its top edge is `.app-edge` (`src/index.css`): the theme's `--border`, styled by
  Settings › Appearance's border choice in the same rules as `.container-frame`.
  Never a `border-t` or a colour of its own (`test/app-edge.test.ts`).

## Switching kehikot is warm

- A module on the open kehikko is NEEDED; one on another kehikko of a project a
  page has open is WARM (`wanted` in `server/modules/lifecycle.ts`). Warm modules are
  started in the background once the open kehikko's own are up, `WARM_AT_ONCE`
  at a time in kehikko order (`toWarm`), and are never stopped while warm; the
  ordinary idle rule (`GRACE_MS`, `keep`, only what the host started) applies
  once the project closes. Watch and tether stay on the open kehikko's.
- Project settings › Running modules › "Keep this project's modules running" (default on; one
  row per project in `frame.sqlite`, `project_keep_running`, never in the
  project's own `.kehikot/` because that is shared with everyone working on it
  and this is one person's memory choice; `server/modules/keepRunning.ts`,
  `{ modules: { project, keep } }` on `POST /host/settings`). The old
  machine-wide value is copied onto every known project once, then removed.
  `wanted` takes the rule per project: a module on kehikot of two projects is
  warm while either keeps it. Off for a project, nothing of it is warm.
- The host tells the pages the moment its wait for a module it started ends,
  up or given up on (`untilAnswered`), with the reading; the page does not
  poll while modules start (see "Asking once").
- The page keeps the pages of the open kehikko and the last `KEPT_KEHIKOT` left
  (`recentlyOpen`, `framesKept` in `src/shared/canvases.ts`); a hidden page is
  `inert` (`hiddenFrame`) and is not told the open kehikko's context
  (`away`, `whileAway` in `src/host/context.ts`): its place is its own kehikko.
- A container's scope keeps its module beyond that, in both halves: at This
  computer always, at Project while a kehikko of its project is open
  (`scopeKeeps` in `src/shared/scope.ts`). Kept is NEEDED in `wanted` (started,
  never stopped, whatever "Keep this project's modules running" says) and a
  loaded page in `framesKept`, outside `KEPT_KEHIKOT`, `away` like any kept
  page. It counts as the person's exemption (the essay in `lifecycle.ts`): the
  container is theirs, and its scope is their pick or the default they left.
  A module not read since the host started keeps nothing by scope (boot
  starts nothing).

## A folder nobody picked is never written

- With no project and no `KEHIKOT_SEED_PROJECT`, `adopt` opens the person's home
  folder so there is a canvas. That row is the fallback (`home: true`, `picked`
  null) and `isReadOnlyRoot` (`server/base/projectRoot.ts`) is true for it: `makeUnderRoot`,
  `projectWritable` and the write guards in `holdings`, `trackers/edit`,
  `dispositions`, `hostData` and `shareKehikot` refuse, once per start in the log.
  Keep state in memory or the machine directory. A module is told of no project
  while the fallback is open (`context.ts`), so it writes nowhere either.
- Adding a folder through the picker (`addProject` with its default `chosen`) sets
  `picked`, home included, and lifts the rule. A new write under a project goes
  through `makeUnderRoot` or `projectWritable`, never `projectRootExists` alone.
- A scratch host (`KEHIKOT_SCRATCH=1`, or any machine-dir override under a temp
  folder: `scratchHost`, `server/base/machineDirs.ts`) with no `KEHIKOT_SEED_PROJECT`
  opens no project at all. Start test hosts with a scratch `HOME` and a seed.

## Spaces (protocol 2.89.0)

- Spaces are the model: a project holds one tree of spaces, and a place is a
  project, a space and a kehikko. "Epic" and "part" are the older names of a
  top-level space and its direct sub-spaces, kept on the wire (`context.epic`,
  `parts`, tool arguments `epic`/`parts`, tool names `create_epic`/`set_parts`)
  for compatibility.
- What agents read says spaces, like what the person reads: door instructions
  and tool descriptions lead with `space` and call `epic`/`parts` "older name,
  still accepted"; `create_epic`/`set_parts` point to `edit_space` as preferred
  (`test/tools-say-spaces.test.ts` holds it). Places in notes, markers and a
  door's sentences are the protocol's `spaceWords` (`space Auth › Login`).
- A project's spaces are one tree, to any depth. `.kehikot/host/spaces.json` is
  the truth for its SHAPE at every depth (`server/projects/spaces.ts`); the epic
  files are holdings: what is filed under an epic id or a part id, wherever that
  space now sits. Any space moves under any other or to the top. A space's
  holding key (`src/shared/spaceHeld.ts`) is positional (`epicPartsOf`) until it
  is moved across the top two levels; then the moved node keeps its key as a
  `held` stamp, and what is under it keeps its own by construction. A move never
  rewrites an epic file. An epic file that went hides its space; a node it lost
  stays in the file, unshown.
- Older readers: `context.epic`/`parts` (the subject's columns) are the HELD key
  (`heldPlace`), never `ids[0]`. A place on the wire keeps `space[0] === epic`
  (the protocol's rule), so places stay positional and are read back with the
  tree (`relocate`: its path, else its last id, else its key). The subject
  follows moves (`followSubjects`), as every path-keyed store does.
- Telling spaces of a reorganization: `server/agents/orchestrator/reorganize.ts`.
  A conversation's `edit_space` edits are held for it until
  `reorganization_complete` or its turn ends (Inbox `onTurnEnded`); the page's
  edits tell at once. One line per live conversation, no tree dumps. No timer.
- ONE writer: `editSpaces` (create, rename, move, remove with `confirm`). At the
  top two levels it writes through `createEpic`/`retitleEpic`/`deleteEpic`/
  `editParts`; `create_epic` and `set_parts` keep working. The page reaches it at
  `POST /host/spaces`, agents through `edit_space` — in ANY project the host
  knows, with no page open, by passing `project` (`projectIn`/`decide` in
  `server/mcp/where.ts`; every door tool takes it). The door tells agents never to
  write `.kehikot/host/*` by hand; keep that sentence.
- `migrateSpaces` runs on start and on project add: once, when there is no
  `spaces.json`, it copies every epic file to `.kehikot/host/epics-before-spaces/`
  (never moves or deletes one) and writes the tree. Idempotent. The first move
  across the top two levels copies `spaces.json` and the epic files to
  `.kehikot/host/spaces-before-moves/` (once); every such move is read back and
  put back when a space would not hold what it held.
- The project's subject keeps epic and parts as before; `space` (ids, picked) is
  stored beside them only when they cannot say it (deeper than a part). The
  rules are `src/shared/spaces.ts` (`standIn`, `heldSpaceOf`), shared by the page
  and the server. Modules are told `context.space` and still `epic`/`parts`
  (`epicPartsOf`).
- Kehikkos are per project, and ONE SPACE HAS ONE KEHIKKO (see "One space, one kehikko").
- Person-facing text says "space", never "epic" or "part"; wire names stay.
- A module's INSTANCE belongs to the space, not the kehikko (protocol 2.133.0): (project, space, module). A kehikko
  holds only the arrangement (position, size, folded, picked out, pinned, prompt); what a module kept (`state.set`)
  and its container's view (filters, scope, version, refresh) are the instance's, in `instance_state`
  (`server/projects/instanceState.ts`, `frame.sqlite`, never the project). Rules: `src/shared/instances.ts`.
  Seeded lazily: no row → what the shown kehikko kept; `SpaceKehikot.remember` settles the rows before a swap
  (`settleSwap`); never delete `container_state` or a placement's fields. Each frame is told `context.instance`.
- A space IS its worktree: at most ONE for each repository, made by this host when work starts in the space and
  never before (a second piece of work is a sub-space). `SpaceCheckouts.spaceCheckout` (`server/projects/spaceCheckout.ts`)
  is the ONE place that makes one. `POST /host/spaces/checkout` is `pageOnly` and takes no folder, branch or commit;
  keep its body strict.
- A space is finished only with NONE of its worktrees left (issue #611: 246 worktrees froze a host). Its worktrees are
  `spaceWorktrees` (`src/shared/checkouts.ts`, by `inSubtree`, so every space under it too): the one this host made,
  one on the branch of a change the space holds, and one a live conversation filed in it works in. `clearWorktrees`
  (`server/projects/finishWorktrees.ts`) is the ONE place this host removes a worktree: only one that is clean, not
  locked, no other space's conversation inside, every commit on the remote's default branch (no fetch) or its pull
  request merged at that very commit; `git worktree remove` (never `--force`), `update-ref -d` of its branch at the
  commit judged, `prune`. Every finish goes through it (`finish`, `finishBy`, a quiet line's Finish in
  `checkoutCare.ts`) and is refused, each worktree left said with folder, branch and why, while any holds work.
  Spaces finished before the rule are swept only on a press: `tidy_worktrees`, or the one-time Inbox offer
  (`offerTidy`). Never on a timer. A worktree whose pull request is merged and that no live conversation is in goes
  when the tracker reading that says so lands (`server/projects/clearMerged.ts`, `mergedWorktrees` in `src/shared/checkouts.ts`), through
  the same `clearWorktrees` with `which: 'merged'`: never by the branch's name, which a space uses again, but only at a commit
  that is in the merged pull request and is not one the base branch stood at (`judgeMerged`), so a fresh worktree is
  kept. While the modules do not say who works where, none goes. A worktree with no live conversation and no change a space holds is not known
  to be any space's, and is left alone.
  - Where: `<folder above>/<repository>-worktrees.noindex/<space ids joined by -->`, outside every enclosing working tree
    (`.noindex`: Spotlight indexes none of it; worktrees made before stay in `<repository>-worktrees` and are still found)
    (`server/git/checkoutPlace.ts`), every step of the way `lstat`ed. Only for the project's own folder and the
    repositories directly in it, which is what an agent module runs in (protocol `taskFolder`).
  - Its branch is `space/<name>`, and `space/<name>-<n>` for each piece of work after: `nextBranch` (`server/git/ownCheckout.ts`)
    counts on from the row's last one and takes no name a change of the repository was on, so a new worktree never shows
    a merged change as its own. Only when the branch is gone; a folder gone with its branch left is made from it.
  - `space_checkouts` (`frame.sqlite`) says whose a folder and branch are, nothing else: what state one is in is read
    from git each time. It follows a space through `spaceChanged` (`server/projects/spaceChanges.ts`): a move rewrites
    the key, a removal makes it nobody's; no edit of a space touches a folder or renames a branch.
  - One that is there is kept, changed files and all, only when its folder is on its branch and it and the repository
    point at each other; anything else is said and nothing is done in it. Never `-f`, never a clean, never a fetch.
  - Every git there goes through `server/git/ownGit.ts`: never in a folder whose `.git` is missing,
    `GIT_CEILING_DIRECTORIES`, and no program the repository names (hooks, filters). Add no git beside it.
- The space picker and `my_place` say each space's own one, and the rest as "Other checkouts"
  (`src/shared/checkouts.ts`, `GET /host/checkouts`): `git worktree list` (`server/git/worktrees.ts`), what the host
  made, the branch of the changes a space holds in the trackers' last reading, and the folders the modules say their
  live conversations work in, joined at each ask; those last two only say what one of the rest is about. No git write,
  no read of a tracker. The list never waits for git, and no row moves when the answer comes (a line inside the row's
  height, the rest under everything). A repository's text goes through `plain` and is drawn as text. `projectPath`
  never follows a checkout, and a `.kehikot` committed in one is never read as a project.

## The official module list

- `modules.json` is the list of modules this host vouches for
  (`server/modules/official.ts`). Adding a module to the app's list is adding an
  entry there: id, name, `owner/repo`, first port, an `icon` (see "A module's
  icon"), summary, tags, and optionally `protocol` — the oldest protocol
  package (`major.minor.patch`) that can run it.
- The list is NOT fixed at build time. A host has the copy it was built with
  and, over it, `modules.json` as published on this repository's `main`
  (`server/modules/officialSource.ts`): fetched entries win, built-in-only entries
  stay, a bad or unreachable list is ignored whole, the last good one is
  cached in the machine directory. So merging an entry to `main` PUBLISHES the
  module to every installed app, with no release — whoever can push to `main`
  decides what Install clones. Give an entry a `protocol` when the module
  needs a newer protocol package than released apps have; they then show it as
  needing a newer app instead of installing it.
- `KEHIKOT_OFFICIAL_LIST` is a URL to read the list from instead, or `off`
  for the built-in list only (the test suite sets `off`).
- The update feed (`server/modules/updateFeed.ts`): one minisign-signed
  `updates.json` on this repository's GitHub Pages, made by
  `.github/workflows/update-feed.yml` (`dev/update-feed.ts`), holds every
  official module's recent releases, protocol pins and notes lines. A check
  reads it with one conditional GET; a bundled copy's releases and pins come
  from it, and every row's lines come in the check's answer (`release.lines`),
  so the Updates menu opens with no notes fetches. Only a feed signed by
  `UPDATE_FEED_PUBLIC_KEY` is used; a bad, unsigned, older or slow one is
  ignored whole and the check reads releases as before. It speaks only for a
  repository the official list names. `KEHIKOT_UPDATE_FEED` is a URL or `off`
  (off whenever `KEHIKOT_OFFICIAL_LIST` is); `KEHIKOT_UPDATE_FEED_CACHE` moves
  its cache (`update-feed.json`).
- Installing one (`server/modules/installs.ts`) clones it under the machine
  directory's `installed/<id>/`, checks out its newest release (stays on
  `main` when it has none), runs `bun install --frozen-lockfile` and writes its
  registration. The repository and paths come from the list, never from a
  request. After that it is an ordinary registered module that runs its
  releases (see "Modules run from their releases"). An entry's `protocol`
  applies to every release of it; each release's own `package.json` pin too.
- Ready-built bundles (`server/modules/moduleBundles.ts`, format in the protocol's
  `docs/bundles.md`): when a release carries `<id>-<version>.tar.gz` and its
  `.sha256`, install and update download it (HTTPS, the list entry's GitHub
  repository only, sha256 and every entry checked before a byte is written)
  instead of cloning, installing and building. The running version stays at
  `installed/<id>/` (agent modules write that path into the person's config,
  so it is never versioned); the one before is `installed/.previous/<id>/` for
  rollback, a download in progress `installed/.incoming/`. An update stages
  while the old version runs and swaps at the restart; one that does not
  answer is rolled back (`rollBack`, `bringUp` in `server/supervisor/restarts.ts`). A git
  copy moves to a bundle at its next update and its checkout is removed once
  the bundle answers. A release with no bundle keeps the git path.
- A registered module not on the list can be proposed for it
  (`server/modules/proposals.ts`), which files an issue here through the person's `gh`.

## My modules (installing from a repository)

- A module on no official list — a private repository, one still being
  written — is installed from its repository: "Install from repository…" at
  the foot of the modules list. The list of them is `my-modules.json` in the
  machine directory (`myModulesFile`), this machine's alone: never published,
  proposed, or read by anything but `server/modules/myModules.ts` and its wiring.
- The person adds one and nobody else: every write (`/host/mine/check`, `add`,
  `install`, `remove`, `adopt`) is in `PAGE_ONLY`, and no MCP tool may reach
  any of it — an agent that could add a repository could run any code here.
- Nothing is written before the repository is read with the person's own
  `gh`/`glab` and found to hold a module: `manifest.ts` and `package.json` are
  read AS TEXT (`describeModule`), never run. `add` checks it all again. A
  repository on the official list is installed as the official module; an id
  the official list uses is refused.
- One install path: `begin` in `server/modules/installs.ts`, for both lists. The
  repository comes from the list entry, never a request. The same protocol
  check (`meetsProtocol`); ports from 9000 up and never an official first port
  (`minePort`, `portForMine`). Installed under `installed/<id>/`, so it runs
  its releases like any other; its tags and its release notes are read with the
  person's own credentials (git's helper; `gh api` for the notes).
- Remove (person-confirmed) stops it and deletes only what the host installed:
  `installed/<id>/` and a registration naming it. A checkout put under
  `installed/` by hand from a repository on no list is OFFERED as "Keep it as
  one of my modules" and adopted only on that press.

## Connected apps and their routes

- An app sends what happened; the host decides where it goes (`docs/kehikot-connector.md`). Resolution is `placing` in
  `server/connect/deliver.ts`: the kind's route, then `*`, then the event's own target, then Arrived.
- `editRoutes` (`server/connect/routing.ts`) is the ONE writer of `connect_routes`, for the page and the door. A key
  or its fingerprint is in no answer; a new key and a revoke are the person's, never a tool's.
- An event for agents goes to ONE conversation, the space's own (`Orchestration.spokesOf`), never to a place.
- Whether an event needs the person is `severityAt` (`deliver.ts`): their route says, never the app's event. A test
  event (`kehikot.test`, `test: true`) tells no agent, starts nothing and clears itself.
- `connect_app` (`server/connect/connectApp.ts`) writes an app's key into its env file and says it nowhere: no answer,
  log line or error may carry it. Check what can refuse before the key is made.

## Where a new container lands

- `place()` in `src/shared/canvases.ts` is the ONE rule, for the page's add flow,
  `place_modules` (`server/mcp/tools/placeModules.ts`) and anything else that adds a single module:
  the first free rectangle in reading order that holds 6x10 on the grid as it is
  DRAWN (`arranged`, so a gap vertical compaction would close is not a gap); else
  the first gap of at least `GAP_MIN_W`x`GAP_MIN_H` (4x6) at its own size, capped
  at 6x10; else beside the last on the bottom row, or a new row. Not a search for
  the best fit: it is the first hole you would see reading the canvas. Layouts
  (`src/shared/layouts.ts`) keep their own explicit placements.
- A container that appears on the open kehikko is ringed and scrolled into view
  (`showLanded` in `src/App.tsx`, `[data-landed]` in `index.css`), never focused.
  `dev/place-in-gaps.drive.mjs` (run by `test/place-in-gaps.test.ts`, on bee) checks it.

## Protocol pin before a module's release

- When a module's release pins a newer protocol, the host pin is bumped and the
  app released FIRST, then the module is released: until then a released app
  says "needs a newer Kehikot" for that module and can never install it.
- `dev/protocol-ahead.ts` is the check: the daily `protocol-ahead.yml` opens one
  issue ("Kehikot speaks protocol X but … needs Z: bump the host pin") when a
  module's newest release pins more than this host does, and closes it when
  the host catches up. It warns, never blocks: an unrelated app fix does not
  wait for a module's bump. The desktop's auto-release does not repeat it.

## A module's header menus, and an agent's press

- A module declares its header (`kehikot.header`, protocol 1.1.0) and the host
  draws it: `src/canvas/HeaderMenus.tsx` draws, `src/shared/header.ts` holds every
  rule (which menu, what is sent, what is refused) and is what to test. The
  module owns all the state — the page holds the latest list per module and
  nothing else. Never add host-side state for a switch, a toggle or a run.
- A module's strings are text. Never render a label, group, result or reason as
  markup or a link, and never open a URL from one. `icon` is a key in
  `HEADER_ICONS`; add a name there (and to `docs/README.md`), never a path.
- Where focus goes when a menu closes is `focusAfter` in `src/shared/header.ts`:
  the module's page after a press that was sent, the trigger after Escape or a
  press that was not taken, and nowhere when focus already left for a module.
  Focus returned to a trigger never raises its tooltip.
- The header is one row. Anything added to it has to fit at 380, 280, 220, 200
  and 160 pixels and folded; a module's menus are words, then icons under 300,
  then one "⋯" under 220 (`modeFor`) whose last section is the Container rows —
  for a module with no menus too: the Container menu is never its own trigger
  under 220. What the row keeps at every width is `ROW_PRIORITY`: checkbox,
  module icon, the overflow, fold, then the name (cut first). Under 220 the
  module's filter, clear and refresh are the "⋯"'s "Shown" section and remove
  is Container's last row ("Remove from this kehikko", two presses), all in
  `layoutOf`'s offer; the name, version, branch and folded state sit in one
  box (`data-header-left`) that clips its own tail, so nothing on the right is
  ever pushed past the edge. The host's
  per-container menu is called "Container" (code keeps `frame`); there is no
  scope chip in the row.
- Where every header entry goes is ONE rule, `layoutOf` in
  `src/host/headerOffer.ts`: the same actions reachable at every width and
  fold state (folding moves nothing), each in exactly one place (a pinned run
  button is not also a Run row; the settings gear is not also a Container row).
  A new header control gets an entry there, not a width check of its own.
- Every container has a Help menu that mirrors the app's own ("?" in the bar,
  `src/canvas/Help.tsx`): the same icon, title, order and words, spelled once in
  `src/host/helpMenu.ts` — Introduction…, How to use… (where the app has the
  tour), What's new… (`openWhatsNew({ item })`), Feedback (`HELP_ENTRIES`).
  Help is never missing: a module with no `help` gets "About <name>…" in the
  How to use row, the same dialog filled by `aboutHelp` (`src/host/moduleHelp.ts`)
  from its summary, `agentSays` and list entry. Introduction is left out when a
  module has none (a generic one would repeat About); the order never changes. Its
  own "?" trigger while the header has room, the "⋯"'s "Help" section (a column
  of its own) under 220. Introduction, How to use and Feedback are never
  Container rows, and there is no banner on a container offering an
  introduction. A help-like row added to one menu goes in the other too.
- `press_item` (`server/mcp/tools/pressItem.ts`) presses only an item marked `agents: true`,
  never a `confirm` run, and refuses an item with `tool` by naming it. The
  server judges against what the page posted (`server/page/headers.ts`); the page
  judges again against what the frame declared (`orderedRef` in `src/app/useHeaders.ts`).
  Keep both. `/host/headers` and `/host/pressed` answer only this host's own
  page (`pageOnly` on their routes, `server/page/headers.ts`); a new route a page posts state to
  gets the same check.
- An agent may jump the person's view when the person asks for it (or step by
  step through a walkthrough they started): `jump { project?, kehikko?, space?,
  step? }` (`epic?`/`parts?` still accepted; `server/mcp/tools/jump.ts`), the ONE door tool
  that switches project, kehikko or space. What it leaves out stays. The server resolves names strictly
  and refuses an unknown one with what exists, paces jumps (`paceRefusal`) and
  logs one line; the page on screen plans it again (`planJump`, which ignores a
  jump to where the person is), goes as the person's own pickers go (`goPlace`
  in `src/app/useProjectSwitch.ts`: `onProject`, the calm switch, then `gotoHere`), walks a step
  (`kehikot.goto`) and marks it with Go back, which restores project, kehikko,
  space and step exactly (`JumpMark.tsx`). It never moves `my_place`.
  Every rule is in `src/shared/jump.ts`. A module's `view.goto { epic, step }`
  walks the other containers the same way. `/kehikko-jump` (`skills/`) is the
  skill that says when to use it.
- To show the person something they did not ask to see, an agent OFFERS instead:
  `offer_jump { why, project?, kehikko?, space?, step? }` (`offerJumpOn`,
  same target resolution as `jump`, `resolveTarget`) files ONE open Inbox item
  per session (`Inbox.offer`, origin `offer`, id `offerId`), by the session's
  agent module, a "said" (`done`) at normal priority with protocol 2.87.0's `go`.
  It never moves the view; a new offer replaces the session's last; it is refused
  while the module's "Use inbox" is off or its messages are muted in the project.
  A module's own list never closes or overwrites an offer (`applyList`). The
  person takes it with `inbox.open` (page-only, fresh press): `takeOfferRef` in
  `src/app/useProjectSwitch.ts` goes as the jump would (`offerAsk`, `planJump`, `goPlace`), marks Go
  back ("Went here on <name>'s offer") and closes it (`took`, `how: 'taken'`).
  No MCP tool takes or dismisses one.
- An order to a page (`Wakes.press`) goes to that page's streams only. Every
  other kind of news on `/host/watch` goes to everyone and says only that there
  is something to re-read — except where it carries the small thing itself
  (`tracker`, `content`) and `{ registry: true, modules }`, the `/host/modules`
  reading the host just made at the end of a start wait.

## An agent reloading a module's page

- `reload_container` (`server/mcp/tools/reloadContainer.ts`) gives one module's
  frame a new document, in the window showing that kehikko. Every rule is
  `src/shared/frameReload.ts`, judged three times: by the server on what it knows
  of the module and the caller (`moduleRefusal`), by the server on what the page
  says of the frame (`frameRefusal`, order `look`), and by the page at the moment
  of doing (`src/app/useAgentReloads.ts`, order `reload`). Keep all three.
- What is not known is refused, and the person's "Reload page" row is named; there
  is no ask. Nothing in it names a module: a shell is found by `holds`, or by the
  programs the module's server runs now (`programsUnder`), declared or not.
- Whether the person has been in a page is per DOCUMENT (`src/host/frameUse.ts`):
  the keyboard going into the frame, a press inside it, a file dropped on it, a run
  or text pressed into it. Anything new that puts something into a page from
  outside marks it `used` there.
- The conversation's own module is refused by its token AND by its process
  (`callers.ts`), in every case. The paces are read from `agent_reloads`
  (`frame.sqlite`), machine-wide over all agents; the person's rule
  (`agent_restart_rules`) is written by `POST /host/agent-reload`, the page's alone.

## An agent restarting a module

- `restart_module` (`server/mcp/tools/restartModule.ts`) restarts by the ONE path
  the person's "Restart module" takes (`restartModuleDesk().run`); never a second
  way to stop or start a module. Every rule is `src/shared/agentRestart.ts`
  (`restartRefusal`, `restartPaceRefusal`); the facts are the reload's (`ReloadSeen`,
  a `look` at every window showing it), so text and work mean the same in both.
- The person's rule per module (`agent_restart_rules.restart`: never, ask, yes;
  default ask; `over_work`) is written by `POST /host/agent-restart`, the page's
  alone. "Ask" is one host item in `kehikko.restarts` (`server/modules/agentRestarts.ts`,
  in `HOST_QUESTIONS`): only the person's answer restarts, and the asking
  conversation is told either way (`RESTARTS_NOTE`, `hostSay`).
- Paces and the second failure are read from `agent_restarts` (`frame.sqlite`); a
  `stuck` row is an item that needs the person. The mark on containers is the
  host's (`GET /host/agent-restarts`, taken off by `POST /host/agent-restarts/seen`).

## A module's footer (protocol 2.38.0)

- A module declares its footer (`kehikot.footer`) and the host draws it as one
  row at the container's bottom, in the header's look: `src/canvas/FooterBar.tsx`
  draws, `src/shared/footer.ts` holds every rule and is what to test. The module
  owns all the state; the page holds the latest list per module, nothing else.
  The greeting says `footer: true`; a module declares only then, and draws its
  own footer otherwise.
- A module that declared nothing or `[]` gets no row. A container folded to one
  row has no footer (its body is gone too); one folded to TWO rows keeps it.
- Folding goes to one row (the header) or two (header and footer), the same for
  every container: `foldRows` of Settings › Appearance (`src/shared/appearance.ts`),
  stamped on the placement by the page and never stored; drawn at
  `FOLDED_TWO_ROWS` (`foldedHeight` in `columns.ts`). With no footer drawn, two
  draws one (`foldDrawn`). The fold control (`FoldControl.tsx`) has no menu. The
  folded page stays hidden: no body, so `kehikot.visible` is false and
  `kehikot.covered` is nothing (`coversFor`); footer presses still go to its
  frame.
- Every field of a placement the grid has never heard of is carried through
  `fromGrid` (`shared/canvases.ts`), which `onLayoutChange` runs on every
  arrangement the grid reports, a fold's included. A field left out there is
  lost on the next fold or drag (that is how two rows fell back to one).
  Add a new placement field there too.
- A corner pulled to `FOLDED_TWO_ROWS` (more than one row's fold) is a two-row
  fold when the host draws the module's footer (`dragged(before, h, twoRows)`,
  `twoRowsFor` in `App.tsx`): `collapsed` and `foldRows: 2`, the wish kept. To `FOLDED_ROWS` it is a
  one-row fold; taller unfolds. With no footer, two rows is a plain height.
- What goes in which row is the protocol's rule (2.47.0, its
  `docs/footer.md`): the header is how the module is set up, the footer is
  what is going on now plus the actions on those readouts (`actsOn`). The
  host's own header items keep to it: the condition and activity dots are the
  one state it draws there, because a container folded to one row must still
  say whether its module is alive. The row is laid out by the protocol's
  `footerLayout` at the row's measured width: words at 300+, icons and no
  optional items under 300, every pressable item in one "⋯" (the header's own
  merged menu) under 220. Never a second row.
- Footer strings are text, as the header's: never markup, never a link, no URL
  opened; an icon is a `HEADER_ICONS` key. A level is said with a mark and a word,
  never colour alone.
- A press goes with `place: 'footer'` (`footerPressing`). `press_item` presses a
  footer item by id when the header has no item by that id, held to the header's
  three cases (`agentFooterRefusal`); the page posts footers beside headers on
  `/host/headers` and judges again (`orderedRef`). `read_canvas` lists footer
  items "in the footer".

- A run's `copy` / `open` (protocol 2.40.0) is carried out BY THE HOST in the
  person's click (`src/host/carry.ts`), started before anything is awaited, then
  the press is sent with `carried`. A relayed press has no user activation, so a
  module cannot do these itself from `onPress`. `open` goes only through
  `openExternal` (https only); `copy` is written as text/plain and text/html and
  never drawn. The greeting says `carries: ['copy', 'open']`. Never carry one out
  for an agent's press (the schema refuses `agents` on such a run).

## Focus mode: header and footer reveal on hover, and push

- When rows show is ONE choice for every container, `rows` of Settings ›
  Appearance (`src/shared/appearance.ts`, `src/shared/rows.ts`): `always` (the
  default), `hover` (what follows below), `click` or `longpress`. A choice a
  container stored before is ignored. A container whose rows hide carries
  `data-rows="hide"`, and every hiding rule in `index.css` is scoped to it —
  never to `.focus-mode` again.
- Reveal on click: ONE container is clicked at a time (`clickTo`, held in
  `Reveals.click`). A press inside a page is the page's own word when it
  speaks protocol 2.49.0 (`kehikot.pointer`, asked for with `pointer: true` in
  the greeting; `press`/`release` from `watcherFor` in `src/app/useFrames.ts`). For an older
  page it is read from where the keyboard went: the window's `blur` with that
  container's frame left active (and `focusin` on the frame), and, while the
  window stays blurred, the active element read every `FRAME_POLL_MS` — a
  press from one page into another blurs nothing here. A press on a
  container's own chrome is a `pointerdown` here and its end a `pointerup`;
  Escape (the host document's) or a press on nothing clears it; a menu or
  dialog is neither (`pressedAt`). One listener for the page (`watchClicks`,
  in `src/host/rowClicks.ts`), each event given its container's mode (`withMode`).
  `useRevealed(reveals, id, mode)` is what both the container and the frame
  read; an `over` module's `covers.by` says which.
- Reveal on long press (`longpress`): as click, but a press reveals only once
  held `LONG_PRESS_MS` (the timer in `Reveals`, or a page's `up` saying it was
  held that long); a plain press into it still takes the click from the others.
  An older page cannot say its presses, so there only the chrome can be held,
  and the option's line says so.
- On `hover` every container's header and footer are hidden. They reveal
  while the pointer is ANYWHERE over the container (its page, from the frames
  layer, or its own rows) and on focus within it — `src/host/reveal.ts`, debounced
  (`REVEAL_ENTER_MS`, `REVEAL_LEAVE_MS`) so the page moving under the pointer never
  hides what it revealed. Never an edge strip again.
- Revealed rows PUSH: they are in the column at height 0 and grow to a row, the
  body shrinks and the page (positioned from the body's measured rect) shrinks
  with it. Never `position: absolute` or an overlay for them (`index.css`; the
  rules are held by `test/reveal.test.ts`). `prefers-reduced-motion`: no
  transition. A folded or selected container keeps its header shown.
- The ONE exception: a module whose manifest says `reveal: 'over'` (protocol
  2.42.0 — the terminal-like modules). Its container carries
  `data-reveal="over"` and its hiding rows are `position: absolute` OVER the
  page (scoped to `[data-reveal='over']` only), so its frame is never resized by
  a hover — a resize there is a refit, a SIGWINCH and a full redraw, twice per
  hover. The page is told what the rows cover in `kehikot.covered`
  (`coveredBy`/`REVEAL_ROW_PX` in `host/reveal.ts`, `covers` on the framing,
  `Conversation.sendCovered`, kept and re-sent after a greeting) and moves its
  last line out from under them itself (`keepInView`). Never add host-side
  delays or padding for it, and never make a pushed module overlay.
- `dev/focus-reveal.drive.mjs` measures both in both engines on bee: the push
  for Alpha, and for Beta (`STANDIN_REVEAL=over`) no resize, a constant box and
  the last line above the footer.

## A module's icon, and Kehikot's own mark

- A module is drawn with ONE component wherever it is listed: `ModuleIcon`
  (`src/canvas/ModuleIcon.tsx`) — the modules menu, What's new, Updates,
  Settings, the Skills and Tools windows, a container's header, the layout
  picker, Storage. Never draw a module's icon another way.
- The icon is a KEY of the protocol's `MODULE_ICONS` (2.14.0): `lucide:<name>`
  (`LUCIDE_DRAWN`) or `brand:<slug>` (`BRAND_MARKS`, path data copied from
  Simple Icons 16.33.0, CC0, `currentColor`). Never a path or URL; nothing is
  fetched. A key the protocol adds needs its entry in one of those two, which
  a test holds. A brand mark is only for a module that fronts that tool.
- Which key: the module's manifest, then its installed copy's, then what it
  declared when it last answered (`known_modules.icon` in `frame.sqlite`, which
  holds only the module's own word, never the list's — `settle` in
  `server/projects/known.ts`), then `icon` in its `modules.json` entry
  (`moduleIconFor`, `src/shared/moduleIcon.ts`, resolved per presence in the
  sweep). Neither: the neutral frame with the name's initial. Each entry in
  `modules.json` has an icon, the same one its manifest declares, unique
  across the list (Flows, on My modules, is `lucide:workflow`).
- Kehikot itself — its row in What's new, the app in Updates, About, Settings,
  the introduction, and the id `kehikko` (its door, skills, data) — is drawn
  with `KehikkoMark`, the bar's frame. Never Sparkles, never a module icon.
- Beside its name the icon is decorative (`aria-hidden`); `alone` labels it
  with the name and gives it a tooltip. In a container's header it goes first
  under 240 pixels, so the row still fits at 200 and folded.

## A module's cover while its page is on its way

- Every cover draws the module's own icon moving its own way: `CoverIcon` (`src/canvas/CoverMotion.tsx`),
  one of six motions (`COVER_MOTIONS`) picked by `motionOf` (`src/host/coverMotion.ts`) from a hash of
  the icon key and the id — never a table of ids. The CSS is `src/waiting.css`.
- Only `transform` and `opacity` animate, no timer drives anything, and `prefers-reduced-motion` stills
  it all (`test/cover-motion.test.ts` reads the CSS). A stopped or failed module never moves.
- The line is the host's phase (`coverSentence`, `src/host/standing.ts`): "Connecting…" while the
  server answers and the page has not said `ready` (`connecting` on the cover); the module's own words win.
- The cover gives way to the page in one cross-fade (`useCoverLeaving`, `src/canvas/useCoverLeaving.ts`):
  the page is shown at once beneath it, and the cover goes on its own `animationend`; under reduced
  motion it is a cut. Never hold the page back for the fade.
- `dev/visual/waiting.shots.mjs` (`visual.yml`, `waiting-shots`) draws every motion and phase at 380,
  280 and 200, light and dark, and records the hand-over in WebKit.

## A module's settings (protocol 2.15.0)

- A module declares its settings (`declares.settings`) and is the ONLY writer
  of its files. The host draws one form per module
  (`src/canvas/ModuleSettings.tsx`; rules and words `src/shared/moduleSettings.ts`)
  and reads and changes values at the module's door (`settings.get` /
  `settings.set`, `SETTINGS_PATH`) through `server/modules/moduleSettings.ts`. Never
  write into `.kehikot/<module>/`; "Open the file" only reads it (in a module
  whose manifest says `opens: ['file']`, protocol 2.33.0 — one on the kehikko,
  else an answering one placed there for the press (`fileOpenerFor`); the host
  points the canvas at it as `kehikko` — else in a read-only dialog), and only
  a file inside that module's own folder.
- Reached from the gear in a container's header (220 px and wider, folded or
  not; under 220 it is "Settings…" in the module's "⋯", `settingsPlaceFor`),
  the Container menu's "Settings…" (every width) — the container's window — and
  the same window from "Settings…" on its row in Kehikko modules and from
  "Open <name>'s settings" where its choice is shown (`openModuleSettings`,
  heard in `useDialogs`). A module's settings have that one window. Every
  module on a kehikko has the gear and the Container row, settings or not: its window
  always has "Providers & Consumers" (see "Connections between modules").
- A change is the person's only through a PASS: minted by `Passes.issue` in
  the desk's `set`, reached only by `POST /host/module-settings/set`
  (`PAGE_ONLY`, with `/host/module-settings`, `/list` and `/file`), one
  module, key and project, 30 s, spent by the one answer at
  `GET /host/settings-pass`. Never mint one anywhere else.
- `module_settings` (`server/mcp/tools/moduleSettings.ts`) only reads. No MCP tool or program route
  of this host changes a setting: an agent changes a non-`personOnly` one at
  the module's own door.

## A kehikko's own skills (protocol 2.53.0)

- The person writes skills for one kehikko; every agent session placed on it
  loads them, whichever module runs it and whatever epic it is on. A kehikko is
  `(project, key)` — nothing else is shared between kehikot (a layout leaves no
  trace) — so they are kept in the project beside it:
  `.kehikot/host/skills/<key>/<name>/SKILL.md`, through `server/projects/kehikkoSkills.ts`
  only. The file is the SKILL.md a session loads (`kehikkoSkillText`).
- Writes are `POST /host/kehikko-skills` (`PAGE_ONLY`), from "skills for this
  kehikko…" in the kehikko menu (`src/canvas/KehikkoSkills.tsx`). Agents read
  them with `kehikko_skills` and nothing writes them over MCP. Never add a write
  tool.
- Delivery is the answer to `POST /host/place` (`kehikkoSkills`), read on every
  ask, so an edit reaches a module's next ask. The modules load them; the notes
  say them.

## A module's scope

- What a module's content belongs to (protocol 2.29.0): This computer, Project,
  Epic, Part or Kehikko. The module lists the scopes it can work at as `modes`,
  its default first. Every rule is in `src/shared/scope.ts` (`scopeOfContainer`,
  `scopeToKeep`, `scopeToTell`, `coveredForScope`); `src/canvas/Scope.tsx` only
  draws it (the Container menu's row icon, the settings window's control).
- The person picks among the module's own scopes, per container, in its settings
  window. The pick is `scope` on the placement, shared in `kehikot.json`, and
  written only when it is not the default (an older host's strict schema refuses
  the field). The module is told in `context.scope`. Agents read it in
  `read_canvas`; no MCP tool changes it. Never offer a scope the module does not
  list, and never add a second switch for it: a module's own "this epic / all
  epics" toggle is this setting.
- Neither the header row nor a modules-menu row has a scope chip: the scope is
  said where it is changed — the Container menu's "Scope:" row at every width,
  which opens the settings window, and that window's Scope control.

## A container shown large

- "Expand" (protocol 2.58.0, `view.expand`) shows one container over the canvas
  for a while: `host/expand.ts` holds the rules, `canvas/Expanded.tsx` draws the
  panel. It is page state only — never a placement, never written. Folding,
  removing, switching kehikko, Escape on the host's page, a press outside or
  "Shrink back" put it back.
- The iframe is never moved in the DOM: its framing is measured against the
  panel's body (`EXPANDED_BODY`) and raised (`raised` in `Frames.tsx`). Keep it
  that way, or a terminal session in the page is lost.
- A page may expand only its own container, only on the person's fresh press
  (`how.pressed`); putting back is always allowed.
- A fresh press from a frame (`view.expand`, `messages.say`) is `pressFreshFor`
  in `host/gesture.ts`: the browser's activation OR a press into that frame this
  page saw itself within `FRESH_PRESS_MS` (window blur with the frame active,
  the focus poll, a pointerdown on the container's chrome — `sawPress` on what
  `watchClicks` moves). A webview may give this document no activation from a
  press in a cross-origin frame, so never go back to activation alone. A
  module's `kehikot.pointer` is forgeable and never counts. The Container
  menu's "Expand" is the host's own press and asks no witness.

- A frame reaches the canvas's controls through `forwarded` (`host/forwarded.ts`), every control the
  canvas has, by name, at each call. Never go back to a hand-written list in `ModuleFrame.tsx`: a
  control left off it is answered as absent, which is how `view.expand` said "This canvas shows
  nothing large." on a canvas that shows one large.

## A container as a tile

- Every container can be a TILE: its header, then a small square (`TILE_COLUMNS` by `TILE_ROWS`,
  counts like `FOLDED_ROWS`). A state like a fold, personal like it, never at the same time as it:
  `tiled` on the placement (`placements.tiled`, `view.json`), written untiled to `kehikot.json`
  (`shared`). `w` and `wish` keep the size it is restored to; the grid draws it at `drawnWidth`
  and `fromGrid` keeps the stored `w`. One write, `tiledTo` in `shared/columns.ts`; `folded` folding
  or unfolding a tile takes the tile away. Add a new placement field to `fromGrid` as before.
- What is in the square is `host/tile.ts`: the module's own tile where its page draws one (it asks
  for `view:expand`; its page is shown in a box under the protocol's `TILE_BELOW`), else the host's
  (`canvas/Tile.tsx`): icon, name, the footer's `text` readouts (`tileReadouts`) and the Inbox
  state in words. Pressing the host's tile is Expand; the host's tile hides the page except while it
  is shown large (`tileHidesPage`).
- What the collapse button (^) does to an open container is Settings › Appearance's "The collapse
  button" (`collapse`: `fold` | `tile`, or `each`: per module). A tile's button restores it and a folded
  one's unfolds it whatever the setting says. Never a per-container choice, never in the bar.
- Agents: `fold_modules` takes `tile` beside `fold` and `unfold` (unfold restores a tile), marked
  on the button like a fold (`FoldNote.tile`, `FoldMark.tiled`). A module's `view.fold` unfold
  restores a tile too; `context.containers` says a tile is `folded`.

## An agent arranging its own kehikko

- Agents may add, show, fold, tile, resize and move containers on their own
  kehikko (`place_modules`, `fold_modules`, `arrange_modules` in `server/mcp/tools/`),
  each change undone with one press; removing a container stays the person's.
  `read_canvas` says each container's column, row, width and height.
- `arrange_modules` acts only on the conversation's own kehikko (`here.canvas`,
  what `my_place` names), only one a page has open, never while the person is
  dragging or resizing (`server/page/arranging.ts`, told by the page at
  `POST /host/arranging`, `PAGE_ONLY`), and at most `ARRANGE_PER_MINUTE` changes
  a minute per conversation.
- Its layout is the person's: `src/shared/arrange.ts` runs the grid's own
  `moveElement`/`compact` and `columns.ts`'s budget, so an agent's resize lands
  where a person's drag would. Never a second layout rule.
- The mark and Undo are the page's alone (`ArrangeMark` in `src/shared/arrange.ts`,
  `src/canvas/ArrangeMark.tsx`): the wake carries every container's place before
  and after, Undo restores the before exactly, and the mark goes the moment the
  kehikko is no longer as the agent left it. No server-side undo state.

## What a module may ask

- Every method is held to the capability the protocol files it under
  (`METHODS`): a module whose manifest does not list it in `declares.uses` is
  not answered. The rule is `hold` in `src/shared/grants.ts`, used by the server
  for what it answers (`Grants` in `server/answers/answers.ts`) and by the canvas for
  what it answers (`makeAsk` in `src/host/ask.ts`). A new method needs nothing
  here; a refusal is the method's `declined` outcome where it has one.
- A module that is live and calls a method it did not declare goes in
  `ANSWERED_UNDECLARED` (answered, one log line per call) until its manifest is
  fixed. Never widen the rule instead.

## Steps, and what a module provides (protocol 2.21.0)

- An epic's steps are the union of every module's `steps.json` (`server/projects/plans.ts`,
  read through `epicOf` in `server/projects/holdings.ts`, the one reader). Journeys'
  `journeys.json` is a fallback provider only while `.kehikot/journeys/steps.json`
  does not exist. Never read another module's file for steps.
- What a module provides and whether it loads skills into its agent sessions is
  its manifest's (`declares.provides`, `declares.agentSessions`), read by
  `src/shared/providers.ts`. The only modules read as saying it without saying it
  are Journeys (steps) and Claude (loads skills), and only while their manifests
  predate 2.21.0 (`BEFORE_2_21`). Never add another, and never route by id.
- A skill's `needs` are matched against the manifests on the kehikko
  (`missingNeeds` over `asRead`) in `modulesOn` (`server/agents/placeRoutes.ts`).
  Kehikko-bound skills go only to a session posted by a module that loads skills.

## Connections between modules

- How the modules on a kehikko affect each other is DERIVED from their manifests, never written
  by hand: `connectionsOf` in `src/shared/connections.ts` (pure; page, server and file share it).
  Kinds: passage, selection, location (A `*:set`, B `reacts`), address (A `address:open`, B
  `reacts: address`), steps (A provides steps, B `steps:read`), extension (A emits, B consumes),
  skill (B's skill `needs`, met by A), agent (B runs agent sessions, A has an MCP door), parts
  (Kehikot's bar pick → B `reacts: parts`; A `parts:set` → B drawn only), tracker and inbox
  (Kehikot as a node; drawn only). A connection is FROM what provides TO what takes it.
- The person switches one off, or chooses which providers a consumer takes a kind from (`off`,
  `only`), FOR ONE KEHIKKO. `delivered` is the one rule; every enforcement asks it, and an off
  connection is as if the provider were not on the kehikko — never an error for the module:
  - context fields: `receiverContext` (`src/host/connectionContext.ts`) gives that module a context
    of its own (`contextsFor` in `App.tsx` → `Frames`); everyone else gets the shared one;
  - extensions: `EventBus.holds`; addresses: `readersFor` before `handed` (no reader left → an
    offer); steps: `CanvasControls.withhold` (`stepsWithheld`) on the page's answers;
  - skills: `meetingSkill` in `modulesOn`; agents: `doorsHanded` in `POST /host/place`.
  A module's SERVER asking (`/host/server-ask`) is not on a kehikko and is not held back.
- Stored with the kehikko's arrangement: `connections` on a kehikko in `kehikot.json` (SHARED,
  travels; `PORTABLE_CANVAS_FIELDS`), and `canvases.connections` in `frame.sqlite` as the cache.
  Written only when not automatic, so an untouched kehikko is the same file; a host before this
  refuses a file that carries it ("field this host does not know (connections)") — accepted, as for
  `rows`.
- Only the person changes them: `POST /host/connections` (`PAGE_ONLY`), never the canvas PATCH and
  never an MCP tool. `read_canvas` lists each connection and whether it is on.
- Drawn in each module's settings window (the header gear, now on EVERY module): the "Providers &
  Consumers" tab (`src/canvas/Connections.tsx`), beside "Settings" when the module declared any;
  "See all on this kehikko" lists every module, searchable. Words, never colour alone: an off
  connection says "off" and its off sentence.

## A module's server asking (protocol 2.19.0)

- `POST /host/server-ask` (`SERVER_ASK_PATH`, `server/answers/serverAsk.ts`) answers a
  module's SERVER what its page would be answered — `SERVER_METHODS` only
  (`tracker.get`, `tracker.columns`, the traffic methods, and since 2.21.0
  `epics.list`, `epic.get`, `steps.list`, `parts.get`, `dispositions.get`) — so
  its MCP door reads with no page open. The protocol's `askHost` asks it.
- In this order, never another: the module is registered; the module at its
  REGISTERED origin vouches for the question's pass (`SERVER_PASS_PATH`, spent by
  the asking — never trust an origin from the question); `hold` against the
  manifest the last sweep read (a module that did not declare the capability gets
  nothing); the folder is a project here and not the unpicked home fallback.
  Then the page's own `answer()` in `answers.ts`, so the two cannot differ.
- It reads the stored reading: no tracker request a page's question would not
  make, and for refs fewer (an agent's rule, "Tracker sources"). Never add a write method to the list, and never let it answer a program
  the module did not vouch for.
- `tracker.get { epic, parts: true }`: the epic's refs and its parts' refs
  (`partRefsOf`, what `context.parts[].refs` carries) in one answer, through
  `Scope`'s `also`.

## A web address on the canvas

- `address.open` (protocol 2.16.0, capability `address:open`) hands a page to the open
  kehikko. All of it is `src/shared/address.ts` (pure; `test/address.test.ts` is its table):
  a container whose module says `reacts: ['address']` (the Browser) is a READER, and the
  address goes into `context.address` stamped with `by` (from the registration, never the
  frame) and `at`, answered `shown`. With no reader the person gets an OFFER
  (`AddressOffer`: open in their own browser, https only, or add a module that shows
  pages), answered `offered`; nothing leaves the canvas before a press. An agent's
  `open_address` is held tighter: a reader or `declined`, never an offer.
- The address lives in the page's memory by kehikko id. Never `kehikot.json`, the canvases
  database or `sessionStorage`: opening a page is a request made once.
- A placed Browser that is still starting counts as a reader. `noteReacts` reads what a
  module that is not answering is known to react to (`Presence.reactsKnown`: the last
  manifest it served, kept in `known_modules.reacts`, else `reacts` on its entry in
  `modules.json`), so the address waits in the context for its greeting instead of the
  person being told nothing shows pages. What a module says while answering wins.
  A new module that shows pages gets `reacts` on its official entry.
- A module's title and address are text, never markup or a link; do not widen the rule
  for a module that hands many.

## The order of the bar's pickers

- The project, epic and kehikko dropdowns each carry a two-part switch, "A–Z" and
  "Recent" (`src/canvas/SortSwitch.tsx`, made of the menu's own radio items so
  the keyboard reaches it and the menu stays open). Each picker keeps its own
  choice; defaults are epics A–Z (the host already lists them so), projects and
  kehikot Recent (they were in the order made). The rules are pure, in
  `src/shared/pickerOrder.ts`: never-visited after visited, A–Z among themselves;
  "All epics" and "no epic" are not in the ordered list and stay where they are.
- The choice is a row of `settings` in `frame.sqlite` (`{ picker: { epics: 'recent' } }`
  on `POST /host/settings`); visit times are rows of `visits` in the same file
  (`server/projects/pickerOrder.ts`, `POST /host/visits`, `PAGE_ONLY`). Never in browser
  storage, never in a project's `.kehikot/`. The page's copy is `src/host/pickerStore.ts`.
- A visit is recorded in ONE place: `App.tsx` asks `visitFor` of the place the page
  shows, so every way of arriving (picker, pinned place, Inbox Open, agent jump,
  Go back, a jump into another project) counts. Do not record one at a call site.

## The Inbox

- ONE record of what modules need, are doing and have said: `src/shared/inbox.ts`
  (pure, shared by the page and the server) and `server/inbox/inbox.ts` (the store, in
  `frame.sqlite`, per project id; never in the project). The module that shows
  the Inbox, the bar's count, the log and `read_canvas` / `read_inbox` all read
  it. Do not add a second set of items, a seen set in browser storage, or a
  derived-notice set: a transition is a row in `inbox_moves`, and what was told
  is what the record already holds.
- **The record is the host's; the display is a module's** (protocol 2.79.0).
  The panel, its rows and question cards, pop-ups, per-module dots and the Next
  jump are drawn by a module whose manifest declares `inbox:person`, placed on a
  kehikko by the person. It reads and acts through the page methods `inbox.read`,
  `inbox.log`, `inbox.act`, `inbox.answer`, `inbox.open`, `inbox.use`, answered
  by the page alone (`ANSWERED_BY_THE_VIEW` in `src/shared/division.ts`; `src/host/inboxDoor.ts`), held to
  the capability (`hold` via `makeAsk`), every act but reading and `seen` only on
  the person's fresh press in the frame (`actNeedsPress`), or `inbox.open` of the
  item the host's Next named within `INBOX_NEXT_MS`. None is a server method
  (the protocol's `serverAskSchema` refuses them) and no MCP tool reaches them
  (an agent's two narrow ways to clear are below, "An agent clearing"). The page
  tells such a module `kehikot.inbox` (`changed` on every new revision; `next`
  on the chord). The host sounds nothing and pops nothing up.
- The bar keeps only a small count (`src/canvas/InboxCount.tsx`; rules in
  `src/host/inboxBar.ts`): the Inbox module's icon, and with "Show notification
  colour and number" on (`inbox-count-colour` in `settings`, `server/inbox/inboxCount.ts`,
  only through `POST /host/settings` `{ inbox: { colour } }`) the number in the
  attention colour; off, the plain icon. Its label says the count either way.
  A press focuses the Inbox's container on this kehikko, else a popover offers
  "Add <name> to this kehikko" (a registered module declaring `inbox:person`,
  else the official list's entry with `role: "inbox"` — never by name), the top
  three items as text, the checkbox and the agent messages. The host names the
  module only from that data.
- An entry closes when its module takes it back, and `how` says why: `listed`
  (its latest whole list drops it), `unreported` (its new page — restart,
  update, reload — sent no list within `REREPORT_GRACE_MS` of its greeting;
  `greeted` in `useInbox`; the grace begins when its server answers), `gone`
  (`retire`: module not installed, or its kehikko or space no longer in the
  project, and a list naming a gone place is not held; or taken off the project's
  last kehikko that had it, `unplaced`).
  **Never because its module is not running or not answering**: work outlives
  a server. `silent` is only in old records; nothing writes it.
- A module that is not running has its open items marked when they are READ
  (protocol 2.113.0): `quiet` from `ModuleQuiet` (`server/inbox/moduleQuiet.ts`:
  in memory, past `QUIET_GRACE_MS`, never before a first look nor while the host
  starts, updates or restarts it) and `heard` from `inbox_heard` (per project and
  module, in `frame.sqlite`; a tracker notice's is the project's last whole
  reading). Neither is stored on an entry; host lists and offers are never quiet.
  A turn of quiet moves each holding project's revision (`quietChanged`); an
  unchanged list moves it at most once in `HEARD_SAID_MS`. A quiet item counts,
  makes no sound, comes after the live ones of its priority (`byPressing`), can
  be dismissed even while `working` (`isDismissable`), and lights no "working"
  dot on a space.
- Every go from the Inbox (`goToEntry`: a row, Next, an offer) moves at once and leaves
  the jump's ONE Go back mark (`goMark` in `src/shared/jump.ts`; `origin`/`leaveMark` in
  `useProjectSwitch`): back to where THAT go began, the older mark dropped. An agent's
  jumps in a row keep the first way back. Landing where the person is leaves none; their
  own move takes it away. A go that stopped short says why in the mark. No second mark.
- The host's own lists (`isHostModule`: `kehikko`, `kehikko.*`) are never closed
  for having no container.
- The page posts a module's whole list (`/host/inbox/report`), a legacy notice
  (`/host/inbox/notice`), the person's acts (`/host/inbox/act`: seen,
  dismiss, forget), their "Use inbox" switch (`/host/inbox/use`) and their
  answer to an item's question (`/host/inbox/answer`). All six POSTs are
  `pageOnly` in `INBOX_ROUTES` (`server/inbox/inboxRoutes.ts`) — a new write here
  gets the same. No MCP tool may see, forget, mute or answer, and none may
  dismiss but in the two ways of the next bullet.
- **An agent clearing** (`server/inbox/clearing.ts`, words and rules in
  `src/shared/clearing.ts`), approved by the person, exactly two ways and no
  other:
  1. `close_my_items { ids?, why? }` puts away (dismisses) only open items its
     OWN conversation raised: the entry's `session` is the conversation the
     call's place token resolves to (`Here`, `via: 'token'`, its record's
     `conversation`), its module the token's module, in the token's project —
     never a name the call sends, never the host's own (`isHostEntry`), never
     another conversation's or project's. Each gets an `inbox_moves` row with
     `act = 'closed by its conversation'` (`Inbox.clearFor`), Earlier shows it
     with who (`LogRow.kind: 'cleared'`), and the host's own item
     `closed:<n>` carries Undo.
  2. `propose_clearing { ids (≤50 keys "<module>/<id>"), why (≤200) }` clears
     nothing: the host files ONE item of its own, `proposal:<n>` in
     `kehikko.clearing` (`HOST_QUESTIONS`, `answer`), naming the proposing
     conversation and listing the items, Clear them / Keep them. Only the
     person's fresh press (`POST /host/inbox/answer`, `hostAnswer`) clears,
     with `act = 'cleared on a proposal'`, and only items still in the state
     and `entered` they were proposed in (one that needs the person again is
     left, and they are told); dismissing the proposal declines it. One open
     proposal per conversation, 5 per project an hour; keys naming nothing,
     another project's, closed, put away or the host's own are refused in words.
  Undo for both is `inbox.undo` on the host's `closed:<n>` / `cleared:<n>`
  item (`HOST_QUESTIONS`, `undo`; `clearingAfter`) → `POST
  /host/inbox/clearing/undo` (`pageOnly`, `pressed: true`), which shows again
  what is still put away as cleared (`act = 'brought back'`). The record is
  `inbox_clearings` in `frame.sqlite` (outlives a restart, `restate`); an
  agent's `why` is text (`plainText`), never markup. Never add a third way.
- An `attention` item may ask a question (protocol 2.55.0, `question`): kept as
  `Entry.question` only when `to.module` is the reporting module's own, or the
  reporter declares `messages:as-person` (`heldQuestion`); else dropped and the
  item kept. The Inbox module shows it whole, its choices as buttons and a reply
  field, and answers with `inbox.answer`. An answer goes only on the person's
  fresh press (in the frame, read when the request arrives; `pressed: true`, the
  server refuses without it) and is sent through the messages store to the ONE
  session `question.to` names, as the person's (`from: { module: HOST_ID, name:
  INBOX_VIA, person: true }`, `replyTo` or else `answers`). The entry is marked
  `answered` against its `entered` (and an `inbox_moves` row with `act =
  'answered'`, which `moves()` leaves out); it closes when its module withdraws it.
- "Use inbox" is the person's switch per module id, machine-wide (not per
  project or kehikko): `inbox_muted` in `frame.sqlite`, `Inbox.use`; the rules
  and words are `src/host/inboxUse.ts`. Off KEEPS recording — the module's
  reports still land in `inbox_items`/`inbox_moves`, so turning it back on
  shows what it says now — and the page leaves it out of what it draws:
  `useInbox`'s `open`, `live` and `others` (so no row, count or Next, and
  `inbox.read` leaves it out); its log rows and Earlier count are left out
  by the server. A switch moves every project's revision so every page
  re-reads. Never silent: a "Use inbox" checkbox row in the Container menu
  (`inbox` in `FRAME_ENTRIES`, for a module that declares `activity:report` or
  `events:emit`, or is muted), and in the Inbox module "Stop showing <name> here"
  on a row (`mutable`) and "N modules muted" with Show again (`inbox.read`'s
  `muted`, `inbox.use`). `read_inbox` and `read_canvas` still list a muted
  module's lines, marked "(muted by the person)". What the host wrote
  (`isHostEntry`) is not muted here; it has its own settings.
- An entry is the host's word only when its stored `origin` is `host`, which only
  this process's own call sets (`inbox.report(…, { origin: 'host' })`, `inbox.notice(…,
  'host')`, for `HOST_LISTS` alone). Never trust an id, a prefix, an item id or words,
  and pass `origin` on from no route. What the host answers itself is the exact
  `HOST_QUESTIONS` table. `kehikko` and `kehikko.*` in any spelling (`isReservedId`)
  are refused to a module wherever an id comes in. All in `src/shared/hostIds.ts`.
- The host names no module and no vendor: the by-line is the module's registered
  name, the label is its claim. Never colour alone; no standing rows.
- A module's named event (protocol 2.31.0, `events` in its manifest, `event` on an
  item) is a case of a state, never a kind of its own: `applyList` keeps it as
  `named` only when the manifest declares it for the item's state. Its sound is
  the Inbox module's to sound: the host holds no sound table and plays none. The host keeps no table of event
  ids: the module picks ("Answer", formerly `research`, is still read).
- **The same item** is one (project, module, item id) in one `state` since one
  `entered` (the module's `since`): `sameItem` in `src/canvas/useInbox.ts`. A
  re-report of it is never news — seen stays seen — through
  a re-send, a close and return, a module restart, a page reload and a host
  restart. Only a new state or a new `since` is news. The host trusts `since`;
  a module that re-stamps it on every re-send makes each one news (Claude and
  Codex did, before 1.13.0 and 0.5.0). Do not add a host-side rule that guesses
  around `since`.
- Open (`inbox.open`, the chord) sees a `done` item and, once the host is
  at its place with the module's container on the kehikko, tells the module
  which item (`kehikot.opened`, protocol 2.35.0: `arrived` in `useGoToPlace`,
  `Conversation.sendOpened`). `attention` still ends only by the module's word;
  the message is how a module learns the person came for it.
- A line of Kehikot's own that waits for the person (Move it, Clear them) is never pressed by an agent. The door says
  where it is (`buttonWhere` in `src/shared/inboxLine.ts`), and `jump` with `inbox: { module, id }`
  (`server/mcp/tools/jumpInbox.ts`) opens the person's Inbox at it, buttons lit, by the same `next` Next sends
  (`src/app/inboxGo.ts`). The Inbox module's `HOST_ANSWERS` must list every list `HOST_QUESTIONS` answers with
  `answer`, or that line shows no buttons at all (Jalez/kehikko#743).
- Next that needs me is `Alt+Shift+N` (`src/app/useInboxWiring.ts`). Do not take that chord. The host
  keeps it, and so does the window event `kehikot:next` (`src/host/nextEvent.ts`, the desktop shell's menu
  item): with an Inbox module on the kehikko it focuses it and sends it
  `kehikot.inbox` `next`; without one it opens the count's popover (`chordGoes`).
  Next goes through EVERY project in one order (`nextOf`, `needingAcross`: urgent, then longest
  waiting; the open project first only where two press alike). An item across projects is its
  `foundKey` (project, module, id): never `rowKey` alone, which two projects may share. The told item
  a page may open without a press is held to that key. A walk keeps its order through the projects it
  opens (`walkFirst`). A page built before `next.project` (2.112.0, `readsNextProject`) is not told
  another project's item; the host goes there itself.
- An item's place is in names (`placePieces`, `placeSplit`): another project's are that project's own
  (`namerOf` with `useInboxNames`), and what has no name is left out, never an id. Its by-line is `byName`.
  What the Inbox module is told of other projects is keyed on their records' revisions, not on counts.
- Tracker notices are the host's own items (`kehikko.trackers`, by-line "Tracker", never "… says" — `byLine`):
  `server/inbox/trackerNotices.ts` compares each landed tracker reading with the facts
  it last saw (`tracker_seen` in `frame.sqlite`, per project; the first reading
  is silent) and reports ONE item per ref through `Inbox.report`. The rules and
  words are `src/shared/trackerNotices.ts`; the setting is `tracker-notices` in
  `settings`, changed only through `POST /host/settings` (`{ notices }`). Whether
  the person put an item away is read from the Inbox's record, never kept twice.
- Pressing a tracker notice leads to the change (`planNotice` in `src/host/goToPlace.ts`): a
  kehikko of the project where a module REACTS to what is picked (`reacts` includes `selection`,
  by manifest — never by a module's name), this one first; its epic when one names the ref; then
  the ref is picked as the project's selection (the host's pick: nobody is its setter). With no
  such kehikko the item's page goes through the address rules (`showLinkRef` in `src/app/useCanvasControls.ts`,
  `handed`): a module on the kehikko that shows pages, else the offer (the person's browser,
  https only, or add a module that shows pages). Where the item is — forge, project path, number,
  URL — is kept on its `tracker_seen` row (`NoticeLink`) and read by the page at
  `GET /host/inbox/link`; never a column of `inbox_items`.
- A notice's label says which change and whose ("!4454 by Mona · review requested from you");
  its place, when no epic names it, is the project's name. A review or changes asked of the
  person need them only while still true (`stillTrue`), and also end when the item drops out of a
  reading that did read its repository (merged, closed, no longer asked).
- Entries about the whole project (`aboutProject`: no kehikko, no epic) are handed to the Inbox
  module as `project`, and one with no place said is at "This project" (`PROJECT_GROUP`). They
  belong to the project; never word them as a fault. How rows and choices are drawn is the module's.
- The host plays no chime and keeps no sound settings (an older page's `{ chime }` in a settings patch is ignored).
- The Inbox is the only place a line goes. A module that still emits a legacy
  `kehikot.notifications@1` line (`events.emit`) lands in it through
  `/host/inbox/notice`; nothing forwards a line to a module, and no old module
  file is imported.
- A module the official list retires (`retired` in `modules.json`, read with the
  list: `server/modules/officialSource.ts`, noted by `server/modules/retired.ts`) is never offered for
  install, and where it is still registered — whatever its directory — its presence
  carries `retired` and the modules menu draws a "Deprecated" badge whose tooltip is
  "Replaced by <successor>." (`replacedBy` in the entry) or the entry's `says`. Nothing is
  removed automatically: a person installed it or registered their own checkout, and
  containers may hold it. Every registered module has an Uninstall (`POST /host/uninstall`,
  in `PAGE_ONLY`; `uninstall` in `server/modules/uninstall.ts`): off every kehikko, stopped, registration deleted,
  and the copy under `installed/<id>/` deleted; a person's own checkout (`presence.own`) is
  only unregistered, its folder kept. Nothing under a project's `.kehikot/<module>/` is ever
  touched. "remove" on a row stays "off this kehikko". The host names no module: ids and
  words come from the list. Retiring is published by merging `modules.json` to `main`.
- Where an item of the host's own stands (the retired offer, the agent setup's trouble) is
  read from the Inbox (`Inbox.openIn`), never from a set in memory: nothing but the host's own
  list closes it, so a project a previous run put it in must be found again.
- A registration from before the rename is copied out of the old home once per id
  (`copyFormerHome` in `server/projects/formerName.ts`; its record is in the registry): what a
  person uninstalled is never registered again by a start.

## Tracker sources

- The person decides when the trackers are read (`reading` in trackers.json,
  `trackerModeOf`): on the schedule (`every`, the default: its tick and the
  person's press, nothing in between), `manual` (only the person's Refresh all,
  `POST /host/tracker/refresh`, `PAGE_ONLY`, and Check), or `off` (nothing, a
  press included). Every read of the reading starts in `Trackers.refresh` behind
  `refusal(root, by)`; a new read path goes through it, never around it. No
  question starts a read, in any mode: not a module's `tracker.get` or
  `tracker.refresh`, an agent's `read_tracker`, a first look or an edit of the
  sources (but for the two below). A ref not read yet, or a detail, is answered `pending` (detail absent)
  and kept among the asked, so the next allowed read reads it. A project nobody
  has read is read by the tick `FIRST_LOOK_MS` after somebody first looks.
- Two questions are the exception, out of ONE budget. The item somebody has open: a module's `tracker.get`
  for the detail of exactly ONE ref reads that ref now (`Trackers.#look`,
  `ReadBy 'looking'`) in any mode but off — at most once per ref per
  `LOOK_REF_MS`, `LOOK_CAP` per `LOOK_WINDOW_MS` across projects, once per
  version of a detail, never when a running read covers it. Modules ask again
  whenever the reading moves; those limits are what keep that from looping.
  And the item an agent names alone: `read_tracker` with exactly ONE ref and `text: true`,
  only while the reading does not hold its text (`Trackers.readOne`, the person's decision,
  2026-11-30): the same `#look`, the same limits, no budget of its own, and only an item of the
  project's OWN sources (the next rule), waited for at most `READ_ONE_MS`, and the answer says whether it was read, is still being read or was
  limited (`readOneSaid`). Several refs, a summary, an epic, the whole project and `new: true`
  never start a read. Never widen it to lists, epics, or an agent's second ref.
- A ref an AGENT names leads only to reads of the project's OWN sources (`Trackers.own`: remotes and
  the file, listed or not, an `owner/prefix*`'s repositories, nothing turned off), now and at every
  later read (the person's decision, 2026-11-30); never of a repository that only the ref names. The
  one rule is `Asker` in `server/trackers/reading.ts`: what an agent's question has kept is
  `agentAsked`/`agentDetailed` in the reading, apart from `asked`, judged again at each read (a source
  removed since is not read), and names no source (`naming` in `#read`). Another repository's ref is
  answered from what is held, `pending` only while a space or a module names it too, else refused in
  words and kept nowhere. Held to it: the door (`AgentTrackers`: a tool cannot `get` without an
  `Asker`) and a module's SERVER naming refs (`/host/server-ask`), which cannot say who named them.
  Not held to it, so any repository: a space's refs, whoever asks the space, and a module's PAGE
  (the person's typed or picked ref). A reading from before this does not say who named a ref: all of
  it is held to the agent's rule until a module's page names the ref again; its rows stay answered.
- `read_tracker { new: true }` (`server/mcp/tools/trackerNew.ts`) is what is new for ONE
  conversation in the reading as held: `server/trackers/newItems.ts` numbers the versions it has
  held (`tracker_moves`) and what each conversation was told (`tracker_asks`), both in
  `frame.sqlite`, never in the project. Compare numbers, never "updated since you asked": a reading
  is behind, and a late one would be lost. What is cut for length is not told. `text: true`
  (`trackerText.ts`) is the held detail as prefixed lines: `Trackers.get` with `'agent'` is never
  `#look`'s exception, and the one read it may start is `readOne`, above.
- A reading is held in memory and kept on its shelf, `<host folder>/tracker-reading/`
  (`server/trackers/shelf.ts`): `reading.json` (everything but the rows) and the rows in
  `rows.<repository>.<n>.json`, `BUCKETS` files per repository by row identity. Never one big
  file again, never a row's `detail` on disk, never a synchronous read or write of it but the
  way out (`writeNow`, from `flushWrites`; `test/tracker-shelf.test.ts` guards both). It loads
  off the loop on the first question (`Trackers.ready`; every read waits for it), and a write
  (`ShelfWriter.write`, held back by `READING_SAVE_MS`) writes only the files that changed apart
  from their times. The old single `tracker-reading.json` is read once into it and left.
- A reading holds at most `TRACKER_ROWS`; the rows somebody names are kept first
  (`keptRows`). A ref read by name and then cut would be read again on every
  question (#384).
- A scheduled read costs what changed, not the size of the project. Each source
  is probed first (`Adapter.changed`: a conditional request for its newest
  updated item, 304 when nothing moved, free of GitHub's limit); its ETag is kept
  (`Probe.keep`) only once the read after it landed cleanly. Nothing moved: no
  listing. Otherwise a listing of only what changed since the last clean one
  (the default `reads`: open and `CLOSED_DEFAULT` days of closed, `since` on).
  A held ref is not read again by name on the schedule unless it is an open
  change whose CI is still running (`checking`) — a check finishing moves no
  `updatedAt` — and an old closed item is read once. Whole reads: the first, a
  changed `reads`, once per `WHOLE_EVERY_MS`, and the person's Refresh all
  (`ReadBy 'press'`, which also reads every named ref). Never add a read on the
  schedule that does not go through the probe; `test/tracker-incremental.test.ts`
  counts the processes an idle canvas starts.
- A project's sources are its git remotes plus `<project>/.kehikot/host/trackers.json`.
  The ONE writer of that file is `editTrackers` in `server/trackers/edit.ts`
  (one edit per call, whole file kept, no change → no write); the page reaches it
  at `POST /host/trackers` (`PAGE_ONLY`) and agents through `set_tracker_source`.
  Never hand-write the file from another code path.
- An owner's every repository (`owner/*`, `owner/prefix*`, GitHub only) is one source, kept in
  `trackers.json` under `owners` (its own key: an older host strips it, and would call the whole
  file broken over such a `repo` in `sources`), read by search (`githubWide.ts`) and never asked
  per repository: one probe, one listing when it moved, named refs of many repositories in one
  query. A prefix's whole listing asks the owner's repositories (`reposOf`) and searches them by
  name (`repo:`), never the owner filtered afterwards: the rest would spend the search's 1000.
  A listing of what changed is the owner's, filtered, so a new repository shows. Which source a row or a ref is read by is `rowKeys` / `refAt` / `holds` in `sources.ts`;
  never `sourceKey(row)`, which is its repository. A repository that is a source itself, or off,
  is left out of it (`wide.except`). It is never a default, and unlike a file's other sources it
  can be turned off as well as removed.
- `off: true` on a `sources` entry means "do not read this repository even though a
  remote names it"; `sourcesOf` skips it everywhere (remote, entry, named ref).
  Older hosts strip the key and read the repository: additive, not breaking.
- The words a person is told about a source (`rolesOf`, `readSaid`) live in
  `src/shared/trackerSources.ts`, shared by Settings and the MCP tools.
- The bar's Trackers menu (`src/canvas/TrackerReading.tsx`) only says what was
  read: the time, Refresh all, a line per source with Try again / Change limit,
  and "Tracker settings…". Every control — sources, reads, schedule, remotes,
  tracker news — is Project settings › Trackers, and the GitHub share (one
  per machine) is Settings › This computer › Trackers
  (`src/canvas/TrackerSettings.tsx`); a link to one is `openSettings` with a
  `SETTINGS_TARGETS.tracker*` entry. Do not put a control back in the menu.
- An issue's linked branches (`branches`, protocol 2.19.0) come with the reads
  already made, never a request per issue: GitHub's `linkedBranches` in the same
  GraphQL query (asked again without it, and believed `SCOPE_RECHECK_MS`, on a
  GitHub Enterprise Server without the field); GitLab's related branches
  (`<iid>-…`, `relatedBranches`) from one listing of the source's branch names per
  whole read (`BRANCH_PAGES`), kept in the reading and applied wherever a row was
  read (`withBranches`). Absent means not read, `[]` read and none.

## Pinned places

- A place is what the bar's breadcrumb shows: project, kehikko, epic (or All
  epics) and picked parts. The person pins one with the Pin button after the
  breadcrumb (or `Alt+Shift+P`) and goes back from the Pinned menu beside it.
  Rules and words: `src/shared/pinnedPlaces.ts`; the menu and button:
  `src/canvas/PinnedPlaces.tsx`; the store: `server/projects/pinnedPlaces.ts`, the
  `pinned_places` table in `frame.sqlite` (pins span projects, never in one).
- Picking a pin goes by `goPlace` in `src/app/useProjectSwitch.ts` — the path the pickers, an
  agent's `jump` and Go back share. Never a second navigator.
- A pin whose project, kehikko, epic or every part is gone is greyed with the
  reason and can still be unpinned; some parts gone keeps the rest and says so
  (`resolvePin`). The row is never rewritten for it.
- `POST /host/pinned-places` (pin, unpin, order) is in `PAGE_ONLY`. `my_place`
  lists the pins read-only; no MCP tool pins or unpins.
- On the bar the word "Pinned" goes under 900 px; the menu's icon and the Pin
  button stay at every width (`dev/header-fit.drive.mjs` measures it on bee).

## The storage overview
- What every module's data takes in every project, and Kehikot's machine data:
  measured by `server/projects/storage.ts` (async, never at startup, a time and entry
  budget, symlinks counted and never followed, cached 30 s); shapes and words in
  `src/shared/storage.ts`, shared by the page (`src/canvas/Storage.tsx`, "storage…"
  in the projects menu) and the door's read-only `storage` tool. The route is
  `POST /host/storage`, in `PAGE_ONLY`.
- Read-only. Never add a delete here: clearing data is the module's own job. A
  module offers its own storage view with a header `switch`/`go` option whose
  id is `storage` (`storageViewOf`); the view links to it.

## Release notes

- The version beside "Kehikot" is the app's (`update_status.current`) inside
  the desktop app and "host <version>" anywhere else (`versionShown` in
  `src/host/releaseNotes.ts`). It is the first thing the strip hides.
- Notes are read by `server/git/releaseNotes.ts` (`/host/release-notes`,
  `/host/releases`), only for repositories the host knows: the app's, the
  official list's, and registered modules' own remotes. Never widen that to a
  repository the page names.
- EVERY read of GitHub's API goes through the one gateway, `server/git/github.ts`:
  the person's `gh` first whenever it is logged in (5000 an hour), otherwise
  anonymously within a budget of 30 calls an hour (kept on disk, so a restart
  does not forget it), with `If-None-Match` (a 304 is free and given back) and
  the last good answers kept in `github-cache.json` (`githubCacheFile`). Short
  of budget the less important wait (`PRIORITY`: the app's releases, installed
  modules' notes, works-with, the rest; each keeps `RESERVE` calls for those
  above) and answer `waiting`: "will be read in a moment", never dropped. A new
  caller of api.github.com uses the gateway; `raw.githubusercontent.com` goes
  through `raw` (counted, outside the API's allowance). Reads are lazy: nothing
  asks at start but the daily app-tag mapping; a list is read when a picker,
  the app's releases or What's new opens.
- An empty list is a claim: "No releases are published yet" only when GitHub
  answered 200 with `[]`. For the app's own repository a 404, an error, a
  limit, a wait or a non-list says "Couldn't read Kehikot's releases from
  GitHub (…); try again in a moment." with a Retry, and the last good list is
  shown marked `old`. Empty and failed answers are held ~1 minute
  (`MISSING_MS`, `FAILED_MS`), a good one `FRESH_MS`.
- Notes are untrusted text: drawn only through `src/shared/markdown.ts` and
  `Markdown` in `src/canvas/ReleaseNotes.tsx`, never as HTML; links are
  `https:` only and open through `openExternal` (the desktop shell hands a
  new-window request to the default browser).

## What's new

- A viewer of release notes: Kehikot and every installed module, each at its
  installed release (`src/canvas/WhatsNew.tsx`, rules in
  `src/shared/whatsNew.ts`). It opens only when asked — Help, Settings ›
  About, the Updates menu, a module's notes, an Inbox mention
  (`openWhatsNew`). `GET /host/whats-new` lists the installed copies (no
  network); there is no POST.
- Nothing is kept about what the person read, and nothing tells of an update
  by itself: the person asked for the header's "What's new" out, and its
  notice, record, announcement and "Show What's new after updates" switch went
  with it. The old `whats-new` row of `settings` in `frame.sqlite` is deleted on
  start (`forgetWhatsNew`). Update news is the modules menu's: "Updated" on a
  module that moved, a border on one that can. Do not bring a notice back.
- A module the server is still updating (`updating`) is a "Preparing…" row
  while the dialog is open, filled in on `pokeWhatsNew` or the host's news of
  that update's steps, that module's copy alone read again.
- Notes are drawn by `ReleaseSections` (`ReleaseNotes.tsx`), the same
  Markdown-only drawing; a failure that hit every release is said once.

## You're mentioned in What's new

- When the notes of a release the person has (each installed module's release
  and Kehikot's, plus the app version the desktop app is downloading — asked
  again on every read and restart) mention their GitHub login as
  `@login` (any case, whole handle), the Inbox says so once: the host's own list
  `kehikko.whatsnew` (by-line "Kehikot"), one `done` item per release and handle
  (`mentionId`). Rules and words: `src/shared/whatsNewMentions.ts`; the store side:
  `server/inbox/whatsNewMentions.ts`. "Told" is the Inbox's record (`Inbox.holds`, any
  project, open or closed) — never a second set, never browser storage.
- The page names releases (`POST /host/whats-new/mentions`, `PAGE_ONLY`); the
  server resolves each to the app's repository or an installed module's release
  repository, never one the page names, and reads notes through `releaseNotes`.
- The login: `server/trackers/forgeLogins.ts`, `forge_logins` in `frame.sqlite`, per
  `tracker|host`. Tracker reads feed it (`learned`); otherwise asked once through
  `Trackers.me` (the adapters' `gh api user` / `glab api user`), used for
  `FRESH_MS`, a failure not retried within `RETRY_MS`. Never read a credential.
- Pressing the item opens What's new at that release (`openWhatsNew(at)`), the
  handle in a `<mark>` (`markedPieces`), text only. Handles are never linked.
- In the open project, only this list is news on a read (`refresh` in `useInbox`),
  so a mention is news like a module's item. The other host lists
  (tracker notices, settings) stay quiet there: do not widen it.

## A conversation's place (protocol 2.4.0)

- A conversation's place is what a RECORD says, never what is on screen and
  never a folder taken as a stand-in. Two records, one owner each: the module
  that started a conversation keeps its records (Claude's `places.json`) and
  issues a token (`POST /host/place`); the host keeps only token → issuing
  module + project id (`door_tokens`) and asks the module every time
  (`RECORDED_PLACE_PATH`, `server/agents/placeRoutes.ts`). An MCP session with no token
  is recorded by the host (`door_sessions`) only by `set_my_place` or the
  person's press on the Inbox ask. Never add a third place that keeps a place.
- A session its module placed is MOVED by that module, asked by the host with
  `conversations.finder`'s `bring` (compare-and-set; `server/agents/refile.ts`,
  rules and words in `src/shared/refile.ts`, #817). Three may ask: the session
  itself (`set_my_place`, anywhere in its project), a parent space's conversation
  (`move_session`, from and to strictly below its space) and the person ("Move to
  space…" in the Container menu, `POST /host/sessions/move`, `PAGE_ONLY`). Never
  into another project, only under a space the project has. The host's own
  `agent_starts.space` follows (`refiledStarts`); Inbox items and parent
  wakes follow the module's re-report. Every refusal says the three ways
  (`REFILE_WAYS`).
- The token travels as `?kehikot-place=` on every Kehikot door URL, in a 0600
  per-session `--mcp-config` the Claude module writes. It is a pointer, not a
  credential.
- `POST /host/place` answers `modules` beside `doors`: every container on the
  token's kehikko (name, the module's one line, its door's name, the skills that
  work there — `modulesOn`). It is what a session is told of its kehikko at its
  start and, asked again with the same token, how the module hears that the
  kehikko changed. Additive: a module that does not read it gets the doors as before.
- `server/mcp/mcp.ts` answers from `door.here` when there is one; a tool that used
  the person's view instead says so every time (`UNPLACED_LINE`). `my_place`
  with no record says so and how a record is made; what is on screen is said
  only as information, labelled NOT its place.
- The person is NEVER asked which space a conversation is for. A connection
  with no readable record is settled on its first tool call (`settle` in
  `server/agents/placeRoutes.ts`, `settledPlace` in `server/messages/doorPlaces.ts`): the
  token's project or the one on screen, its top-level space only when the project has
  exactly one, else the whole project. That answer says so and names
  `set_my_place`. A module that does not answer about its token is answered
  for by what it said last. The old `place-ask:` Inbox items are taken out of
  the record on start (`Inbox.forgetAll`).

## A module's Claude Code skills

- A module offers skills in `declares.skills` (protocol 2.5.0) and serves each
  SKILL.md at `skillPath(name)`. The PERSON installs, updates or removes them
  in the Skills window (`src/canvas/Skills.tsx`, a "Skills…" row in the Container
  menu beside Tools); `server/agents/skills.ts` does the work into
  `claudeSkillsDir()` (`~/.claude/skills`, beside `CLAUDE_CONFIG`).
- `syncSkill` is the one writer, and holds every rule: never overwrite or
  remove an edited install (`MARKER` sha256), never take a name that is not
  this module's Kehikot install. A later sync goes through it too.
- The text is fetched from the registration's origin, never from a request;
  a press carries the sha256 of the text the person was shown and is refused
  if the module's text changed. `POST /host/skills` is in `PAGE_ONLY`, and no
  MCP tool installs or removes a skill.
- A module no longer registered takes its skills with it: the Settings sync
  (`tidySkills` in `server/agents/agentSync.ts`) removes, through `syncSkill`, each
  untouched install whose marker names it — whatever the settings say — and
  leaves an edited one, said once (`skill_left`). Nothing is tidied when the
  registry folder could not be read (`unreadable`), and a registration file the
  host would not use still counts as registered. Only THIS host's installs: the
  marker records the writer's resolved registry (`thisRegistry`), and a marker
  without one (written before) is tidied only by a host on the machine's own
  registry (`isMachineRegistry`), so a scratch or dev host never removes them.

## Kehikot's own skills

- The host offers skills of its own, beside the modules': each is
  `skills/<name>/SKILL.md` in this repository, imported as text, listed in
  `OWN_SKILLS` (`src/shared/skills.ts`) and served at `skillPath(name)` on this
  host's origin (`server/agents/ownSkills.ts`). The first is `/kehikot-module`, which
  builds a module with the person from the guide in the protocol repository
  (`docs/building-a-module.md`) and `Jalez/kehikko-module-template`.
- They are the host's row in the Settings sync (`seenOf`, under `HOST_ID`) and
  in the Skills window (`skillDesk`'s lookup), so they install, update and stay
  untouched when edited through `syncSkill`, like any module's. Settings ›
  Skills shows them as "Kehikot's own skills". `withHost` keeps the host in the
  registry the sync tidies against: never removed as a gone module's.
- Their text names no origin, so a development host and the app keep one
  install between them. A new one is a folder under `skills/` and an entry in
  `OWN_SKILLS`; `test/own-skills.test.ts` holds what each must say.
- `/kehikko-spaces` is the ONE skill for getting spaces in shape: split, make a
  roadmap of existing sub-spaces (restructure, order, link — host tools only, no
  module needed), move/rename/nest, adopt items no space holds. It replaced
  `/kehikko-structure-spaces`, `/kehikko-reorganize-spaces` and `/kehikko-adopt`,
  which stay as user-only aliases that run it (`REPLACED_SKILLS`). **Remove the
  three aliases, their folders and `REPLACED_SKILLS` in the next minor release
  after the one that ships `/kehikko-spaces`.** Name `/kehikko-spaces` in new
  words, never an old name.

## Settings: a module that is not running

- The sync connects a stopped module from the door it had when it last ran:
  `known_doors` (frame.sqlite, `known.ts`) keeps its path, transport and `as`,
  never the url; the address is the path on the registration's origin as it is
  now (`rememberedMcp`). A module never seen running has none and stays "Not
  running". When it starts somewhere else, Kehikot's own entry is re-pointed.
  Its row says "Connected (not running now)" (`toolSays`).

## Settings: one window per scope

- The person (8 Dec 2026): settings live with what they are about. Each scope
  is its own window, all drawn on one component (`SettingsWindow.tsx`:
  `SettingsWindow` the dialog, `SettingsPages` its inside), the title saying
  whose settings they are (`settingsTitle`) and the description what they
  affect (`scopeLead`). No tabs between scopes; never put them back in one
  window.
- Every setting sits in the window of the scope its effect applies to, which is
  where it is stored (`SECTION_SCOPE`, `SettingsScope` in
  `src/shared/agentSettings.ts`): the app's (machine directory,
  `frame.sqlite`), the project's (its `.kehikot/`, or rows keyed by its id), one
  kehikko's (rows keyed by its key, its skills folder), and a module's own
  (`ModuleSettingsDialog`, the module's settings door). There is no Space scope
  because nothing is kept per space yet. A new setting goes in the window of the
  scope it is STORED at; if that reads wrong to a person, fix where it is
  stored, not where it is drawn.
- A window of several pages has a nav: one tab list with manual activation (Tab
  reaches it without changing the page; Enter, Space or a press opens one), and
  focus starts on the page's own tab. A window of one page has no nav.

## Settings: how each window is reached

- App: the gear in the strip (`SettingsGear`, `src/canvas/Bar.tsx`), `⌘,` /
  `Ctrl+,` (`isSettingsChord`, listened for in `AgentSettingsHost`), a module's
  Tools or Skills window, and the sync's Inbox line. Do not take that chord.
- Project: the gear on each row of the projects menu (`openProjectSettings`),
  the open project's or another's. A message naming a place in it says
  `projectSettingsAt(heading)` (`src/shared/settingsPlaces.ts`), never a path
  written by hand.
- Kehikko: the gear on each row of the kehikko menu (`openKehikkoSettings`).
- Module: the gear and the Container menu's "Settings…" in its container's
  header, and `openModuleSettings(module)` from anywhere (its row in Kehikko
  modules), heard in `useDialogs`.
- A link `openSettings(section, target)` opens the window of the section's
  scope (`SECTION_SCOPE`) at that control; no section is the app's. The window
  event `kehikot:settings` (`OPEN_EVENT`) is also the desktop shell's way in for
  an app-menu "Settings…".

## Switching kehikko, project or space

- Module pages must take a real click, typing and the wheel, in WebKit (the
  app's engine) and Chromium. `dev/pages-take-input.drive.mjs` proves it with
  `page.mouse`/`page.keyboard` at coordinates and `elementFromPoint`, and
  `test/pages-take-input.test.ts` runs it on bee (see "Browser tests run on bee").
  0.1.54–0.1.55 shipped a full-canvas wrapper over the pages that took every
  click: any layer over the pages is `pointer-events: none`, and a test that
  uses `locator.click()` or a dispatched event cannot see a layer in the way.
- A switch ends by a hard deadline (`deadline`, `preparingMs`): the canvas
  takes input and the pages are told their new context within `capMs`
  (300 ms) of the press, whatever the layout readings do.
- The look: what is left fades out with a light blur, the incoming chrome
  comes into focus, the pages arriving fade in sharp. A filter only ever on a
  layer that takes no input, and at rest NO `filter`, `will-change` or
  transition on any layer (`layerStyle`). Reduced motion: a plain short
  crossfade. The underlay (`canvas/Underlay.tsx`) keeps the moment between
  two pages a panel, not the black canvas; `dev/switch-frames.drive.mjs`
  records each switch and fails on a dark flash or a page left unsharp.
- An epic switch (`changeSubject` with `movesEpic`) goes through the same
  switch, and the pages being left keep their context while they fade.
- A switch between two kehikot of one project and space that share modules GLIDES
  (`host/glide.ts`): a page on both stays drawn and moves to its new box, its chrome
  moves in the still copy over the incoming container (the incoming grid is never
  animated: `useRects` must read where it is), and only what comes or goes fades.
  Never fade a page that is on both, and never animate the incoming grid's items.
  While pages are held they keep what they were told (`toldAt`): one context each.
  `dev/keep-frames.drive.mjs` (`test/keep-frames.test.ts`, on bee) is the gate.
- A switch still preparing after `slowMs` shows a 2 px bar along the top of the canvas (`Arranging` in
  `src/app/CanvasSurface.tsx`, `.switch-bar` in `src/skeleton.css`): no room, no pointer, still under reduced
  motion. A list being read is `SkeletonList` (`src/components/ui/skeleton.tsx`), its words for a screen reader.
- A switch must not fidget: `host/switching.ts` holds the rule and the
  measurements, `canvas/useCalmSwitch.ts` drives it, and
  `dev/calm-switch.drive.mjs` measures it in a browser (visible moves per
  painted frame; zero after the switch is shown, on a revisit).
- Going to a space opens its one kehikko (see "One space, one kehikko"). A person's move to a space
  goes through `toSpace` (`useSpaceMoves`), which sets the kehikko BEFORE the subject: one switch.
- Change the open kehikko through `setOpenId` in `src/app/usePageState.ts`, never the raw
  `setOpenIdNow`: it keeps a still copy of the kehikko being left on screen
  while the next is drawn out of sight. The raw setter is only for inside a
  state updater.
- The grid animates only with `in-motion` (`index.css`): a drag or resize in
  hand, the glide after it, and a fold. Never turn transitions on for a
  switch, a load or a module's height. The grid is TOLD its width (`useRects`);
  do not bring back `WidthProvider`, which renders every new grid at 1280 px.

## A module's jump into another project (protocol 2.28.0)

- `view.goto { project, show }`: every rule is `src/shared/navigate.ts` (`planJump`; its table is
  `test/navigate.test.ts`); `App.tsx` carries it out with `onProject` (the person's own switch, the
  calm switch) and then the in-project goto (`gotoHere`) once that project's epics are read
  (`jumping`, `goElsewhere`'s rule). The answer waits for the arrival, at most `ARRIVAL_WAIT_MS`.
- Answered only for a module whose manifest says it (`declares.navigates`). A project is found by
  its id, else its folder now; one the host does not hold is `declined` with a sentence naming no
  project. Never list the projects to a module.
- A switch of project is a PERSON's: only from a container on the kehikko on screen, with the page
  focused, and never within `AGENT_PRESS_HOLD_MS` of an agent's press handed to that module
  (`agentPressedAt`, noted in `orderedRef` before the press is sent). An agent switches project
  only through the door's `jump`, which the person asked for and which is marked with Go back
  (`src/shared/jump.ts`); do not let `press_item` around that.
- `context.show` goes only to the containers on the kehikko the move ended on whose manifests say
  `shows` the subject (`showReceivers`, through `contextsFor`). In memory by kehikko id, like an
  address; never stored. The host names no module.
- `dev/cross-project-jump.drive.mjs` (`test/cross-project-jump.test.ts`, on bee) presses it in a
  stand-in's page (`STANDIN_JUMP`, `STANDIN_SHOWS`).

## The record of traffic (protocol 2.20.0)

- ONE record of the calls this host makes and receives, the calls modules note
  and the connections it sees on their processes: `server/base/traffic.ts`
  (`TrafficRecord`, the last `LIMITS.TRAFFIC_KEPT` rows, in memory only — never
  in a project, never on disk) and `server/base/trafficProcesses.ts` (the sampler).
  Read by `traffic.read`, held to `traffic:read` like every method, for the
  Monitor and no other module; `traffic.note` (`traffic:report`) files a
  module's own calls under it, sanitized again (`takeNotes`).
- Recorded at the two choke points, put in place first thing in `server.ts`
  (`recordThisProcess`): the global `fetch` and `Bun.spawn`/`spawnSync`
  (`trafficCommand` decides which runs went over the network). A new call site
  needs nothing here — only a reason. Give one with `because(reason, work)`
  around the work (a short phrase from a fixed vocabulary: "release tags",
  "tracker read: <folder> (whole project)"); a route's reason is
  `routeReason` (`ROUTE_REASONS`, a path under a route is that route's, the
  desktop app's page files are "the page loads Kehikot"), and the innermost
  wins. Anything without one is shown as "no reason given". A new route gets an
  entry (`test/traffic-reasons.test.ts` fails without one); work started by a
  timer, a socket event or another module's poke (`agentSync`, the tethers, the
  backfill, auto-update's first look) carries its own `because`. Sanitize with the protocol's `trafficTarget`/`trafficPath`,
  never by hand; never record a body, a header or a query value.
- Every request this host answers is a row `in` (`receivedRow`, around
  `answerRequest`): the page by its origin, a module relayed by `/host/call`
  (`tag`), a module's server by a `module` query or the port the sampler saw.
  The traffic methods themselves, and the vouching for their passes, are not
  recorded (`tag({ skip })`, `untraced`): a reader polling every second would
  fill the record with itself.
- The sampler runs only while a `traffic.read` with `sample: true` came in the
  last `WANTED_MS`: `ps`, then `nettop -L 1 -n -x -J bytes_in,bytes_out -p …`
  (no root needed; `lsof -i` without bytes when it fails). A module is its
  process group and everything under it (`attribute`), from the `Nursery` pid
  or the process listening on its registered port. It cannot see a connection
  that opened and closed between looks, or DNS (macOS resolves it in
  `mDNSResponder`).

## Kehikot's share of the person's GitHub limit

- Every `gh` run goes through `account.run` (`server/git/githubAccount.ts`), never
  `spawnRunner` directly: the trackers, the gateway's `gh`, feedback, proposals,
  My modules. A new caller of `gh` takes `account.run`. Only github.com is
  budgeted; GitLab's limit is only reported (`RateLimit-*` headers of `glab api`
  REST calls already made).
- The rules are `decide`, pure, and what to test: a SHARE of 20% of each hourly
  limit (REST `core`, GraphQL points), counted in the account's own window; a
  FLOOR of 10% left, whoever spent it; and a wait when GitHub says so (403/429
  with nothing remaining → that limit until its reset; `retry-after` or a
  secondary limit's words → everything, a minute doubling). Background reads
  obey share and floor; a person's press (`pressed`, routes in
  `pressedRequest`: Refresh, Check now, Update, feedback, proposals, My
  modules) may pass the share, never the floor; a write (`gh issue create`)
  only waits for GitHub. A held run is not run: `held: true` with the sentence
  in `err`, said as is by `trouble`/`ghTrouble`, and a `refused` row "held: …"
  in the record of traffic (`noteHeld`).
- The account is read with `gh api rate_limit` (free) at most once a minute,
  only while a Monitor reads traffic (`watch`), near the floor, stale, or before
  the first call. Otherwise from the answers: `gh api` runs with `--include`
  and the headers are taken off before the caller sees the output; a GraphQL
  query asks its own `rateLimit { cost }` (`withCost`), taken out of the answer.
  Never read an answer's data for limit words — only a failure's.
- What the share spent and any wait are kept in `github-account.json`
  (`githubAccountFile`). `traffic.read` says it in `limits` (protocol 2.24.0)
  and, for older readers, as rows in `budgets` (`budgetRows`: the anonymous
  budget only when it was used or there is no account).

## Asking once (fewer repeated calls)

- A sweep reads each module's kept manifest (`ManifestCache`, `server/modules/manifests.ts`):
  kept `MANIFEST_FRESH_MS` for a module that answered, `UNANSWERED_MS` (1.5 s) for one
  that did not. A module the host started is asked by its start wait alone
  (`manifests.wait`, from `untilAnswered`): every read meanwhile is what the wait last
  found, and the answer that ends it is kept. The sweep after a wait reads what is
  kept however old (`sweep({ kept: true })`) — only that module changed.
  Forget it (`manifests.forget`) wherever the process changes — `run`, `halt`,
  `ended`, the liveness check seeing it go, come back or answer from another build.
  `sweep(true)` / `/host/modules?fresh=1` is for a person's press only. Never add a
  `look()` to a path a page reaches on load, focus or a report.
- The liveness check asks a module's health door (`probe`, the `x-module-build`
  header), not its manifest. A tether's idle close is put back before anything
  is asked; only a reconnect that fails asks.
- `/host/open` answers `started`; the page sweeps after a report only when it is
  true (`arrive`). After that the page looks only on news: no timer while modules
  start (once 33 reads of `/host/modules` in 9.1 s). `{ registry: true, modules }`
  is taken as a look's answer (`registryIn`), never over a newer one (`swept`,
  `newerReading`); one look after `MISSED_NEWS_MS` if a reading still says
  something is moving. `reportOpen` sends the same report once (focus, `pageshow`,
  StrictMode); `{ again: true }` after the stream reopened.
- The page reads its host endpoints through `hostRead` (`src/host/hostRead.ts`):
  one read shared per page load, `fresh` on a person's act, `keepRead` with a
  write's answer, `forgetRead` on news. A new endpoint read at load goes through it.
- The automatic update check is `fetch=1&quiet=1`: `git ls-remote` compared with
  the local upstream (`readCheckout(…, 'compare')`), a fetch only for an installed
  copy whose remote moved, and a checkout somebody edits is never fetched — it
  says `waiting` until Check now.
- `dev/traffic-counts.drive.mjs` counts it from the record of traffic;
  `test/traffic-counts.test.ts` (on bee) fails a page load that asks an endpoint twice.
  That is a steady load. A COLD start — six modules the host starts, some slow — is
  `dev/cold-start.drive.mjs` (plain HTTP, the page's requests made as `App.tsx` makes
  them; `test/cold-start.test.ts`) and `dev/cold-start-page.drive.mjs` (the real page,
  on bee): besides its start wait, a manifest at most once before the page arrives
  (the first sweep) and once after (the page's first look) — and, with a real page, once
  more for the proxy's check of who answers before a frame is forwarded (`IDENTIFY_REASON`,
  counted apart) —, `/host/modules` at most
  twice, no row of Kehikot's own without a reason. Change the page's start-up and
  change the plain drive's `aPage` with it.

## Skills for an agent other than Claude Code

- A module that installs skills itself (`declares.agentSessions.installsSkills`, protocol 2.23.0:
  Codex) declares skills written for ITS agent. None is installed or updated in
  `~/.claude/skills` — not by a press (`agentRefusal` in `server/agents/skills.ts`), not by the Settings
  sync (`skillsFor` in `server/agents/agentSync.ts`, which removes an untouched one an older host put
  there). The Skills window and Settings say `agent` ("Kept by its module", `agentSays`).
- Such a module is told, in the answer to `POST /host/place`, `everywhere`: the skills the Settings
  sync keeps installed for every conversation (`everywhereFor`: the host's own and each automatic
  module's, never kehikko-bound, never another agent module's), each with its origin. It keeps
  them where its own agent reads skills. The host never writes an agent's folder other than Claude
  Code's.


## Messages between agent sessions

- ONE record (protocol 2.41.0, `agents:message`): `server/messages/agentMessages.ts`, in
  `frame.sqlite` per project id, never in the project (a session is this
  machine's; a file in the repo would let a pulled branch speak as an agent).
  The host is the only writer; no module keeps a copy.
- `messages.send` / `messages.read` come only from a module's server through
  `/host/server-ask` (`server/messages/messageRoutes.ts`): the token must be one that
  module issued, the project is the token's, the sender is stamped from the
  token's record. A page is declined (`answers.ts`).
- Unread reach a session's notes only when its module posts `/host/place` with
  `messages: true`; the cursor moves past what was handed. Never move it
  otherwise.
- A conversation with no place token sends too, from the place it NAMED with
  `set_my_place` (`Here.named`; a place the host settled it in is not one), on the
  host's own door only (`outside` in `messageRoutes.ts`, `src/shared/outside.ts`).
  The stamp is what is proven: the connection's own address under the host's id
  `kehikko.outside`, never a program, a session id or the person, whatever the call
  says. No token is issued under a `kehikko.*` id. It reads only its own mail, is
  bounded per connection across projects and together per project, and a session is
  handed its words under `OUTSIDE_HEAD`: the person's "act on messages" permission
  does not cover it.
- A refusal to a caller with no key (`notPlacedAnswer`) says `set_my_place` first and
  a module's own command only with "in the folder of a project": the door cannot see
  the folder, and the command assigns nothing elsewhere.
- A message is text: the page draws `body` as a string (`src/canvas/Messages.tsx`),
  nothing acts on one, and no MCP tool here reads, sends or clears them —
  `my_place` says only where they go and how many are kept. Clearing is
  `POST /host/messages/clear`, in `PAGE_ONLY`.
- "Messages to agents" is the person's switch per module AND per project
  (`messages_muted` in `frame.sqlite`, `server/messages/messageMutes.ts`; words and rules
  in `src/host/messagesUse.ts`). Off, `messageRoutes.ts` declines that module's
  OWN messages — `notify`, a page's `post`, `tell` — with `MUTED_SAYS`, keeps
  nothing and wakes nothing. It never touches `say` (the person's, `from.person`)
  or `send` (a session's, stamped with its session). Set only by
  `POST /host/messages/mute` (`PAGE_ONLY`); no MCP tool mutes, `read_canvas`
  marks it. Found as a Container-menu row right after "Use inbox"
  (`FRAME_ENTRIES`) and as "Mute messages from <name>" on a module's own
  message in the Inbox's messages section.

## The notice board

- What is true in a project NOW, said to every agent session it is for until it ends (protocol
  2.114.0, the protocol's notices document). ONE record: `server/notices/notices.ts`, in `frame.sqlite` per
  project id, never in the project; the host is the only writer. A notice warns and never blocks:
  nothing refuses, presses, runs or opens because of one, and its text is data.
- `from`, `rev`, `permanent` and `stale` are the host's facts; no call sets them. The session is its
  place token's, the project the token's. The token is kept to know an author by and is never handed
  out. Every cap (`NOTICE_LIMITS`) is held in `Notices.post`; never drop another's to make room.
- Agents use the door's three tools (`server/notices/doorNotices.ts`, the protocol's words), a
  module's server `notices.*` through `/host/server-ask`, the person `/host/notices*`
  (`server/notices/noticeRoutes.ts`): the writes `pageOnly`, with `pressed: true`. Keep and Decline
  name the `rev` that was read; a kept notice is frozen and ends only by the person. No MCP tool
  and no server method does any of that.
- A session's board is handed in `POST /host/place` only to a module that asks (`notices: true`).
  The host keeps nothing of what was told but a met notice (`notice_met`).
- A notice ends by itself only on what the host KNOWS (`noticeEndsNow`): its time, every ref done in
  the reading there is, its branch seen and then gone (`server/git/branches.ts`), its session
  `closed`, its module uninstalled. Not answering, idle, a null place, a restart: `stale`, never an end.
- `server/notices/sessions.ts` is what modules say of their sessions (`facts`): in memory, asked at
  most once a minute a session, with facts only while a notice names paths, a branch or refs, and
  never of a module that does not say the board. Meeting a notice is one message of the host's own
  (`NOTICES_FROM`) to a session that works, once per notice ever, else `met` on its board; matching
  is bounded (`MATCH_MS`). Overlaps are worked out when asked and never stored.
- One mechanism for every agent module; what a program can do sooner is its module's extra. Nothing
  here names a module or reads a CLI.
- The Inbox holds one thing of the board: a notice proposed to be kept (`src/shared/noticeBoard.ts`),
  with no sound and no toast. The per-module switch is machine-wide (`notices_off`).

## Host windows

- Every host modal is drawn on `src/components/ui/modal.tsx`: `ModalContent`,
  `ModalHeader` (title, optional context, the close button in the row),
  `ModalBody` (the only thing that scrolls; `scroll={false}` when it holds a
  list and a pane that scroll on their own, marked `data-modal-scroll`) and an
  optional `ModalFooter` for actions. Never a bare `DialogContent` or a close
  placed over the content; `test/modal-layout-dom.test.tsx` holds every window
  to it, and a new window gets a case there.

## Modules at stable addresses

- A module is reached through this host, never by its port: a frame at
  `<label>.kehikot.localhost:<port>`, a program (agents' MCP doors, session
  configs) at `127.0.0.1:<port>/m/<id>/…`, a pinned version at
  `at--<tag>.<label>…` and `/m/<id>@<tag>/…`. Spelled once, in
  `src/shared/moduleAddress.ts`; forwarded by `server/modules/moduleProxy.ts` only to the
  process that is the module (its manifest's id, and the start token this host
  handed it). Never hand-build one of these addresses elsewhere.
- A door URL given to an agent goes through `agentDoorUrl` in `server/server.ts`.
  The page frames on the stable address only after its self-check
  (`src/host/addressCheck.ts`); never move a frame's `entry` anywhere else.
- `/m/…` is this host's own origin: it refuses a browser and sandboxes every
  answer. Keep both.
- With the addresses on, a module whose installed protocol package reads
  `PORT=0` as any free port (2.63.0, `server/base/anyPort.ts`) is started with
  `PORT=0` and found where it registers, as the process started with its token.
  Every other module keeps its port and the drift rules.
- `KEHIKOT_MODULE_ADDRESSES=0` is the way out: every address is a module's own
  origin again.

## What changed for agents

- When the host starts on a new version, or a module's copy is updated, the "For agents"
  lines of every release in between are said ONCE, as the host's own message
  (`UPDATED_FROM`, read as `⟦Kehikot updated · report #N⟧`), to every session of the projects
  they concern: Kehikot's to every project, a module's to the projects whose kehikot place it
  (`server/agents/agentNews.ts`, after every sweep). The block is the protocol's `changedSince`.
  A module's lines come from the `notes/<version>.md` of the copy it runs
  (`server/agents/agentChanges.ts`), Kehikot's from `FOR_AGENTS.md` and `for-agents/`
  (`server/agents/forAgents.ts`). The versions last seen are in `frame.sqlite`
  (`agent_news_versions`); a source seen first, a downgrade, or releases with no such
  section say nothing.
- It goes through the message record addressed to the project, so it is typed in between
  tools, once per session (its cursor), and is unread for a day for a session that starts
  later; `my_place` repeats the last day's (`newsWords`). The place answer carries no
  versions or lines for it any more: never add them back, or a session hears it twice.
- A host PR that changes what an agent session sees or may do (a tool on the
  kehikko door, a rule, a guard) ADDS A FILE, `for-agents/<short-name>.md`: one or two
  one-line bullets of at most 300 characters in the agent's terms, no number, no heading,
  no module or vendor named. Never edit `FOR_AGENTS.md`: its numbered sections are frozen.
- The number is the file's place in main's first-parent order of additions, after the
  frozen top, counted at assembly (`assembleForAgents`: in `dev/build-sidecar.ts` for the
  app, at start in development). On a PR branch, in CI too, it is PROVISIONAL. Merged, it
  never changes: a deleted file's number stays taken. Never rename a file
  (`test/for-agents.test.ts` refuses it) and never move main except by merging into it.
  A shallow clone refuses to assemble (the build stops; a development host says only the
  frozen sections), so a checkout that builds the host needs `fetch-depth: 0`.
- People read a module's notes without that section (`withoutForAgents`
  in the release-notes `shown` transform).

## Kehikko settings and the primary agent

- One kehikko's own settings are the Kehikko "<name>" pages of Settings (`KehikkoPage` in
  `src/canvas/KehikkoSettings.tsx`: General: name; Skills; Agents), opened by the gear on each row
  of the kehikko menu or `openKehikkoSettings(section, target, kehikko)`, heard by `AgentSettingsHost`.
  There is no rename form or skills item in the menu any more; both live in those pages.
- Agent modules are the ones whose manifest declares `declares.agentSessions` (`runsAgents`); never by id.
- The primary agent is kept in `frame.sqlite` per project id and kehikko key (`server/projects/kehikkoSettings.ts`),
  written only by `POST /host/kehikko-settings` (`PAGE_ONLY`). No MCP tool reads or changes it.
- It decides one thing: news to a PLACE (`messages.tell`, the host's tracker news) is handed only to the
  primary's sessions on that kehikko (`takesNews` in `AgentMessages.handTells`). Messages to a session, a
  module or the project are untouched. No primary chosen, or the chosen one gone: everyone, as before.
  Keep `PRIMARY_SAID.implications` true to that rule.

## A module's call of another module's service (protocol 2.116.0)

- `services.call` is read by the protocol (`readServiceCall`) and relayed with its `relayServiceCall`; what is open
  is its closed table (`SERVICE_OPS`: `agent.tasks.start`). Never widen it here, and never read a body key the host
  says. `server/agents/serviceCalls.ts` is the server's half, `src/host/serviceCalls.ts` the page's.
- **From a page**: the person's fresh press, then this host's own dialog EVERY time (`StartDialog.tsx`), showing the
  whole brief as plain text exactly as it is sent. No "do not ask again", no default focus on Start, one at a time;
  three dismissals in ten minutes mute the module until the page loads again. Start is `POST /host/service-calls/start`,
  `pageOnly` as `offer` is. No MCP tool reaches either.
- **From a module's server**: only for the conversation a place token names; project, place and asker are that
  conversation's. No dialog; limits (`START_LIMITS`) counted per PROJECT from `agent_starts` rows, so a restart forgets
  none: depth 1, the same title and brief once in ten minutes, and the person's rule and two numbers (Settings ›
  Conversations, `startsRule.ts`: at work at once, 1 to 10, 4; an hour, 1 to 60, 12; for this computer). An unreadable
  rule is Never, an unreadable number its default, and they are two rows: no change of a number touches the rule. The
  numbers are read inside the claim, so a change holds from the next start and ends none at work. Only `POST
  /host/settings` (`pageOnly`) writes them; no MCP tool may. Words that say a limit are handed the number
  (`START_SAYS.running(most)`, `STARTS_WORDS.rules`), never a constant. A place token is a pointer, not a
  credential: any module a conversation called holds it, which is why no limit is per conversation or module.
- `agent_starts` (`frame.sqlite`) keeps what was started, by whom, with which agent and what became of the START.
  Whether one works now is asked of its module each time (`atWork.ts`), never stored; not known counts as at work.
- Which agent is `Adoption.taskAgent`, asked with `AgentPick`. Never a second choice of agent.
- A start for NO step works in the project folder (`runsIn`, `src/shared/serviceCalls.ts`), said in the dialog.
- A start for a STEP (protocol 2.117.0 `step`, held to the CALLING module's published plan by `stepOfCall`; a step it
  has not is declined) works in a space of its own under the step's space (its part, else its epic), made once per
  step and kept in `space_plan_keys` (`server/projects/spacePlanKeys.ts`, follows `spaceChanged`), and in that space's worktree
  through `SpaceCheckouts.spaceCheckout` — never a second worktree in one space. `server/agents/stepFolders.ts`.
  - The dialog shows the space, folder, branch, base and its age from `SpaceCheckouts.find` (`toBe` for a space not
    made yet), which makes NOTHING. Making is after Start (or after a conversation's limits let it), under the
    `agent_starts` row that counts it (`outcome = 'making'`, counted as at work), which then points at the
    `space_checkouts` row (`checkout`). A host that stopped mid-make leaves `making`: the next `AgentStarts` ends it
    failed (nothing was sent), unless its maker pid is alive.
  - Fails closed: no worktree, no start, nothing sent — except a project with no repository of its own (`no-git`),
    which has none, says so and starts in the project folder.
  - `folder`/`branch` go ONLY to a provider whose descriptor `takes` 'folder' (and `serviceRequest` strips them for
    any other); any other agent works in the project folder, and the dialog and `works` say so in words.
  - A module's server is answered within `MAKING_ANSWER_MS`: still making, the start is accepted (`pending`) and its
    Inbox line says "Making the worktree for …" until it is answered.
- Conversations' starts are the host's own Inbox list (`kehikko.starts`), whole; Open goes to the agent's container.
  No provider offers a stop in the protocol, so none is shown.


## Adopting a tracker item

- Adopting is ONE agent conversation with the host's `/kehikko-spaces` skill (`skills/kehikko-spaces/SKILL.md`,
  one of `OWN_SKILLS`, so it reaches every agent module the way `/kehikko-jump` does), typed by the person
  in any conversation, the root space's included. The host starts NO conversation to adopt and draws no
  dialog or card for it: never add an adopt button, a dialog or a host-made start back.
- At the door: `read_unadopted` (the items no space holds, newest first, with `suggestEpic`'s suggestion)
  and `adopt_item { ref, space | track: false, conversations? }` (`server/mcp/tools/adoptItem.ts`), through
  `Adoption.adopt` / `untrack` (`server/agents/adoption.ts`) — the same writers as the page's acts, so the
  item's Inbox line says it and its Undo (`inbox.undo`, page only) takes it back. No tool undoes.
- `inbox.adoptWith` answers `declined` with `ADOPT_BY_SKILL` (`src/shared/adoption.ts`): the Inbox module
  shows that sentence under "Not in any space" and offers no adopt button. `inbox.adoption` names no agent;
  `inbox.adopt`, `untrack`, `undo` stay for older Inbox pages and need `pressed: true`; every route is in
  `ADOPT_ROUTES`, so `PAGE_ONLY`.
- `adopt` asks the finders in parallel, each held to `findMs`, once per item for `freshMs`
  (`ADOPTION_LIMITS`), and brings along the confident, unplaced conversations; one filed elsewhere is
  never moved.

## A kehikko from another project

- The New kehikko dialog's "From another project" and the door's `create_kehikko`
  with `from` share ONE writer: `copyKehikko` in `server/projects/fromProject.ts`. The
  rules (what is copied, what is not) are `src/shared/fromProject.ts`; change them
  there and in `test/from-project.test.ts`, never in a caller.
- The arrangement always comes; General (connection choices), Skills and Primary
  agent are checkboxes, all on by default. Never copy a container's
  `selected`, `pinned`, `filters` or `version`, a module's state, or the
  project's epic, spaces or selection.
- A module not installed here keeps its container (drawn by `Missing.tsx`);
  never drop it. `POST /host/kehikot/copy` is in `PAGE_ONLY`.

## Links between spaces, and the Map

- The host draws no map. The Map is a module (`kehikot.map`, on `modules.json`); everything it reads
  and edits goes through the protocol, so it stays out of the host: no `/host/map*` route, no Map
  setting, no map drawing on the door. Do not add host UI for links or a space's state.
- The links are the host's data, not the map's: "Map is just the visual representation of the
  underlying connections" (the person). The door's `link_spaces` (`server/mcp/tools/linkSpaces.ts`)
  lets an agent link any two spaces at any depth, siblings or not, with `why`, through
  `SpaceMap.byAgent` — the one agent edit a module's server reaches with `spaces.link` too. Never
  a second path to the links for agents.
- Links live in `<project>/.kehikot/host/space-links.json`, committed. Its ONE
  writer is `editSpaceLinks` in `server/projects/spaceLinks.ts` (and
  `followSpaceLinks` for a space's move or removal); a module's `spaces.link`, the door's
  `link_spaces` (`server/answers/spaceMap.ts`) and a parent space's log Take back reach it. A file that will not
  read is never written over. A test reads the source to hold this.
- A module reads and edits the spaces through the protocol (2.132.0): `spaces.tree`, `spaces.links`,
  `spaces.states` (`spaces:read`), `spaces.link` and `spaces.parent` (`spaces:links`), all in
  `SpaceMap`. Whose an edit is comes from where it came, never from a param: from a page it is the
  person's, only on their fresh press, relayed on `POST /host/spaces/edit` (`PAGE_ONLY`); from a
  module's server it is an agent's, for the conversation its token names — signed with that
  conversation's module, marked in `link_marks`, paced per conversation and per project (`paces.links`),
  held while the parent that started it is stopped (`parentRefusal`), logged for a parent with Take back
  (`linkedBy`), and never removing, keeping or taking back the person's link. The host announces
  `CONTENT_SPACES`.
- A tree of spaces is walked with the protocol's `eachSpace` / `mapSpaces`, never a copy of the walk,
  and no depth (the root included) is a special case.
- A plan's order (`after`) is the plan's: the states draw it, nothing copies it,
  and `spaces.link` refuses a link between two steps of one plan.
- What `shares` means is `SHARES_MEANS` in the protocol, said once; quote it,
  never paraphrase it.
- The old "Map and flows" project setting is gone; a `mapAndFlows` key in a project's
  `.kehikot/host/settings.json` is kept as written and read by nothing.
- Which conversation made a link is machine-level (`link_marks` in
  `frame.sqlite`), never in the committed file. The spaces' states are worked out on each
  read (`server/projects/spaceStates.ts`, for `spaces.states` and the parent spaces); never store a
  space's state.

## One space, one kehikko (protocol 2.130.0)

- Every space, the root (the project, key `''`) included, uses exactly ONE kehikko. The rule is
  `kehikkoOfSpace` in `src/shared/spaceKehikot.ts`, read by the page and the server alike: the space's own
  row, else the nearest space above it with one, else (page) stay where you are or (server) the project's
  first. Rows live in `space_kehikot` (`frame.sqlite`, `server/projects/spaceKehikot.ts`, following
  `spaceChanges.ts`), never in the project: a teammate's pull never moves the person's canvas.
- A row is written by the space's creator once, by the person's swap, and by a parent's `edit_space` swap, nothing else. `edit_space`
  create and the space picker's new space choose it (`server/projects/newSpaceKehikko.ts`: `{ use }`,
  `{ from, take?, name? }` through `copyKehikko`, `{ name? }` a new empty one (the page sends that when none is
  chosen; at the door none chosen makes none)). The choice is checked before the space is made. The person swaps in the header (`Canvases.tsx`:
  "This space's kehikko", "Use another kehikko here"), or by taking a jump, pin or Inbox item that names
  another kehikko: once shown, `useSpaceKehikot` keeps it when it is not the one the space uses
  (`swapsSpace`), and never writes a row for a space that only uses its parent's.
- A jump never swaps. An agent's `jump` naming another kehikko than the target space uses is refused
  (`swapRefusal` in `server/mcp/tools/jump.ts`), naming the spaces that use it and `offer_jump`.
  `POST /host/space-kehikot` stays `pageOnly`.
- A parent space's conversation swaps a sub-space's kehikko (Jalez/kehikko#726): `edit_space` swap
  (`server/mcp/tools/swapSpaceKehikko.ts`), only for a space strictly under its own, never while its running is
  stopped, not paced (the person: no swap limit). `paths` swaps several in one act: one Inbox item, one Take back
  that puts back each space's own (`{ swaps: [...] }`, `swapUndosOf`). It writes through `SpaceKehikot.remember`
  (`server/projects/swapSpaceKehikko.ts`, no second path), and is logged as the parent's act `kehikko`: an Inbox
  item whose Take back puts back exactly the row that was there, or none (`forget`), unless it was changed since.
  A host that cannot log it (`door.parentLog` absent) makes no swap. The older `create_epic`/`set_parts`
  and module-made spaces get no row: they use their parent's until swapped.
- A project's kehikot at the door (Jalez/kehikko#731): `read_kehikot` lists them with the spaces using each
  (`kehikotLines` in `server/projects/kehikotTidy.ts`; a space with no row up to Root counts for the project's
  first). `edit_kehikko` (`server/mcp/tools/kehikot.ts`) renames or removes one: Root's conversation for any; a
  parent renames one only its subtree uses, and removes an unused one only after its own logged swap moved a
  sub-space off it. A removal is refused while a space uses it or a page shows it, and keeps what it held in
  `removed_kehikot` (`frame.sqlite`); Take back (`undoKehikkoAct`, acts `kehikko-name` / `kehikko-removed`)
  makes it again under its key. `kehikot: [...]` with remove removes several as one act (`{ many: [...] }`); neither
  rename nor remove is paced. `edit_space` create with no `kehikko` makes none: the space uses its parent's.
- The server's defaults follow it: a parent's `start_in_space` and an adoption place the conversation on
  the target space's kehikko (`kehikkoAt(project, key, space)` → `kehikkoOf`), `set_my_place` with a space
  and no kehikko records the space's, and a call naming a project and nothing else answers about its root
  space's kehikko (`decide` in `server/mcp/where.ts`).
- `spaces.tree` says each space's kehikko (its own or the one above it, marked; protocol 2.134.0).
  There is no kehikko flow view and no `link_kehikot`; `.kehikot/host/kehikko-flows.json` is never read or
  written (the protocol's `kehikko-flows.ts` is deprecated). What one space hands another is a link
  between spaces and their conversations.

## Parent spaces (protocol 2.128.0, 2.129.0)

- Nothing is chosen and nothing is called an orchestrator, in the UI or in what
  a conversation is told. A space's conversation reports to its PARENT space's
  conversation and asks it about the work; the parent works its sub-spaces
  through with the person. The project is the ROOT space (`[]`, named as the
  project, never a `spaces.json` entry): a conversation placed at the project
  with no space is the parent of the top-level spaces. A parent with no live
  conversation leaves its sub-spaces to the person; nothing is started for
  want of one.
- Who is a parent is `Orchestration.who` (`server/agents/orchestrator/`): placed
  by its module's token (never by `set_my_place`) in the root, a top-level
  space, or a space with sub-spaces, and not switched off. Its powers
  (`start_in_space`, `watch`, `read_orchestration`) are ADDED and reach only
  strictly below it (`spaceUnder`); nothing ordinary is taken from it.
- The person's limits and answering switch are one set per project
  (`parent_limits`), a space's switch, Stop and seen conversation one
  `space_parents` row; all machine-level in `frame.sqlite`, never committed.
  Every write is a page-only route (`ORCHESTRATOR_ROUTES`). No MCP tool may
  change them; a test reads `tools/orchestrator.ts` for it. Every space's
  switch, Root's by the same rule, is in that space's own menu in the space
  picker (`SpaceRowActions.parent`); the limits are Project settings › Sub-space runs
  (section `runs`, #700), a page of their own. An agent opens it for the person with `jump` settings
  (`server/mcp/tools/jumpSettings.ts`, `src/shared/settingsJump.ts`), a field lit; only the person edits it.
  The same page holds `send_message`'s limits a minute and an hour (#776, `server/messages/messageLimits.ts`,
  table `message_limits`): Off or any whole number from 1, no fixed most; only kept messages count, and a
  refusal says when the next send goes through (`retryAfterMs`). Every other agent pace counts successes only.
  A module may switch one through `spaces.parent`. Nothing about
  parents waits on a map: orchestration reads the tree and the links itself.
- `orchestratorGuard` (`server/mcp/orchestratorGuard.ts`) runs in door dispatch
  (`call` in `mcp.ts`) before any tool and holds ONLY runs a parent started
  (`role: 'tree'`, `agent_starts.parent`/`depth`). `ORCHESTRATOR_TOOLS`
  classifies EVERY tool: `allowed`, `pinned` (its own project only) or
  `refused` (said in words). A new tool in `names.ts` must be classified there,
  or the typecheck and `test/parents.test.ts` fail. Never loosen a `refused`
  entry.
- A parent's starts count against the person's limits under the topmost
  running parent above it (`ParentOf.top`, `underParents`), never against an
  ordinary conversation's; deeper starts only up to the person's depth
  (`#mayAsk`).
- Stop is per parent and holds even where a program cannot stop: the tree's
  acting door calls are refused, and `withheld` keeps messages from reaching or
  leaving it (`messageRoutes.ts`). Keep both when you touch either path.
- What wakes a parent is `server/agents/orchestrator/watch.ts`, and ONLY what
  it cannot learn otherwise (`wakeRules.ts`), of its tree and DIRECT
  sub-spaces (the protocol's `concernsOf`), never a grandchild's. NEVER a
  message: its delivery shows it and wakes the parent, so a wake naming one
  tells it twice. Never a turn that reported, never a heartbeat; the hour's
  cap is a log line, never an Inbox item. Every event has a key kept in
  `parent_seen` once told. A wake is `hostSay` (`messageRoutes.ts`), a digest
  of structured facts only (`parentDigest`). Its parts are built in
  `orchestrator/wiring.ts`; `server.ts` only wires triggers. Its cost is a
  budget (`dev/scoreboard/wakeLoad.ts`).
- Every space's own notes (its starts' outcomes, reports over an EXPLICIT
  shares link, its blocker done) are `orchestrator/spaces.ts`, the same rule:
  siblings sharing by rule get no delivery.
- Stacked starts: a blocks link's mark lives in `space-links.json`'s own
  `stacked` list (`stackedOf`, written only by `editSpaceLinks`/
  `followSpaceLinks`). A stacked worktree starts from the blocker's branch
  (`onBranch` in `spaceCheckout.ts`); the host never rebases it.

## Behaviour, and "is this done?"

- `bun run verify` answers it: the storage check, `docs/behaviour.md` up to date, use cases and test files, types, the unit tests and
  the behaviour suite — cheapest first, stopping at the first failure, replaying a step that passed on this
  exact tree. CI runs it on every pull request. Run it through the queue.
- The behaviour suite (`behaviour/*.behaviour.ts`) is the app's specification: each scenario is
  `given / when / then` sentences in the person's words over a real host in a fresh data folder
  (`behaviour/harness/`), speaking only through its screen objects (the person, an agent, the Inbox, the bar).
  A behaviour about spaces is an outline over Root, depth 1 and a deep space (`AT_EVERY_DEPTH`): one rule at
  every depth. The screens tier (a real browser) runs on bee only: `bun run verify --screens`.
- `docs/behaviour.md` is generated from the scenarios (`bun run behaviour:doc`); never edit it by hand.
- A new test is a scenario that names the use case it covers (`covers`, ids and writing rules in
  `docs/use-cases.md`); a new test file fails `bun run check:test-files`. `test/test-files.json` and
  `behaviour/uncovered.json` only shrink: take entries off, never add one.
