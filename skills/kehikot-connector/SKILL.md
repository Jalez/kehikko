---
name: kehikot-connector
description: Connect an app of this project to Kehikot, so its runtime errors and people's reports reach the person's Inbox or an agent in a space. Use when the person types /kehikot-connector (or $kehikot-connector), or asks for an app's errors, reports or events to be sent to Kehikot or to an agent.
allowed-tools: mcp__kehikko__my_place, mcp__kehikko__read_canvas, mcp__kehikko__read_connections, mcp__kehikko__read_inbox
---

You give one app a *sender*: one small file that says what happened. Kehikot decides where it goes, by a *route* per kind that the person or an agent changes live. So the app's code names no space, no Inbox and no agent.

The person decides two things: the question in step 2, and the app's pull request.

## 1. Read the app

Change nothing yet. Find:

- its stack, and the one place where an unhandled server error ends up (React Router's `handleError`, Express's last error middleware, Flask's `got_request_exception`, Django's, a script's `sys.excepthook`);
- its client entry, and same-origin iframes that run code of their own;
- a form where people already report a problem;
- the env file its dev server reads, which git ignores;
- a sender it has already: `KEHIKOT_CONNECT_` in the code. Change that one instead of adding a second.

Call `read_connections` (is the app connected already?) and `read_canvas` (the project's spaces).

Done when you can name the file and line of each hook.

## 2. Ask once

One question, offering only what you found:

> Relay these from «app»? Errors (server and page) · reports people send from «the form» · …
> For each: which space, its Inbox or its agents, and whether to start a conversation there when nobody is in it.

Recommend errors to the Inbox of the space that owns the app, and reports to that space's agents. An event is news; only a kind declared `severity: "needs-you"` and routed to the Inbox asks for the person, so offer that for a kind they want to answer each time.

Done when each kind has a space, or the person said to leave it in Arrived.

## 3. Connect it

`connect_app { name, kinds: [{ kind, summary }], envFile }`, with the kinds `bug.runtime` for errors and `agent.request` for reports, and the env file its dev server reads. Kehikot writes `KEHIKOT_CONNECT_URL` and `KEHIKOT_CONNECT_KEY` there.

The key stays in that file: leave the file unread, and name only the two variables when you speak of it. If the app is connected already, use it as it is; a new key or a revoke is the person's, in Settings › Connected apps. When the call is refused because a parent space started you, tell that parent: the person asks for it in a conversation of their own.

## 4. Set the routes

`set_connection_route { app, kind, spaces, to, start }`, once per kind, from the answer in step 2. Do it before anything is sent, so nothing lands in Arrived.

## 5. Add the sender

Work in a worktree of the app on a branch, never the checkout the person runs.

1. Copy the sender for the server's stack from the end of this file, where the app keeps such code and in its style. For a stack without one, write it from *The wire*.
2. Call it from the hook of step 1. The app's own handling stays as it was: log, rethrow and answer as before.
3. For errors in the page, add the page's route and the page's sender.
4. For reports, call `relay` with `agent.request` from the server code that takes the form, after the app's own checks of who may send one. Let the person sending it see that it also goes to an agent.
5. Set `FIX_WITH`: one or two sentences on how an agent changes this app (its own tools first, its dev command, its base branch). It reaches the agent with each event.
6. Name both variables, empty, in the app's env example, saying they are for a developer's machine. Production has neither, and the sender is then off.

Done when every kind from step 2 is sent from a real hook, and the app's own checks pass.

## 6. Prove it

The worktree has no env file, since git ignores it. Run the app there with the project's one (`node --env-file=<path>`, `bun --env-file=<path>`, or the app's own way), on a spare port.

1. Send one event of each kind with `test: true`, through the sender. It lands where that kind's route says, low in the Inbox, tells no agent, starts nothing and clears itself after ten minutes.
2. Find each with `read_inbox`, in the space you set.
3. Start the app without the two variables and throw the same error: the app behaves as before, and nothing is sent.

When `relay` answers false, `read_connections` says whether Kehikot received anything. Then check, in order: both variables reach the process, Kehikot is running, the event is within the limits of *The wire*.

Open the app's pull request: what is relayed, that it is off without the two variables, and what you proved. Stop what you started. Tell the person where each kind goes, and that they can change it in Settings › Connected apps or by asking any agent, with no new release of the app.

## The wire

`POST $KEHIKOT_CONNECT_URL/connect/v1/events`, `authorization: Bearer $KEHIKOT_CONNECT_KEY`, JSON, from a server: a request from a web page is refused, so a page posts to its own server.

| field | |
|---|---|
| `id` | new for each event, at most 128 characters; the same id twice is one event |
| `kind` | `bug.runtime`: lowercase letters, digits, `.`, `_`, `-` |
| `title` | 1 to 200 characters |
| `body` | at most 4000 characters |
| `group` | the same for the same thing, at most 128: a repeat counts up one item |
| `data` | an object, at most 16 KB as JSON: `route`, `fixWith`, … |
| `test` | `true` while trying it out |
| `attachments` | at most 3 of `{ name, type, data, region? }`: `image/png`, `image/jpeg` or `image/webp`, base64 without a `data:` prefix, at most 2 MB decoded. `region: { x, y, width, height, of: { width, height } }` says where it was on the screen |

202 is delivered; 200 is one it had already. At most 60 a minute. Other fields are refused.

A sender in any language keeps these five:

- **Off without both variables**, and it sends plain `http` only to this machine.
- **It never hurts the app**: a 3 second limit, no exception out of it, no request held up for it, the same error at most once a minute.
- **It never leaks**: the key goes in that one header, with no redirect followed; query strings and the login part of URLs are cut from messages, stacks and routes; no headers, cookies or form contents in `data`.
- **It groups**: the same error from the same place has one `group`, with numbers and line numbers taken out.
- **It names no destination.**

A crash that ends the process is not relayed: leave it so, since a new `uncaughtException` handler changes how the app dies.

**A picture of a canvas.** Libraries that draw the DOM leave a same-origin iframe's canvas blank. Draw each such canvas onto the picture yourself, at its place on the screen. A WebGL canvas without `preserveDrawingBuffer` can be read only in the frame it was drawn in: wait for the iframe's own `requestAnimationFrame`, then draw it at once. Halve the picture until it fits 2 MB, and load the library only when somebody sends a report.

## Sender: Node or Bun

```ts
// kehikot.ts — tells the developer's Kehikot what happened. Off unless KEHIKOT_CONNECT_URL and KEHIKOT_CONNECT_KEY are set.
import { createHash, randomUUID } from 'node:crypto'

const FIX_WITH = 'How an agent changes this app.'
const AGAIN_MS = 60_000

export interface KehikotEvent {
  kind: string
  title: string
  body?: string
  group?: string
  data?: Record<string, unknown>
  test?: boolean
  attachments?: { name: string; type: string; data: string; region?: object }[]
}

/** Query strings (a line number after one stays) and the login part of URLs go. */
const clean = (text: string) => text.replace(/\/\/[^/\s@]+@/g, '//').replace(/[?#]\S+?(?=(?::\d+){0,2}\)?(?:\s|$))/g, '')

function kehikot(): { events: string; key: string } | null {
  const url = process.env.KEHIKOT_CONNECT_URL?.trim()
  const key = process.env.KEHIKOT_CONNECT_KEY?.trim()
  if (!url || !key) return null
  try {
    const at = new URL(url)
    const here = at.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(at.hostname)
    return here || at.protocol === 'https:' ? { events: `${at.origin}/connect/v1/events`, key } : null
  } catch {
    return null
  }
}

export const relayOn = (): boolean => kehikot() !== null

/** Sends one event. True when Kehikot took it; never throws. */
export async function relay(event: KehikotEvent): Promise<boolean> {
  const to = kehikot()
  if (!to) return false
  try {
    const sent = {
      ...event,
      id: randomUUID(),
      title: event.title.slice(0, 200) || event.kind,
      body: event.body?.slice(0, 4000),
      data: { ...event.data, fixWith: FIX_WITH },
    }
    const response = await fetch(to.events, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${to.key}` },
      body: JSON.stringify(sent),
      signal: AbortSignal.timeout(3000),
    })
    return response.ok
  } catch {
    return false
  }
}

const lastSent = new Map<string, number>()

/** Call this from the app's error hook. It returns at once; the same error is sent at most once a minute. */
export function relayError(error: unknown, where = 'server', route = ''): void {
  if (!relayOn()) return
  try {
    const { name, message, stack } = (error && typeof error === 'object' ? error : { message: error }) as Record<string, unknown>
    const title = clean(`${name || 'Error'}: ${message ?? 'no message'}`)
    const trace = clean(String(stack ?? ''))
    const frame = trace.split('\n').find((line) => /^\s*at |@/.test(line)) ?? ''
    const same = `${where}|${title}|${frame}`.replace(/\d+/g, '#')
    const group = `bug.runtime:${createHash('sha256').update(same).digest('hex').slice(0, 32)}`
    const now = Date.now()
    if (now - (lastSent.get(group) ?? 0) < AGAIN_MS) return
    if (lastSent.size > 500) lastSent.clear()
    lastSent.set(group, now)
    void relay({ kind: 'bug.runtime', title, body: trace || title, group, data: { where, route: clean(route) } })
  } catch {}
}
```

## The page's route

For apps whose handlers take a `Request` and answer a `Response`; write it the app's way otherwise. Mount it at `/api/kehikot-relay`, with the app's own rate limit and, where it has one, its own same-origin check.

```ts
// kehikot-route.ts — the page's way to the sender: the page never sees the key.
import { relayError, relayOn } from './kehikot.ts'

const MOST = 40_000

export async function kehikotRoute(request: Request): Promise<Response> {
  if (!relayOn()) return new Response(null, { status: 404 })
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const origin = request.headers.get('origin')
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host')) return new Response(null, { status: 403 })
  if (Number(request.headers.get('content-length') ?? 0) > MOST) return new Response(null, { status: 413 })
  const text = await request.text()
  if (text.length > MOST) return new Response(null, { status: 413 })
  try {
    const { name, message, stack, where, route } = JSON.parse(text) as Record<string, unknown>
    relayError({ name, message, stack }, where === 'frame' ? 'frame' : 'page', String(route ?? ''))
    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 400 })
  }
}
```

## Sender: the page

```ts
// kehikot-page.ts — call listenForKehikot() once, from the client entry. A page with no error makes no request.
const ROUTE = '/api/kehikot-relay'
const AGAIN_MS = 60_000

let off = false
const lastSent = new Map<string, number>()
const heard = new WeakSet<Document>()

async function tell(where: 'page' | 'frame', reason: unknown, route: string): Promise<void> {
  if (off) return
  try {
    /* An iframe's errors are of its own Error class, so this reads the fields and not the class. */
    const { name, message, stack } = (reason && typeof reason === 'object' ? reason : { message: reason }) as Record<string, unknown>
    const said = { name: String(name ?? 'Error').slice(0, 200), message: String(message ?? reason).slice(0, 4000), stack: String(stack ?? '').slice(0, 4000) }
    const key = `${where}|${said.name}|${said.message}`.replace(/\d+/g, '#')
    const now = Date.now()
    if (now - (lastSent.get(key) ?? 0) < AGAIN_MS) return
    lastSent.set(key, now)
    const response = await fetch(ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...said, where, route }),
    })
    if (response.status === 404) off = true
  } catch {}
}

function listen(target: Window, where: 'page' | 'frame'): void {
  if (heard.has(target.document)) return
  heard.add(target.document)
  const route = () => target.location.pathname
  target.addEventListener('error', (event) => void tell(where, event.error ?? event.message, route()))
  target.addEventListener('unhandledrejection', (event) => void tell(where, event.reason, route()))
}

function listenIn(frame: HTMLIFrameElement): void {
  try {
    if (frame.contentWindow?.document) listen(frame.contentWindow, 'frame')
  } catch {
    /* Another site's iframe: not ours to hear. */
  }
}

export function listenForKehikot(): void {
  if (typeof window === 'undefined') return
  listen(window, 'page')
  for (const frame of document.querySelectorAll('iframe')) listenIn(frame)
  /* An iframe has a new document at each load. Its load does not bubble, but it is seen on the way down. */
  document.addEventListener('load', (event) => event.target instanceof HTMLIFrameElement && listenIn(event.target), true)
}
```

## Sender: Python

```python
# kehikot.py: tells the developer's Kehikot what happened. Off unless KEHIKOT_CONNECT_URL and KEHIKOT_CONNECT_KEY are set.
import hashlib
import json
import os
import re
import threading
import time
import traceback
import urllib.parse
import urllib.request
import uuid

FIX_WITH = "How an agent changes this app."
AGAIN_S = 60


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# No redirect and no proxy: the key goes to Kehikot and nowhere else.
_open = urllib.request.build_opener(_NoRedirect, urllib.request.ProxyHandler({})).open
_last_sent = {}


def _clean(text):
    """Query strings (a line number after one stays) and the login part of URLs go."""
    text = re.sub(r"//[^/\s@]+@", "//", text)
    return re.sub(r"[?#]\S+?(?=(?::\d+){0,2}\)?(?:\s|$))", "", text)


def _kehikot():
    url = os.environ.get("KEHIKOT_CONNECT_URL", "").strip()
    key = os.environ.get("KEHIKOT_CONNECT_KEY", "").strip()
    if not url or not key:
        return None
    try:
        at = urllib.parse.urlsplit(url)
        here = at.scheme == "http" and at.hostname in ("127.0.0.1", "localhost", "::1")
    except ValueError:
        return None
    return (f"{at.scheme}://{at.netloc}/connect/v1/events", key) if here or at.scheme == "https" else None


def relay(kind, title, body=None, group=None, data=None, test=False, attachments=None):
    """Sends one event. True when Kehikot took it; never raises."""
    to = _kehikot()
    if to is None:
        return False
    try:
        event = {"id": str(uuid.uuid4()), "kind": kind, "title": title[:200] or kind, "data": {**(data or {}), "fixWith": FIX_WITH}}
        if body:
            event["body"] = body[:4000]
        if group:
            event["group"] = group
        if test:
            event["test"] = True
        if attachments:
            event["attachments"] = attachments
        headers = {"content-type": "application/json", "authorization": f"Bearer {to[1]}"}
        request = urllib.request.Request(to[0], json.dumps(event).encode(), headers)
        with _open(request, timeout=3) as response:
            return response.status < 300
    except Exception:
        return False


def relay_error(error, where="server", route="", wait=False):
    """Call this from the app's error hook. The same error is sent at most once a minute.

    It returns at once; a script about to end (sys.excepthook) passes wait=True.
    """
    if _kehikot() is None:
        return
    try:
        title = _clean(f"{type(error).__name__}: {error}")
        frames = traceback.extract_tb(error.__traceback__)
        at = f"{frames[-1].filename}:{frames[-1].name}" if frames else ""
        same = re.sub(r"\d+", "#", f"{where}|{title}|{at}")
        group = "bug.runtime:" + hashlib.sha256(same.encode()).hexdigest()[:32]
        now = time.monotonic()
        if now - _last_sent.get(group, -AGAIN_S) < AGAIN_S:
            return
        if len(_last_sent) > 500:
            _last_sent.clear()
        _last_sent[group] = now
        trace = _clean("".join(traceback.format_exception(type(error), error, error.__traceback__)))
        told = {"title": title, "body": trace[-4000:], "group": group, "data": {"where": where, "route": _clean(route)}}
        if wait:
            relay("bug.runtime", **told)
        else:
            threading.Thread(target=relay, args=("bug.runtime",), kwargs=told, daemon=True).start()
    except Exception:
        pass
```
