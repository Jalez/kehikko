# Inbox and Claude browser acceptance

Run this fixture in a disposable Ubuntu 24.04 hosted CI job with Node 22 and Bun 1.4.4. Stage this directory and provide three Git checkouts that already contain the pinned objects. The runner needs access to the locked package dependencies and the Playwright browser downloads. The fixture creates its own scratch directory under the job's temporary directory and runs in Chromium and WebKit.

```bash
bash run.sh /path/to/host /path/to/claude /path/to/kit
```

| Checkout | Commit |
|---|---|
| Host | `3cba4091b5b4a7d0ae23aaf62e66585816139839` |
| Claude | `41cbc8febd797c680527e1955ef3dbe81cb0aeec` |
| Agent Kit | `928d52bb4a93bb8f02673aa89f092cbe6823b826` |

The runner copies committed source into scratch, installs the two locked dependency sets and overlays the pinned Kit distribution on Claude's scratch dependency tree. It starts two loopback servers that serve in-memory Vite builds with product configs disabled. Each test opens an isolated browser page against those servers. Playwright intercepts frame-code and settings requests, the synthetic task lookup, and the terminal WebSocket.

## Assertions

- A real sandboxed iframe mounts after the handoff has already started. Its first greeting names the exact session with an Inbox nonce. The frame gets one opened message for the expected item and answers with the same landing token. The source frame receives no opened message.
- When the Inbox question changes while delivery is waiting for its destination, the destination loads and answers its greeting without the obsolete show or opened message.
- If the destination layout is missing, navigation opens its space using the source layout without handing the question to the source iframe.
- The host's standalone frame loads Claude's real `/app?session=…` entry. The page looks up the synthetic task in the expected project. A kept conversation requests an exact open with its full nested space, and an active conversation requests only its instance watch. The real xterm search finds the question in synthetic terminal output.
- If a watched instance is replaced, the synthetic server refuses the old watch with code 4403. The view surfaces the refusal, reports no landing, and sends no fallback open or launch request.
- All scenarios reject unexpected host actions, terminal input, uncaught browser errors, and browser traffic outside the scratch origins.

The canvas fixture renders a fixture button and wires the production navigation and handoff hooks to the production frame. The Inbox cases use a synthetic module receiver and inspect the real iframe messages. The standalone case uses the real Claude and Kit page code with synthetic API and terminal responses. Full Inbox rendering, Claude's regular canvas page, server-side task lookup, and PTY attach/resume are outside this fixture.

The temporary workflow runs this fixture on pushes to `ci/exact-landing`. It fetches the two companion commits anonymously. Keep the workflow checkout refs and the fixture snapshot refs in sync when changing pins.
