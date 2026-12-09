---
name: kehikko-performance
description: Record and explain what makes Kehikot slow, with the kehikko door's record_performance tool, and offer the summary for a GitHub issue. Use when the person types /kehikko-performance (or $kehikko-performance), says Kehikot is slow, lags, freezes or uses a lot of CPU, or asks to record performance.
allowed-tools: mcp__kehikko__record_performance, mcp__kehikko__my_place
---

The kehikko door (the `kehikko` MCP server, Kehikot's own) has `record_performance`. It profiles Kehikot's host while the person keeps working, saves a folder in Kehikot's logs folder (`host.cpuprofile`, `summary.md`, `summary.json`) and answers with the folder's path and the summary. The summary already holds no file contents, issue titles, message text or names of spaces. Your job is the *diagnosis*: turn that summary into plain words the person can act on.

## 1. Record

1. Tell the person, in one or two sentences: you are recording Kehikot for two minutes; they should use the app as usual meanwhile, especially whatever feels slow; nothing they wrote is recorded.
2. Call `record_performance { seconds: 120 }`. A recording already running (theirs or another agent's) is joined; its result is your answer.
3. When the call ends without a summary (your client stopped waiting first), the recording is still saved: read `summary.md` in the newest `performance-<date>` folder of Kehikot's logs folder (`~/Library/Logs/Kehikot/` on a Mac). Read only that file.

Done when you hold the summary text and the folder's path.

## 2. Explain

Read the whole summary, then tell the person what costs the time. Cover every section that has something in it, biggest cost first, each in plain words with its number:

- **CPU**: the host's CPU seconds and share of a core, and each module process's, so the person sees which process is busy.
- **Top functions** by total time (what a piece of work cost with everything it called) and self time (where the time actually went). Name the few that dominate and the chain between them.
- **Freezes**: the stalls over 100 ms — how many, how long, how often, the reason each names (what the host was answering) and the stack sampled during it. A freeze is when the whole app stops answering.
- **Routes**: the requests with the highest total and the highest p95, and how often each was asked.
- **Synchronous disk calls**, by the code that made them.
- **Watcher fan-out**: which `.kehikot` folders changed most, and whether the tree of spaces was re-read whole.
- **Memory**: where RSS and the heap started, peaked and ended.
- **Project size**: spaces, epics, `.kehikot` size and tracker reading size, as the scale the rest is measured against.

For each cost, say which part of the app it is in. A frame's `where` tells you:

- `server/<area>/…` is the host itself; the folder names the part (`server/agents/orchestrator/` runs spaces' sub-spaces, `server/trackers/` reads trackers, `server/base/spaceStore.ts` holds the tree of spaces).
- `node_modules/kehikot-module-protocol/…` is the shared protocol library, run by the host here.
- `src/shared/…` is code the host and the page share.
- `(native)` is the runtime itself (a `readdirSync` is a disk read); the caller is in the synchronous-calls table.
- A module is named by its id in the CPU table and the host↔module tables.

Close with the one or two most likely causes, said as such, and what would help: a smaller watched folder, a module to stop, an issue to file.

Done when every non-empty section is explained and each named cost has its part of the app.

## 3. Offer the issue

Offer to add the summary to a GitHub issue the person names. Post only after their yes, with their own `gh`:

1. Ask which issue (a URL or `owner/repo#number`), or whether to leave it.
2. Show them what you will post: your short explanation, then `summary.md` inside a `<details>` block.
3. On their yes, post it with `gh issue comment <number> -R <owner/repo> --body-file <file>` and give them the comment's link.

The raw files stay on their machine. `host.cpuprofile` and `summary.json` hold function names and timings and are larger; attach or upload them only when the person asks for them by name.

## Bounds

- Read the summary and nothing of the project: its files, spaces, epics and trackers are not part of this. What it says about the project is already counted in the summary.
- Leave settings, modules and spaces as they are. Suggest a change; the person makes it.
- One recording per request. Record again only when the person asks, for example after a change, to compare.
