# Door restart repro (#801)

Restarts the host under MCP clients, behind the desktop shell's real front, on a scratch machine directory.
Nothing here touches the running app.

- Build the front: copy `src-tauri/src/front.rs` from Jalez/kehikko-desktop beside `main.rs`, then
  `rustc --edition 2021 -O main.rs -o front`.
- `RESTARTS=5 bun harness.ts <host checkout> ./front 40`: 40 clients on Bun's `fetch` (Claude Code's runtime) doing
  initialize, GET stream and tools/list across host restarts, tools/list tried three times (250 ms, 500 ms) as Claude
  Code 2.1.346 does. Exits 1 when any lost its tools.
- `SESSIONS=6 DARK=3500 bun claude-proof.ts <host checkout> ./front`: real interactive Claude Code sessions
  (`claude.exp`) with the host's door plus 19 host-started modules (`mod.ts`, the stand-in with a real MCP
  door), and an app-style relaunch (host stopped, front replaced, new host). Reads each session's own MCP logs.
  It needs `page.ts` from `test/fixtures/standin/` beside `mod.ts`, and a `node_modules` link to the checkout's.

Findings on 2026-12-14: `harness.ts` loses 27–35 of 40 clients on main and none with `Connection: close` on the
door paths. `claude-proof.ts` lost none on main at up to 160 doors, so the Claude Code failure of 12-14 08:58
is not reproduced by it.

Measured on 2026-12-14 17:3xZ, `RESTARTS=5`, 40 sessions: main (d792367e) lost tools in 94 session-restarts
(32, 19, 16, 14, 13); with `Connection: close` on the door paths, 0. Claude Code's own logs of the 16:37Z restart
show the same signature: `initialize` answered, then `tools/list failed (ECONNRESET)` three times in 750 ms, then
"Failed to fetch tools" (kehikko-claude, queue, citations, …).
