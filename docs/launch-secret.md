# The launch secret — contract and rollout

Sources: kehikko#603, kehikko-desktop#160, kehikko-claude#138, -antigravity#73, -opencode#71, -codex#92,
-vibe#68, -terminal#31, -queue#69; protocol main v2.177.0 (`src/serve/secret.ts`, `launch-file.ts`,
`before.ts`, `doors.ts`, `ready/run.ts` `socketFence`); host main a6ed87fc (protocol v2.176.1);
desktop main bab2118 (`front.rs`); kit v0.10.1.
Agreed 2026-12-14. The one place this contract is written; the PRs point here.

## 1. What carries the key

| Caller | Carries | Where it gets it |
|---|---|---|
| A module the host started | `Authorization: Bearer <secret>` | `KEHIKOT_LAUNCH_SECRET` in its env (protocol `launchSecret()`, `launchHeaders()`); `askHost` already sends it |
| The host calling a module / itself | bearer, added at one choke point (`launchingFetch`); never on a relayed `/m/<id>/…` request | the host's own memory (never its own env) |
| An agent session Kehikot started | bearer on every door (per-program config: Claude/Antigravity `headers` written out in a 0600 file; Codex `bearer_token_env_var`; Vibe `api_key_env`; OpenCode `{env:…}`); hook scripts send it beside their ticket, via curl's config pipe | the agent module, from `/host/place`'s `headers` and its own key; session env `KEHIKOT_LAUNCH_SECRET` |
| A session placed with `/kehikot-here` | bearer read by curl from the host's file (`--variable …@FILE --expand-header`, curl ≥ 8.3) | `<machine dir>/launch/<port>` (protocol `launchSecretFile`) |
| Claude Code's saved config (`agentSync`) | `--header 'authorization: Bearer …'` | host writes it; an unkeyed entry is rewritten once |
| Queue CLI | bearer on every request | env, else the host's file for the first host address |
| The person's page | HttpOnly SameSite=Strict cookie + per-load nonce `x-kehikot-session` on writes | desktop opens `/?kehikot-launch=<HMAC code>` once; host sets cookie, 303s |
| A module's frame | cookie on the module's own origin, from a single-use `?kehikot-frame=` code (`POST /host/frame-code`, PAGE_ONLY) | page asks per mount |
| Terminal socket | cookie or bearer at the WebSocket handshake | `socketFence` (built) / `fenced()` (dev) |

The secret: 32 random bytes base64url, `<machine dir>/launch/<PORT>` 0600 in 0700, stable per port, rotated by deleting the file.
**PORT is the public port** (the one the desktop front holds, 4170), never `KEHIKKO_LISTEN_PORT` — the front passes
bytes untouched, so headers and cookies reach the host as sent. #603 and desktop#160 predate the front (desktop#165);
both must be checked to key by the public port.

## 2. What is refused without it (host guard rules 6–9, once enforcing)

- `/mcp`, and every write with no `Origin`: need the bearer → 401 `refused: 'secret'`, `SECRET_REFUSAL`, `WWW-Authenticate: Bearer realm="kehikot"`.
- Every write saying the page's `Origin`: cookie **and** nonce (`refused: 'nonce'` → page renews once). PAGE_ONLY still refuses programs even with the bearer.
- Reads under `/host/`: bearer or cookie. Open: `GET /host/health` (shell liveness), the page and its assets.
- In each module (protocol ≥ 2.148, only when started with `KEHIKOT_LAUNCH_SECRET`): its `/mcp` and writes need the bearer; page reads need cookie; the terminal's socket needs cookie or bearer.

## 3. How an older caller behaves (never silently)

| Older caller | Behaviour once enforcing | The message |
|---|---|---|
| Agent module without its PR | its sessions' door calls 401 | protocol `SECRET_REFUSAL` (start from Kehikot or `/kehikot-here`); **new:** the modules list marks the module "Update it: its sessions cannot reach Kehikot without the launch key" (`attention` in `moduleMenu.ts`, decided by its protocol/version) |
| Session started before its config was keyed | 401 on next call | `SECRET_REFUSAL` |
| Claude Code saved config | rewritten during the carry phase, so keyed before enforcement | — |
| Old desktop (no launch code) | **must not happen**: host enforces the page rule only when the shell says it opens with the code (see §4) | page alert line otherwise (`SESSION_REFUSAL`) |
| Module on protocol < 2.148 | its own doors stay open; it calls the host via `askHost` without a key → 401 on host writes | `SECRET_REFUSAL` in its log; list says update |
| Old Queue CLI | `status` 401 | prints the refusal body |
| A program with no business (curl, another account) | 401 | `SECRET_REFUSAL` |

## 4. The switch — the change to the PRs as written

The PRs say "either side can move first", true for module↔module but **not** for the rollout Root asked for: the
protocol already fences every module on ≥ 2.148 the moment the host hands it `KEHIKOT_LAUNCH_SECRET`. So the host
handing the env var *is* enforcement in every module. The flag therefore governs two things together:

- `KEHIKOT_LAUNCH_REQUIRE` (host env; `0`/`1`; unset = the release's default).
- **Carry phase (off)**: host mints/keeps the file, lands the page cookie, mints nonces and frame codes, hands
  `/host/place` headers, keys `agentSync` entries, accepts bearer/cookie — and refuses nothing new; modules are
  **not** given `KEHIKOT_LAUNCH_SECRET`. Every request that would be refused is logged once per caller (named by
  `callers.ts`) as "would refuse" — the dry run that proves the flip safe.
- **Require phase (on)**: guard rules 6–9 apply, and `secretEnv()` hands modules the env var, so their doors fence too.
  The page rule additionally waits for the shell: desktop#160 sets `KEHIKKO_SHELL_LAUNCH=1` on the host it starts
  (in the `KEHIKKO_` plumbing family); without it the page rule stays in carry and logs. A dev host prints its address.

In the carry phase modules need the key without the env var, so they read it as `/kehikot-here` does: env first,
else the host's file. That one function goes in the protocol (**2.178.0**, `launchKeyOf(origin, env)`: env secret,
else the file if 0600/owned/valid; null otherwise) — the five agent modules use it instead of `launchSecret(env)`.
The Queue CLI keeps its node-only copy (it imports nothing else).

## 5. Landed since, checked

- **Protocol 2.177 (Workers, "one process" P1/P2)**: a module in a Worker reads `process.env` of the shared process.
  The host's env never holds the secret, so the supervisor must pass `KEHIKOT_LAUNCH_SECRET` through the Worker's
  own `env` option (docs/workers.md forbids writing `process.env`). Host main does not start Workers yet; the rule
  goes in this doc and in `secretEnv()`'s comment so P3 picks it up.
- **The one-process supervisor socket (ONE PROCESS › Supervisor, H1)**: no second secret file. Its token is derived
  from the launch secret, as the cookie and launch code are (HMAC-SHA256 keyed by the secret over `"kehikot supervisor"`,
  base64url), and the socket sits in a 0700 folder.
- **Desktop front (`front.rs`, #165/#167)**: bytes untouched → no change to the scheme; key by public port (§1).
  Its records socket (`KEHIKKO_FRONT_RECORDS`) is a Unix socket, guarded by file permissions; out of scope.
- **Kit v0.10**: owns runs/viewers/watch, none of the door configs, hostPlace or hook scripts. Nothing to move into
  it; reuse is the protocol's `launchHeaders`/`launchSecretFile`/new `launchKeyOf`. Module PRs pin kit 0.3.12 →
  bring to main's pin.
- **Callers (`callers.ts`)**: names a caller for traffic, not proof; the secret stays the gate.

## 6. Order (each releasable alone)

0. protocol 2.178.0: `launchKeyOf`, the Worker-env rule in docs. (small)
1. host #603, level with main, rebased onto the flag: carry phase by default. Nothing refused.
2. desktop #160, level with main, keyed by the public port, sets `KEHIKKO_SHELL_LAUNCH=1`.
3. modules: claude#138, codex#92, antigravity#73, vibe#68, opencode#71 (key via `launchKeyOf`), queue#69, terminal#31.
   Terminal and queue `/mcp` fence only under `KEHIKOT_LAUNCH_SECRET`, i.e. in the require phase.
4. host: flip `KEHIKOT_LAUNCH_REQUIRE` default to on, plus the "update this module" attention. `=0` stays as the escape hatch for one release.
   **Done** (2026-12-18): `REQUIRED_BY_DEFAULT = true`. A module's server refused at `/host/server-ask` for want of the key is
   named in ONE Inbox item, "<name> cannot reach Kehikot: it calls without the launch key. Update it." (`server/modules/unkeyed.ts`,
   list `kehikko.launch`), which it leaves on its first keyed call. The refusal carries `reason: 'failed'`, so `askHost` passes
   `SECRET_REFUSAL` on to the module instead of reading "no host answered".

## 7. Proof

- `test/launch-e2e.test.ts` (host): scratch host with `KEHIKOT_LAUNCH_REQUIRE=1` + the claude module + the terminal from
  their PR worktrees; an unkeyed local process is 401 on `/mcp` and on a write, 401 on the terminal socket; the
  page with cookie+nonce works; a Kehikot-started session's door call works. Same test in carry mode: nothing refused, "would refuse" logged.
- Full suites through the Queue for all 10 repos; `bun run check:storage`.
