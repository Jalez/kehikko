import { TOOLS_WATCH_HEADER } from 'kehikot-module-protocol/serve'
import { CALLER_DRAFT, CALLER_SPACE, CALLER_STEP, PLACE_PARAM, PREPARE_SAYS, onlyReads, START_HEADER, startVerdict, toolsForCaller } from 'kehikot-module-protocol'

import { isMcpDoor, wakesModule, whenSent } from './doorUse.ts'
import { refusedConnect, sendAgain, type Again } from './sendAgain.ts'
import { askManifest, ownAsker, sawLine, type Asker, type Identity } from './identifyProbe.ts'
import { stillWaitingSaid } from './liveness.ts'
import { DoorStreams } from './doorStreams.ts'
import { holdsOpen } from './ownConnection.ts'
import { ProbeWatch } from './probeWatch.ts'
import { REFUSAL_HEADER } from './quiet.ts'
import { because, tag } from '../base/traffic.ts'
import { ADDRESS_CHECK_PATH, frameOriginOf, isModuleHost, machineBaseFor, routeOf, type ModuleRoute } from '../../src/shared/moduleAddress.ts'

/**
 * The host forwarding a request for a module to the process it knows is that module, at whatever
 * port it bound (`src/shared/moduleAddress.ts` says which addresses).
 *
 * ## What it checks before forwarding anything
 *
 * A port is a number anything can take. Before a request goes to the module's registered origin,
 * the proxy asks who is there (`identify`), and forwards only to the module:
 *
 *  - The manifest at `WELL_KNOWN` names this module's id. A program that answers 404, serves
 *    something that is not a manifest, or names another id is not this module, and the request is
 *    refused with a sentence.
 *  - When this host started the module it handed it a start token (`KEHIKOT_START_TOKEN`,
 *    protocol 2.60.0). A module that says one back must say THAT one (`startVerdict`). Another
 *    token means another process, such as an older start, another host's copy or a lookalike, and
 *    it is refused. A module built before 2.60.0, or one this host did not start, says none, and
 *    the id decides.
 *  - Every answer is checked again: one that carries another start token is refused, even when
 *    the check before it passed, because the process may have changed in between.
 *
 * What it found is kept for `KEEP_MS`, and dropped as soon as a forward fails to connect. An answer
 * that carries the very start token this host handed the module proves who answered as well as the
 * manifest would, so it is believed for `CONFIRMED_MS` after each such answer: a page polling its
 * module every two seconds no longer has the host ask the module's manifest before each request. A
 * module that says no token is asked again once `KEEP_MS` has passed, as before.
 *
 * ## What it changes on the way
 *
 * The module's server is the same program it is on its own port. Its `hostFence` and its doors'
 * gate compare `Host` and `Origin` with its own address, so the proxy rewrites both to the
 * module's real origin when the request came from the module's own frame address. An `Origin` from
 * anywhere else is passed as it is, and the module refuses it as it always has. That is what
 * keeps one module's frame from talking to another module through this host. Hop-by-hop headers go.
 * A `Location` that names the real origin is put back on the address the request came by.
 * Bodies stream both ways and nothing is buffered, so an event stream and a long MCP call pass as
 * they are. WebSockets are relayed frame by frame (`ModuleSockets`). The manifest check and every
 * event stream (`holdsOpen`) go over a connection of their own (`ownConnection.ts`), never through
 * `fetch`'s pool, which the streams once filled until every check waited behind them (#685).
 *
 * ## The program's address is for programs
 *
 * `/m/<id>/…` is on this host's own origin, so a page served there would be this host's page,
 * able to write to everything the guard keeps for it. A request there that a browser sent (it
 * carries `Origin` or `Sec-Fetch-*`) is refused, and every answer there is sent with
 * `content-security-policy: sandbox`, so even a page that got through runs on no origin at all.
 *
 * ## Riding out a restart
 *
 * An agent reaches a module's tools at `/m/<id>/mcp` on this host, so a port change never reaches
 * it. A restart still did: for the seconds between the old process going and the new one answering,
 * the door said "not running", the agent's client retried for about half a minute, and then marked
 * the module failed until a person reconnected it by hand. A module that restarts often (many
 * releases, a slow start) was the one that needed that.
 *
 * So a request at a module's MCP door (`isMcpDoor`) that finds nothing answering, while the host
 * says it is bringing that module up (`starting`), is held: looked at again every `HOLD_POLL_MS`,
 * forwarded to the new process (at whatever port it bound) the moment it answers as the module,
 * and refused with a JSON-RPC error after `HOLD_MS`, or as soon as the host stops bringing it up.
 * A module that is simply not running, with nothing starting it, is refused at once, as before.
 *
 * Holding is safe because nothing of a held request has been sent anywhere: its body is unread
 * until it is forwarded. A request is forwarded once and never again. One the old process may
 * have received (the forward began, and the connection dropped) is answered with an error and not
 * sent to the new process, because a tool call must not run twice. At most `HOLD_MOST` requests
 * are held per module, and each held one is logged with how long it waited.
 *
 * The doors the protocol serves are stateless JSON-RPC over POST: they issue no session id, so a
 * new process takes the next request of a conversation the old one began. A module that does keep
 * sessions answers 404 for one it does not know, which is passed on as it is, and is what an MCP
 * client re-initializes on.
 *
 * ## Woken by its door
 *
 * The host stops a module nothing has open for its grace period, and an agent conversation that was
 * using its tools then found the door shut ("failed to reconnect"). So a request at the door that
 * finds nothing answering and nothing bringing the module up asks the host (`wake`): a module the
 * host can start is started (`doorWake`) — the same start as opening a kehikko it is on — and
 * the request is held as above, up to `HOLD_MS`, until it answers. A module the person stopped stays
 * stopped, and the request is refused in words saying so and how to start it. A door request is use
 * until its answer ended (`using`, `doorUse.ts`): a module an agent holds a stream to is not idle.
 *
 * ## Slow is not stopped
 *
 * Whether a module that did not answer the manifest is slow or not running is one rule
 * (`liveness.ts`): it took the connection and did not answer in time, or nothing took it. On a
 * loaded machine the manifest can take longer than `IDENTIFY_TIMEOUT_MS`, and the door used to say
 * "not running" of a module a person was typing to, and drop the call. Now:
 *
 *  - A module identified as itself within `CONFIRMED_MS`, at the same origin and token, is not
 *    refused because one later look was slow: the request is forwarded, and the answer's start
 *    token is checked as every answer's is.
 *  - Otherwise a request at the door that found the module slow is held like one during a
 *    restart (the same `HOLD_MS`, `HOLD_MOST` and log line), and the module is asked again with
 *    all the time that is left. It is forwarded the moment the module answers as itself; refused
 *    in the words of what it found when the module turns out to be down or someone else; and
 *    answered "still waiting for" the module when `HOLD_MS` passes. Never dropped without a word,
 *    and never woken: a slow module is running.
 */

/**
 * Why a forwarded request is made, for the record of traffic, on the row received and on the call
 * forwarded: a module's frame asks its own server; a program (an agent's client) uses its door. And
 * the manifest asked before forwarding. Without these every request a module's page polls with was
 * filed as "the page loads Kehikot" coming in and with no reason going out.
 */
export const FRAME_REASON = 'a module’s page asks its own server'
export const DOOR_REASON = 'a program uses a module’s door'
export const IDENTIFY_REASON = 'the host checks which program answers for a module'

/** How long what `identify` found is believed. Short: a module restarting changes it. */
export const KEEP_MS = 2_000
/**
 * How long after an answer that carried this host's start token what was found is believed. A
 * restart by this host hands a new token (another key); another process says another token and is
 * refused on its answer; a forward that fails to connect forgets at once.
 */
export const CONFIRMED_MS = 30_000

/**
 * How long the manifest gets to answer before the module is called slow (`liveness.ts`). Not
 * running is said only of one that refused the connection. A request at the door that found the
 * module slow waits for it (see "Slow is not stopped").
 */
export const IDENTIFY_TIMEOUT_MS = 1_500

/** How long a module's WebSocket gets to accept before the handshake is refused. */
export const SOCKET_OPEN_TIMEOUT_MS = 5_000

/**
 * How long a request at a module's MCP door is held while the host brings the module back up
 * (a start, a restart, an update). An agent's client retries a dropped door for about half a
 * minute and then gives up until a person reconnects it by hand, so the door waits past that: a
 * module that restarts inside this never looks gone to an agent. See "Riding out a restart".
 */
export const HOLD_MS = 45_000

/** How often a held request looks again whether the module answers. */
export const HOLD_POLL_MS = 250

/** The most requests held for one module at once. One more is answered at once that it is restarting. */
export const HOLD_MOST = 32

/** Messages held for a socket whose other side has not opened yet. More, and the socket is closed. */
export const SOCKET_QUEUE_MOST = 256

/**
 * How far one side of a relayed socket may fall behind the other, in bytes, before the relay
 * closes it (1013, "try again later"). Neither side's reading can be paused (Bun's sockets read
 * as data arrives), so this is the backpressure: memory is bounded, and a reader that cannot keep
 * up is told so instead of being fed until the host runs out. A terminal's output, at the pace a
 * person reads, is nowhere near it.
 */
export const SOCKET_BUFFER_MOST = 4 * 1024 * 1024

/** What the proxy is told about one module: where it answers, and the token this host handed it (null: it did not start it). */
export interface ProxyTarget {
  origin: string
  token: string | null
}

/** Which program a route is for: a module, or a pinned version of it (its tag or the tag's slug). */
export interface Wanted {
  id: string
  version?: string
}

export interface ProxyDeps {
  /**
   * Where a module (or a pinned version) answers and its token, or null when nothing is registered
   * under that id or no such version runs. `fresh`: read the registration again, not what was last
   * swept. Asked again fresh once when what it said does not answer as the module: a module bound
   * a new port since the last sweep.
   */
  target(wanted: Wanted, fresh: boolean): ProxyTarget | null | Promise<ProxyTarget | null>
  /**
   * What this host answers on `ADDRESS_CHECK_PATH` under any frame name: a value minted per start,
   * which the page compares with what `/host/module-addresses` told it (`src/host/addressCheck.ts`).
   */
  check?: string
  /** This host's own port: the stable addresses are on it. */
  port: number
  fetch?: typeof fetch
  /** What must not wait behind anything: the manifest check and event streams. Absent: a connection of its own each (`ownConnection.ts`). */
  direct?: Asker
  now?: () => number
  /**
   * Whether the host is bringing this module up right now: a start, a restart or an update it is
   * running, or somebody else's restart it is giving time to. While it says so, a request at the
   * module's MCP door that finds nothing answering is held (`HOLD_MS`) instead of refused. Absent:
   * never.
   */
  starting?(id: string): boolean
  /**
   * A request at the module's MCP door found nothing answering and nothing bringing it up (see
   * "Woken by its door"): `{ ok: true }` when the host has just started it (the request is then held
   * like one during a restart), `{ ok: false, why }` to refuse it in those words (the person stopped
   * it or its start failed), null when not the host's to start. Absent: null. May answer later (#707).
   */
  wake?(id: string): Promise<{ ok: true } | { ok: false; why: string } | null> | { ok: true } | { ok: false; why: string } | null
  /** A request at the module's MCP door began: an agent is using it until the returned end, called once its answer ended. */
  using?(id: string): () => void
  /**
   * The place of the token on a door's URL (`kehikot-place`), as far as a caller-step tool cares (protocol 2.124.0):
   * whether this host's own record of that conversation's start names a step. A `tools/list` answered through the
   * door lists a tool marked `acts: 'caller-step'` only when it does (`toolsForCaller`). Absent: such tools are listed
   * to nobody through the door.
   */
  callerPlace?(token: string | null): Promise<CallerPlace | null>
  /**
   * Whether any conversation that only reads is on record (protocol 2.126.0). Only then is the caller of a door asked
   * about on every `tools/list` and `tools/call`: a caller that only reads is listed only the tools that say
   * `readOnlyHint: true`, and a call of any other is refused in words before it reaches the module. Absent: never.
   */
  preparing?(): boolean
  /** Where the one line per held request, per check that got no answer, and per host-wide silence goes (`probeWatch.ts`). */
  log?: (line: string) => void
  /** The host's one watch of its checks, shared with the sweep (`probeWatch.ts`). Absent: one of its own, logging to `log`. */
  watch?: ProbeWatch
  /** `HOLD_MS` and `HOLD_POLL_MS`, for a test that cannot wait that long. */
  holdMs?: number
  pollMs?: number
  /** `IDENTIFY_TIMEOUT_MS`, for a test that cannot wait that long. */
  identifyMs?: number
  /**
   * Agents' listening streams at modules' MCP doors are served by this host (`doorStreams.ts`), never held at the
   * module: what this host's own calls to a module carry (its launch secret). Absent: none, and every stream is the
   * module's to serve, as before.
   */
  ownHeaders?: () => Record<string, string>
  /** `fetch` for this host's own calls to a module (the launch secret added), not a caller's relayed. Absent: `fetch`. */
  ownFetch?: typeof fetch
  /** Whether module `id`'s MCP door is over HTTP (a listening stream is a stream to serve here), not SSE. Absent: yes. */
  httpDoor?(id: string): boolean
}

/** A door caller's place, as far as the door's tools care: its step (2.124.0), and whether it only reads and its draft (2.126.0). */
export interface CallerPlace {
  step: unknown
  /** Protocol 2.138.0: the space this host started the caller in (`DoorPlace.startedIn`), which lists caller-space tools. */
  startedIn?: string[] | null
  prepare?: boolean
  draft?: { module: string; id: string; epic: string | null } | null
}

/** The part of Bun's server a handshake is upgraded with. */
export interface Upgrader {
  upgrade(request: Request, options: { data: SocketData; headers?: Record<string, string> }): boolean
}

export type { Identity }

/** What reaching a module came to: the target, or a refusal and whether it was for being slow. */
type Reached = { ok: true; target: ProxyTarget; real: URL } | { ok: false; response: Response; slow?: true; origin?: string }

const TEXT = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }

/** Never forwarded: they describe one connection, not the request. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** Set on a WebSocket handshake by the browser for the connection, never relayed as headers. */
const HANDSHAKE = new Set(['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions', 'sec-websocket-protocol', 'sec-websocket-accept'])

/** A refusal as a response: a sentence and a status, and nothing forwarded. */
export function refused(status: number, why: string, sandboxed = false): Response {
  /* Marked as the host's own, so `whyQuiet` repeats the sentence rather than blaming the module. */
  return new Response(`${why}\n`, { status, headers: { ...TEXT, [REFUSAL_HEADER]: '1', ...(sandboxed ? { 'content-security-policy': 'sandbox' } : {}) } })
}

/** Whether a browser sent this: it says `Origin` or a `Sec-Fetch-*` header on anything a page asks. A program says neither. */
export function fromABrowser(headers: Headers): boolean {
  if (headers.has('origin')) return true
  for (const name of ['sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest']) if (headers.has(name)) return true
  return false
}

/** The address the request came by, as an origin plus base path, for putting a `Location` back. */
function cameBy(route: ModuleRoute, port: number): { origin: string | null; base: string } {
  if (route.kind === 'frame') return { origin: frameOriginOf(route, port), base: '' }
  return { origin: `http://127.0.0.1:${port}`, base: new URL(machineBaseFor(route.id, port, route.version)).pathname }
}

/**
 * The headers the module is sent: the client's, without hop-by-hop ones, with `Host` the module's
 * own, and `Origin` and `Referer` the module's own when they named the module's frame address.
 */
export function forwardHeaders(incoming: Headers, route: ModuleRoute, real: URL, port: number, socket = false): Headers {
  const out = new Headers()
  const named = (incoming.get('connection') ?? '').split(',').map((one) => one.trim().toLowerCase()).filter(Boolean)
  for (const [name, value] of incoming) {
    const key = name.toLowerCase()
    if (HOP_BY_HOP.has(key) || named.includes(key)) continue
    if (socket && HANDSHAKE.has(key)) continue
    out.set(key, value)
  }
  out.set('host', real.host)
  const own = frameOriginOf(route, port)
  const origin = incoming.get('origin')
  if (origin !== null && own !== null && route.kind === 'frame' && origin === own) out.set('origin', real.origin)
  const referer = incoming.get('referer')
  if (referer !== null && own !== null && route.kind === 'frame' && referer.startsWith(`${own}/`)) out.set('referer', real.origin + referer.slice(own.length))
  return out
}

/** The module's answer as this host sends it on: hop-by-hop headers gone, a `Location` put back on the address it came by. */
function backHeaders(answer: Headers, route: ModuleRoute, real: URL, port: number): Headers {
  const out = new Headers()
  const named = (answer.get('connection') ?? '').split(',').map((one) => one.trim().toLowerCase()).filter(Boolean)
  for (const [name, value] of answer) {
    const key = name.toLowerCase()
    if (HOP_BY_HOP.has(key) || named.includes(key)) continue
    /* `Headers` folds repeated headers into one; a cookie each is what a browser reads. */
    if (key === 'set-cookie') continue
    out.set(key, value)
  }
  for (const cookie of answer.getSetCookie?.() ?? []) out.append('set-cookie', cookie)
  const location = answer.get('location')
  if (location && location.startsWith(real.origin) && (location.length === real.origin.length || '/?#'.includes(location[real.origin.length]!))) {
    const by = cameBy(route, port)
    if (by.origin) out.set('location', by.origin + by.base + location.slice(real.origin.length))
  }
  if (route.kind === 'machine') out.append('content-security-policy', 'sandbox')
  return out
}

export class ModuleProxy {
  readonly #deps: ProxyDeps
  readonly #fetch: typeof fetch
  readonly #direct: Asker
  readonly #now: () => number
  /** Whether the checks that got no answer are one module's, or every module's at once. */
  readonly #watch: ProbeWatch
  /** What `identify` last found, per module, for the origin and token it was found for. */
  readonly #found = new Map<string, { origin: string; token: string | null; at: number; identity: Identity; confirmed?: number }>()
  /** How many requests are held per module right now (`HOLD_MOST`). */
  readonly #holding = new Map<string, number>()
  /** Agents' listening streams at modules' MCP doors, served here (`doorStreams.ts`); null when `ownHeaders` is absent. */
  readonly streams: DoorStreams | null

  constructor(deps: ProxyDeps) {
    this.#deps = deps
    this.#fetch = deps.fetch ?? fetch
    this.#direct = deps.direct ?? ownAsker
    this.#now = deps.now ?? Date.now
    this.#watch = deps.watch ?? new ProbeWatch((line) => (deps.log ?? console.log)(line), this.#now)
    this.streams = deps.ownHeaders ? new DoorStreams({ list: (id, path, query) => this.#toolsOf(id, path, query), watch: (id, path, signal) => this.#toolsWatch(id, path, signal) }, { log: deps.log ?? console.log }) : null
  }

  /** The door's own `tools/list` for one query, unfiltered, without waking it (`Upstream.list`). */
  async #toolsOf(id: string, path: string, query: string): Promise<unknown[] | null | undefined> {
    const reached = await this.#reach({ kind: 'machine', id, path })
    if (!reached.ok) return undefined
    try {
      const answer = await (this.#deps.ownFetch ?? fetch)(`${reached.real.origin}${path}${query}`, {
        method: 'POST',
        headers: { ...this.#deps.ownHeaders?.(), 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'kehikot-tools-mark', method: 'tools/list', params: {} }),
        signal: AbortSignal.timeout(10_000),
      })
      const text = await answer.text()
      if (answer.status >= 300) return null
      const json = (answer.headers.get('content-type') ?? '').includes('text/event-stream')
        ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).at(-1) ?? ''
        : text
      const tools = (JSON.parse(json) as { result?: { tools?: unknown } } | null)?.result?.tools
      return Array.isArray(tools) ? tools : null
    } catch {
      return undefined
    }
  }

  /** The module's watch of its tools (protocol 2.186.0, `Upstream.watch`), on a connection of its own. */
  async #toolsWatch(id: string, path: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | 'old' | null> {
    const reached = await this.#reach({ kind: 'machine', id, path })
    if (!reached.ok || signal.aborted) return null
    try {
      const answer = await this.#direct(`${reached.real.origin}${path}`, {
        method: 'GET',
        headers: { ...this.#deps.ownHeaders?.(), accept: 'text/event-stream', [TOOLS_WATCH_HEADER]: '1' },
        signal,
        connectMs: SOCKET_OPEN_TIMEOUT_MS,
      })
      if (answer.status === 405) {
        void answer.body?.cancel().catch(() => {})
        return 'old'
      }
      if (answer.status !== 200 || !answer.body) {
        void answer.body?.cancel().catch(() => {})
        return null
      }
      return answer.body
    } catch {
      return null
    }
  }

  /** Forget what was found about one module (all its versions), or all: its process changed. */
  forget(id?: string): void {
    if (id === undefined) this.#found.clear()
    else for (const key of [...this.#found.keys()]) if (key === id || key.startsWith(`${id}@`)) this.#found.delete(key)
  }

  /**
   * The target and its identity, or a refusal. Asks once more, fresh, when the target did not answer as the module.
   * `patienceMs`: how long the manifest gets (`IDENTIFY_TIMEOUT_MS` when not said), `signal` to stop waiting.
   */
  async #reach(route: ModuleRoute, patienceMs?: number, signal?: AbortSignal): Promise<Reached> {
    const wanted: Wanted = { id: route.id, ...(route.version ? { version: route.version } : {}) }
    const name = said(route)
    let target = await this.#deps.target(wanted, false)
    let identity: Identity | null = null
    for (const fresh of [false, true]) {
      if (fresh) {
        const again = await this.#deps.target(wanted, true)
        if (!again || (target && again.origin === target.origin && again.token === target.token)) break
        target = again
      }
      if (!target) break
      identity = await this.identify(name, keyOf(wanted), target, patienceMs, signal)
      if (identity.ok) break
    }
    if (!target) {
      return {
        ok: false,
        response: refused(404, route.version ? `No version ${route.version} of ${route.id} is running on this computer.` : `No module called ${route.id} is registered on this computer.`),
      }
    }
    let real: URL
    try {
      real = new URL(target.origin)
    } catch {
      return { ok: false, response: refused(502, `${name} is registered at ${target.origin}, which is not an address.`) }
    }
    if (!identity || !identity.ok) {
      return { ok: false, response: refused(identity?.status ?? 503, identity?.why ?? `${name} is not running.`), ...(identity?.slow ? { slow: true as const, origin: target.origin } : {}) }
    }
    return { ok: true, target, real }
  }

  /**
   * Who answers at a module's origin: this module, or not. Kept for `KEEP_MS` per origin and token.
   * Never throws.
   */
  async identify(name: string, key: string, target: ProxyTarget, patienceMs = this.#deps.identifyMs ?? IDENTIFY_TIMEOUT_MS, signal?: AbortSignal): Promise<Identity> {
    const kept = this.#found.get(key)
    const same = kept !== undefined && kept.origin === target.origin && kept.token === target.token
    if (same) {
      const now = this.#now()
      if (now - kept.at < KEEP_MS || (kept.confirmed !== undefined && now - kept.confirmed < CONFIRMED_MS)) return kept.identity
    }
    const { identity, saw } = await because(IDENTIFY_REASON, () => askManifest(this.#direct, name, key.split('@')[0]!, target, patienceMs, signal))
    /* The caller gave up: that says nothing about the module, so it is not counted, logged or kept. */
    if (signal?.aborted) return identity
    /* One module slow is that module's; every module slow at once is the host's, said once (`probeWatch.ts`). */
    const slow = !identity.ok && identity.slow === true
    this.#watch.saw(key, slow ? 'slow' : 'answered')
    if (slow) this.#watch.line(sawLine(key, target.origin, saw))
    /* Slow is not stopped: what answered as the module a moment ago, at this origin and token, still does. */
    if (!identity.ok && identity.slow && same && kept.identity.ok && this.#now() - Math.max(kept.at, kept.confirmed ?? 0) < CONFIRMED_MS) return kept.identity
    this.#found.set(key, { origin: target.origin, token: target.token, at: this.#now(), identity })
    return identity
  }

  /** An answer carried this host's start token for `target`: what was found of it holds from now. */
  #confirmed(key: string, target: ProxyTarget): void {
    const kept = this.#found.get(key)
    if (kept && kept.identity.ok && kept.origin === target.origin && kept.token === target.token) kept.confirmed = this.#now()
  }

  /**
   * A request at one of a module's stable addresses, answered: a response, `upgraded` for a
   * WebSocket handed on to the relay, or null when the request is not for a module. Read before
   * `guard.ts`: a frame's address is a name of its own, which the guard refuses as not this host's.
   * A program's address is on this host's own names (`own`), held to them like every route (the
   * guard's rule 1). `patient` lifts the idle timeout: a module's stream, socket or long call is the
   * module's to end.
   */
  async handle(request: Request, srv: Upgrader, own: ReadonlySet<string>, patient: (request: Request) => void = () => {}): Promise<Response | 'upgraded' | null> {
    const host = request.headers.get('host')
    const pathname = new URL(request.url).pathname
    /* The page's self-check, under any frame name: this host is the one answering there. */
    if (pathname === ADDRESS_CHECK_PATH && isModuleHost(host) && this.#deps.check) {
      return new Response(JSON.stringify({ host: this.#deps.check }), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
      })
    }
    const route = routeOf(host, pathname)
    if (!route) return null
    if (route.kind === 'machine' && host !== null && !own.has(host.trim().toLowerCase())) return null
    const reason = route.kind === 'frame' ? FRAME_REASON : DOOR_REASON
    tag(request, { reason })
    return because(reason, () => this.#handle(request, srv, route, patient))
  }

  async #handle(request: Request, srv: Upgrader, route: ModuleRoute, patient: (request: Request) => void): Promise<Response | 'upgraded' | null> {
    patient(request)
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const opened = await this.openSocket(request, route)
      if (!opened.ok) return opened.response
      const data = moduleSockets.data(opened.upstream)
      if (srv.upgrade(request, { data, ...(opened.protocol ? { headers: { 'sec-websocket-protocol': opened.protocol } } : {}) })) return 'upgraded'
      opened.upstream.close()
      return refused(400, 'That was not a WebSocket handshake.')
    }
    return this.answer(request, route)
  }

  /** Forward one HTTP request for a module. Never throws; every refusal is a sentence. A door request is use until its answer ended. */
  async answer(request: Request, route: ModuleRoute): Promise<Response> {
    /* An agent listening at a module's MCP door: served here, held at no module and counted as no use (`doorStreams.ts`). */
    if (this.streams && isMcpDoor(route) && holdsOpen(request.method, request.headers) && !fromABrowser(request.headers) && (this.#deps.httpDoor?.(route.id) ?? true)) {
      const url = new URL(request.url)
      const served = await this.streams.open(route.id, route.path, url.search, request.headers.get('last-event-id'))
      if (served) return served
    }
    const end = wakesModule(route, request.method) ? this.#deps.using?.(route.id) : undefined
    return end ? this.#answer(request, route).then((answer) => whenSent(answer, end), (error: unknown) => (end(), Promise.reject(error))) : this.#answer(request, route)
  }

  async #answer(request: Request, route: ModuleRoute): Promise<Response> {
    const machine = route.kind === 'machine'
    if (machine && fromABrowser(request.headers)) {
      return refused(403, 'This address is for programs on this computer. A page reaches a module at its own address.', true)
    }
    const door = isMcpDoor(route)
    /* An agent at work: its door, and its session hooks (`wakesModule`, #766). */
    const work = wakesModule(route, request.method)
    /* What was found a moment ago may be the process that is going: while the host brings the
       module up, the door asks afresh, so a request is held rather than sent to the old one. */
    if (work && this.#deps.starting?.(route.id)) this.forget(route.id)
    let reached = await this.#reach(route)
    if (!reached.ok && !reached.slow && work && !this.#deps.starting?.(route.id)) {
      /* Nothing answers and nothing is bringing it up: one the host stopped is started for this
         request (and held below until it answers); one the person stopped is refused in words.
         A slow one is running, and is waited for below instead. */
      const woke = (await this.#deps.wake?.(route.id)) ?? null
      if (woke && !woke.ok) reached = { ok: false, response: refused(503, woke.why) }
    }
    if (!reached.ok && work) reached = await this.#ride(request, route, reached)
    if (!reached.ok) return machine ? sandbox(door ? await asRpcError(request, reached.response) : reached.response) : reached.response
    const { target, real } = reached
    if (route.kind === 'machine' && !route.version) this.streams?.reached(route.id)
    const url = new URL(request.url)
    const method = request.method.toUpperCase()
    const init: RequestInit & { duplex?: 'half'; decompress?: boolean } = {
      method,
      headers: forwardHeaders(request.headers, route, real, this.#deps.port),
      redirect: 'manual',
      signal: request.signal,
      /* Bytes as the module sent them: decoding would leave a `content-encoding` that lies. */
      decompress: false,
    }
    /* A call at a module's door is read first when it is small: a `tools/list` answer is filtered for its caller below. */
    let asked: string | null = null
    if (method !== 'GET' && method !== 'HEAD' && request.body) {
      if (door && method === 'POST' && readable(request.headers)) {
        asked = await request.text()
        init.body = asked
      } else {
        init.body = request.body
        init.duplex = 'half'
      }
    }
    /* Protocol 2.126.0: a caller that only reads calls only tools that say they only read. Refused here, before the module. */
    const token = url.searchParams.get(PLACE_PARAM)
    if (door && method === 'POST' && token && this.#deps.preparing?.()) {
      const refusal = await this.#preparingRefusal(route.id, asked, token)
      if (refusal) return refusal
    }
    let answer: Response
    try {
      /* A stream stays open at the module's pace: on a connection of its own, never holding a place in `fetch`'s pool (#685). */
      const client: Asker = holdsOpen(method, request.headers) ? this.#direct : this.#fetch
      answer = await client(`${real.origin}${route.path}${url.search}`, { ...init, connectMs: SOCKET_OPEN_TIMEOUT_MS })
    } catch (error) {
      this.forget(route.id)
      if ((error as Error)?.name === 'AbortError') return refused(499, 'The request was given up before the module answered.', machine)
      /* Nothing of it was sent (the module went a moment ago, #770): woken, held and sent once more (`sendAgain.ts`). */
      const again = work && refusedConnect(error) && typeof (init.body ?? '') === 'string' ? await sendAgain(this.#again, request, route, init) : null
      if (again) return again
      return refused(503, `${said(route)} stopped answering at ${target.origin}.`, machine)
    }
    const verdict = startVerdict(target.token, answer.headers.get(START_HEADER))
    if (verdict === 'other') {
      void answer.body?.cancel().catch(() => {})
      this.forget(route.id)
      return refused(502, `That answer came from another process than the ${said(route)} this host started, so it was not passed on.`, machine)
    }
    if (verdict === 'same') this.#confirmed(keyOf({ id: route.id, ...(route.version ? { version: route.version } : {}) }), target)
    const status = answer.status
    if (asked !== null && status === 200 && listsTools(asked)) {
      const filtered = await forCaller(answer, () => this.#deps.callerPlace?.(token) ?? Promise.resolve(null), {
        module: route.id,
        ask: Boolean(token && this.#deps.preparing?.()),
        listed: (tools) => this.#readOnly.set(route.id, new Set(tools.filter(onlyReads).map((tool) => String((tool as { name?: unknown }).name)))),
      })
      if (filtered) {
        const headers = backHeaders(answer.headers, route, real, this.#deps.port)
        headers.delete('content-length')
        headers.delete('content-encoding')
        return new Response(filtered, { status, statusText: answer.statusText, headers })
      }
    }
    const body = status === 204 || status === 304 || method === 'HEAD' ? null : answer.body
    return new Response(body, { status, statusText: answer.statusText, headers: backHeaders(answer.headers, route, real, this.#deps.port) })
  }

  readonly #again: Again = { wake: (id) => this.#deps.wake?.(id) ?? null, forget: (id) => this.forget(id), send: (url, init) => (this.#fetch as Asker)(url, init),
    ride: (request, route) => this.#ride(request, route, { ok: false, response: refused(503, 'gone') }),
    forward: (request, route, real) => forwardHeaders(request.headers, route, real, this.#deps.port), back: (answer, route, real) => backHeaders(answer, route, real, this.#deps.port) }

  /** The tools each module's door last listed as only reading (2.126.0), by module id: what a caller that only reads may call. */
  readonly #readOnly = new Map<string, Set<string>>()

  /**
   * Why a door call is refused because its caller only reads (protocol 2.126.0), as a JSON-RPC tool error, or null. A
   * `tools/call` of a tool the door's last listing did not mark `readOnlyHint: true` is refused — one never listed too,
   * and a body too large to read: it fails closed. Every other call passes.
   */
  async #preparingRefusal(module: string, asked: string | null, token: string): Promise<Response | null> {
    const place = await (this.#deps.callerPlace?.(token) ?? Promise.resolve(null)).catch(() => null)
    if (!place?.prepare) return null
    const refuse = (id: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result: { content: [{ type: 'text', text: PREPARE_SAYS.door }], isError: true } })
    if (asked === null) return Response.json(refuse(null))
    let said: unknown
    try {
      said = JSON.parse(asked)
    } catch {
      return null
    }
    const calls = (Array.isArray(said) ? said : [said]) as { method?: unknown; id?: unknown; params?: { name?: unknown } }[]
    const allowed = this.#readOnly.get(module) ?? new Set<string>()
    const refused = calls.filter((one) => one && one.method === 'tools/call' && !allowed.has(String(one.params?.name ?? '')))
    if (!refused.length) return null
    return Response.json(Array.isArray(said) ? refused.map((one) => refuse(one.id)) : refuse(refused[0]!.id))
  }

  /**
   * Hold a request at a module's MCP door while the host brings the module up, or while the module
   * is slow (see "Slow is not stopped"), until it answers as the module (and is reached), the host
   * stops bringing it up, it turns out to be down, `HOLD_MS` passes or the client gives up. Nothing of
   * the request is read or sent meanwhile. See "Riding out a restart".
   */
  async #ride(request: Request, route: ModuleRoute, first: Reached & { ok: false }): Promise<Reached> {
    const id = route.id
    const starting = () => this.#deps.starting?.(id) ?? false
    const wasStarting = starting()
    if (!wasStarting && !first.slow) return first
    const held = this.#holding.get(id) ?? 0
    if (held >= HOLD_MOST) {
      const why = wasStarting ? 'is restarting' : 'is busy'
      return { ok: false, response: refused(503, `${said(route)} ${why}, and ${HOLD_MOST} requests are already waiting for it. Try again in a moment.`) }
    }
    this.#holding.set(id, held + 1)
    const holdMs = this.#deps.holdMs ?? HOLD_MS
    const pollMs = this.#deps.pollMs ?? HOLD_POLL_MS
    const began = this.#now()
    let origin = first.origin
    let came = 'gave up'
    let rewoken = false
    try {
      for (;;) {
        if (request.signal.aborted) {
          came = 'the client gave up'
          return { ok: false, response: refused(499, 'The request was given up before the module answered.') }
        }
        const still = starting()
        const left = holdMs - (this.#now() - began)
        if (left <= 0) {
          came = 'timed out'
          if (still || origin === undefined) {
            return {
              ok: false,
              response: refused(503, `${said(route)} is restarting and did not answer within ${Math.round(holdMs / 1000)} seconds, so the request was not sent. Try again in a moment.`),
            }
          }
          return { ok: false, response: refused(503, stillWaitingSaid(said(route), origin, holdMs)) }
        }
        if (still) await pause(pollMs, request.signal)
        this.forget(id)
        /* A module being brought up is looked at every poll; a slow one is given all the time that is left. */
        const again = await this.#reach(route, still ? undefined : left, request.signal)
        if (again.ok) {
          came = `forwarded to ${again.target.origin}`
          return again
        }
        if (again.slow) {
          origin = again.origin
          continue
        }
        if (!still) {
          if (!wasStarting) {
            came = 'it was not running'
            return again
          }
          /* What held it ended with nothing answering (a read at host start ends without a start): the door asks once more. */
          if (!rewoken && (await this.#deps.wake?.(id))?.ok) {
            rewoken = true
            continue
          }
          came = 'it stopped'
          return { ok: false, response: refused(503, `${said(route)} was starting and stopped again without answering, so the request was not sent.`) }
        }
      }
    } finally {
      const left = (this.#holding.get(id) ?? 1) - 1
      if (left > 0) this.#holding.set(id, left)
      else this.#holding.delete(id)
      const why = wasStarting ? 'while it started' : 'while it was slow'
      this.#watch.line(`kehikko: held ${request.method.toUpperCase()} ${route.path} for ${id} ${this.#now() - began} ms ${why}: ${came}`)
    }
  }

  /** How many requests are held for one module right now. */
  holding(id: string): number {
    return this.#holding.get(id) ?? 0
  }

  /**
   * Open the module's side of a WebSocket for a handshake on one of its addresses, after the same
   * identity check. The client is upgraded only once the module accepted, with the subprotocol
   * the module chose. Resolves to the socket and the protocol, or a refusal.
   */
  async openSocket(
    request: Request,
    route: ModuleRoute,
    open: (url: string, options: { headers: Record<string, string>; protocols: string[] }) => WebSocket = (url, options) =>
      new WebSocket(url, { headers: options.headers, protocols: options.protocols } as unknown as string[]),
  ): Promise<{ ok: true; upstream: WebSocket; protocol: string } | { ok: false; response: Response }> {
    if (route.kind === 'machine' && fromABrowser(request.headers)) {
      return { ok: false, response: refused(403, 'This address is for programs on this computer. A page reaches a module at its own address.', true) }
    }
    const reached = await this.#reach(route)
    if (!reached.ok) return reached
    const { real } = reached
    const url = new URL(request.url)
    const headers: Record<string, string> = {}
    for (const [name, value] of forwardHeaders(request.headers, route, real, this.#deps.port, true)) headers[name] = value
    const protocols = (request.headers.get('sec-websocket-protocol') ?? '').split(',').map((one) => one.trim()).filter(Boolean)
    const socketUrl = `${real.protocol === 'https:' ? 'wss:' : 'ws:'}//${real.host}${route.path}${url.search}`
    let upstream: WebSocket
    try {
      upstream = open(socketUrl, { headers, protocols })
    } catch {
      return { ok: false, response: refused(502, `${said(route)} did not take the connection.`) }
    }
    upstream.binaryType = 'arraybuffer'
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          upstream.close()
        } catch {
          /* Never opened. */
        }
        resolve({ ok: false, response: refused(504, `${said(route)} did not accept the connection in time.`) })
      }, SOCKET_OPEN_TIMEOUT_MS)
      upstream.addEventListener('open', () => {
        clearTimeout(timer)
        resolve({ ok: true, upstream, protocol: upstream.protocol })
      })
      const fail = () => {
        clearTimeout(timer)
        resolve({ ok: false, response: refused(502, `${said(route)} refused the connection.`) })
      }
      upstream.addEventListener('error', fail)
      upstream.addEventListener('close', fail)
    })
  }
}

/** A route's program in words: the id, and the version when it is one. */
function said(route: ModuleRoute): string {
  return route.version ? `${route.id} ${route.version}` : route.id
}

/** The most of a door call's body that is read before it is forwarded, to see whether it is a `tools/list`. */
const ASKED_MOST = 64 * 1024

/** A request body that is small enough to read whole: its length is said, and it is at most `ASKED_MOST`. */
function readable(headers: Headers): boolean {
  const length = Number(headers.get('content-length') ?? '')
  return Number.isInteger(length) && length > 0 && length <= ASKED_MOST && !headers.get('content-encoding')
}

/** Whether a JSON-RPC body (one call, or a batch) asks `tools/list`. */
export function listsTools(body: string): boolean {
  try {
    const said = JSON.parse(body) as unknown
    const calls = Array.isArray(said) ? said : [said]
    return calls.some((one) => typeof one === 'object' && one !== null && (one as { method?: unknown }).method === 'tools/list')
  } catch {
    return false
  }
}

/** How a door's `tools/list` answer is read for its caller (2.126.0): the door's module, whether to ask the place whatever is listed, and what to keep of the listing. */
export interface ForCaller {
  module?: string
  ask?: boolean
  listed?(tools: readonly { annotations?: unknown }[]): void
}

/** One JSON-RPC answer with its `result.tools` held to `toolsForCaller`. */
function filteredMessage(message: unknown, place: CallerPlace | null, how: ForCaller = {}): unknown {
  if (typeof message !== 'object' || message === null) return message
  const result = (message as { result?: unknown }).result
  if (typeof result !== 'object' || result === null || !Array.isArray((result as { tools?: unknown }).tools)) return message
  const tools = (result as { tools: { acts?: unknown; annotations?: unknown }[] }).tools
  how.listed?.(tools)
  return { ...(message as object), result: { ...(result as object), tools: toolsForCaller(tools, place as Parameters<typeof toolsForCaller>[1], how.module) } }
}

/**
 * A door's answer to `tools/list`, with every tool marked `acts: 'caller-step'` left out unless the caller's place has
 * a step (protocol 2.124.0, `toolsForCaller`): the host's own proxied doors filter as the protocol's doors do. JSON
 * or an event stream of JSON; the place is asked only when such a tool is listed. Null when the answer is not text
 * this can read (encoded), which then passes as it came.
 */
export async function forCaller(answer: Response, placeOf: () => Promise<CallerPlace | null>, how: ForCaller = {}): Promise<string | null> {
  if (answer.headers.get('content-encoding')) return null
  const text = await answer.text()
  /* 2.126.0: a caller-draft tool (2.138.0: or caller-space), or a caller that may only read (`how.ask`), is asked about too; the listing is kept either way. */
  const asks = text.includes(CALLER_STEP) || text.includes(CALLER_DRAFT) || text.includes(CALLER_SPACE) || how.ask === true
  if (!asks) {
    /* Nothing to filter: the listing is only kept, and passes as it came. */
    if (how.listed) for (const raw of (answer.headers.get('content-type') ?? '').includes('text/event-stream') ? text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()) : [text]) {
      try {
        const said = JSON.parse(raw) as unknown
        for (const one of Array.isArray(said) ? said : [said]) filteredMessage(one, null, { listed: how.listed })
      } catch {
        /* not JSON: nothing kept */
      }
    }
    return text
  }
  const place = await placeOf().catch(() => null)
  const json = (raw: string): string | null => {
    try {
      const said = JSON.parse(raw) as unknown
      return JSON.stringify(Array.isArray(said) ? said.map((one) => filteredMessage(one, place, how)) : filteredMessage(said, place, how))
    } catch {
      return null
    }
  }
  if ((answer.headers.get('content-type') ?? '').includes('text/event-stream')) {
    return text
      .split('\n')
      .map((line) => (line.startsWith('data:') ? `data: ${json(line.slice(5).trim()) ?? line.slice(5).trim()}` : line))
      .join('\n')
  }
  return json(text) ?? text
}

/** Wait, or stop waiting when the client gives up. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((wake) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      wake()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * A refusal at an MCP door, as JSON-RPC: the same status and sentence, as an error an MCP client
 * shows, answering the request's id when it had one. Read only from a request that is not being
 * forwarded.
 */
async function asRpcError(request: Request, response: Response): Promise<Response> {
  const why = (await response.text()).trim()
  let id: unknown = null
  if (request.method.toUpperCase() === 'POST') {
    const body = (await request.json().catch(() => null)) as { id?: unknown } | null
    if (body && !Array.isArray(body) && (typeof body.id === 'string' || typeof body.id === 'number')) id = body.id
  }
  const headers = new Headers(response.headers)
  headers.set('content-type', 'application/json')
  return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: why } }), { status: response.status, headers })
}

/** What an identity is kept under: the id, or `id@version`. */
function keyOf(wanted: Wanted): string {
  return wanted.version ? `${wanted.id}@${wanted.version}` : wanted.id
}

/** The same refusal, sandboxed. */
function sandbox(response: Response): Response {
  const headers = new Headers(response.headers)
  headers.set('content-security-policy', 'sandbox')
  return new Response(response.body, { status: response.status, headers })
}

/* ------------------------------------------------------------------------ *
 * Sockets
 * ------------------------------------------------------------------------ */

/** The part of Bun's `ServerWebSocket` the relay uses. */
export interface ClientSocket {
  readonly data: SocketData
  send(data: string | ArrayBuffer | Uint8Array): number
  close(code?: number, reason?: string): void
  /** Bytes queued to the client and not yet sent. */
  getBufferedAmount(): number
}

/** What a relayed client socket carries: the module's side, the client once it opened, and what arrived before. */
export interface SocketData {
  relay: true
  upstream: WebSocket
  /** The client, from its `open` on. */
  client: ClientSocket | null
  /** Messages from the module that arrived before the client's `open`. */
  early: Array<string | ArrayBuffer>
  /** Their bytes, held to `SOCKET_BUFFER_MOST` with the rest. */
  earlyBytes: number
}

/** A message's size in bytes, near enough to bound a buffer by. */
function bytesOf(payload: string | ArrayBuffer | Uint8Array): number {
  return typeof payload === 'string' ? payload.length * 2 : payload.byteLength
}

/** Close both sides of a relay whose reader fell too far behind. */
function tooFarBehind(data: SocketData): void {
  const why = 'The other side could not keep up, so the connection was closed.'
  try {
    data.upstream.close(1013, why)
  } catch {
    /* Already closing. */
  }
  try {
    data.client?.close(1013, why)
  } catch {
    /* Already closed. */
  }
}

/** Whether a close code may be sent by an endpoint (1005, 1006 and 1015 may only be reported). */
function sendable(code: number): number {
  if (code === 1000 || (code >= 1001 && code <= 1003) || (code >= 1007 && code <= 1014) || (code >= 3000 && code <= 4999)) return code
  return code === 1005 ? 1000 : 1011
}

/**
 * The relay between a client socket and the module's, for Bun.serve's `websocket` handlers. Frames
 * go through as they are, text as text and binary as binary. Either side closing closes the
 * other, with its code when that code may be sent.
 */
export const moduleSockets = {
  /**
   * The data a client socket is upgraded with, once the module's side is open. The module's side is
   * wired now, before the client is upgraded, so nothing it sends in between is lost.
   */
  data(upstream: WebSocket): SocketData {
    const data: SocketData = { relay: true, upstream, client: null, early: [], earlyBytes: 0 }
    upstream.addEventListener('message', (event) => {
      const payload = event.data as string | ArrayBuffer
      if (data.client) {
        /* -1 is queued behind backpressure, 0 dropped: either way the client is behind. */
        const sent = data.client.send(payload)
        if (sent === 0 || data.client.getBufferedAmount() > SOCKET_BUFFER_MOST) tooFarBehind(data)
        return
      }
      data.earlyBytes += bytesOf(payload)
      if (data.early.length >= SOCKET_QUEUE_MOST || data.earlyBytes > SOCKET_BUFFER_MOST) {
        try {
          upstream.close(1011, 'The page did not open in time.')
        } catch {
          /* Already closing. */
        }
        return
      }
      data.early.push(payload)
    })
    upstream.addEventListener('close', (event) => {
      try {
        data.client?.close(sendable(event.code), event.reason)
      } catch {
        /* Already closed. */
      }
    })
    return data
  },

  open(socket: ClientSocket): void {
    socket.data.client = socket
    for (const payload of socket.data.early.splice(0)) socket.send(payload)
    socket.data.earlyBytes = 0
    /* The module may have closed while the client was being upgraded. */
    const state = socket.data.upstream.readyState
    if (state === 2 || state === 3) socket.close(1011, 'The module closed the connection.')
  },

  message(socket: ClientSocket, message: string | Buffer | Uint8Array): void {
    const upstream = socket.data.upstream
    if (upstream.readyState !== 1) return
    upstream.send(typeof message === 'string' ? message : new Uint8Array(message))
    /* The module is not reading what the client sends: bounded, as the other way round. */
    if (upstream.bufferedAmount > SOCKET_BUFFER_MOST) tooFarBehind(socket.data)
  },

  close(socket: ClientSocket, code: number, reason: string): void {
    socket.data.client = null
    const upstream = socket.data.upstream
    if (upstream.readyState === 2 || upstream.readyState === 3) return
    try {
      upstream.close(sendable(code), reason)
    } catch {
      /* Already closed. */
    }
  },
}

