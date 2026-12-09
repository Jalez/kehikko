import { answerOf, questionOf } from '../base/repeats.ts'
import { tagOf, untraced, type Tag, type Unnumbered } from '../base/traffic.ts'
import { errorText, type LogLevel } from '../../src/shared/logLine.ts'
import { routeOf, sameVersion } from '../../src/shared/moduleAddress.ts'
import { ModuleProxy, refused, type ProxyTarget, type SocketData, type Wanted } from './moduleProxy.ts'

/**
 * The module relay's own server: what answers a module's addresses on `::1`, on a thread of its own
 * (`relayWorker.ts`, started by `relay.ts`).
 *
 * ## Why it is not on the host's main thread
 *
 * A module's terminal is a WebSocket on its frame address, relayed frame by frame (`moduleSockets`).
 * On the host's one event loop every keystroke and every echo waited behind whatever else that loop
 * was doing: a sweep, a big project's read, a sync step. A stall of a second froze every terminal for
 * a second. The data plane must never share a loop with the control plane, so the relay runs here, in
 * a Worker, and the main thread is never on a frame's path.
 *
 * Bun cannot hand an upgraded socket to another thread (a `ServerWebSocket` cannot be posted or
 * transferred), so the thread that relays a socket has to be the one that accepted it. That is why
 * this thread owns a listener: `::1` at the host's port. `*.localhost` resolves to `::1` first
 * (`server.ts`), so every frame's address arrives here; the main thread keeps `127.0.0.1`, where the
 * page is. A frame request that does arrive on `127.0.0.1` is still relayed there, as before.
 *
 * ## What it answers, and what it hands on
 *
 *  - A frame's address (HTTP and WebSocket), the page's self-check under a frame name, and a
 *    program's WebSocket at `/m/<id>/…`: answered here by the same `ModuleProxy`, with the same
 *    identity check, start-token check, header rewriting, sandboxing and bounded relay.
 *  - Everything else that reaches `::1` (a program that said `localhost`, a door call at `/m/<id>/mcp`,
 *    which the host may hold or wake a module for): forwarded as it is to the main thread's own
 *    listener, with `Host` and every header kept, so the guard judges it exactly as before. The
 *    connection's real client is said in `PEER_HEADER`, believed only beside this start's secret
 *    (`RELAY_HEADER`, `peerOf` in `relay.ts`) and removed before any route sees it.
 *
 * ## Where a module is
 *
 * The main thread pushes the routing table (`RoutingTable`) whenever the registrations are read, and
 * a module's address is read from it without asking anybody. Only a module the table does not know,
 * or one that did not answer as itself where the table said (`fresh`, a module that moved), is asked
 * of the main thread, once per handshake or request and never per frame, and given up on after
 * `ASK_MS`.
 */

/** Believed only with this start's secret beside it: the relay forwarded this request. */
export const RELAY_HEADER = 'x-kehikot-relay'
/** `<address> <port>` of the connection the relay forwarded the request from. */
export const PEER_HEADER = 'x-kehikot-relay-peer'

/** How long a lookup asked of the main thread is waited for before the table's answer is used. */
export const ASK_MS = 3_000

/** How often what this thread did is told to the main thread's record of traffic, at most. */
export const TRAFFIC_EVERY_MS = 100

/** Where each module and each running pinned version answers, as the main thread last saw it. */
export interface RoutingTable {
  modules: Record<string, ProxyTarget>
  versions: Array<{ id: string; tag: string } & ProxyTarget>
}

/** One request this thread answered, as much as the main thread needs to file it (`receivedRow`). */
export interface RelayReceived {
  at: number
  ms: number
  method: string
  url: string
  /** The request headers the record reads: `origin`, `sec-fetch-site`, `content-length`. */
  headers: Record<string, string>
  status: number
  /** The answer's `content-length`, when it said one. */
  length: string | null
  tag: Tag
  client: { address: string; port: number } | null
  /** A read's prints (`questionOf`, `answerOf`), when it was one the watch compares. */
  read?: { question: string; answer: string }
}

export type ToRelay =
  | { type: 'init'; port: number; check: string; own: string[]; secret: string; table: RoutingTable }
  | { type: 'routes'; table: RoutingTable }
  | { type: 'target'; n: number; target: ProxyTarget | null }

export type FromRelay =
  | { type: 'listening' }
  | { type: 'failed'; why: string }
  | { type: 'target'; n: number; wanted: Wanted; fresh: boolean }
  | { type: 'traffic'; calls: Unnumbered[]; received: RelayReceived[] }
  | { type: 'log'; level: LogLevel; area: string; line: string }

/** Where the relay's lines go: the host's log (`hostLog`, the same shape `routeFailure.ts` writes to). */
export interface RelayLog {
  write(level: LogLevel, area: string, message: string): void
}

/** A relayed request that threw: one ERROR line with its stack, and a refusal in words, as the proxy's others are. */
function relayFailed(error: unknown, method: string, path: string, log: RelayLog): Response {
  log.write('error', 'route', `${method.toUpperCase()} ${path} failed: ${errorText(error, 16)}`)
  const said = (error instanceof Error ? error.message : String(error)).trim().replace(/\s+/g, ' ') || 'an unknown error'
  return refused(500, `Kehikot failed while relaying ${method.toUpperCase()} ${path}: ${said}`.slice(0, 300))
}

/** Where the table says a module (or a pinned version of it) answers; undefined when it does not know. */
export function lookup(table: RoutingTable, wanted: Wanted): ProxyTarget | undefined {
  if (wanted.version) {
    const tag = wanted.version
    const one = table.versions.find((run) => run.id === wanted.id && sameVersion(tag, run.tag))
    return one ? { origin: one.origin, token: one.token } : undefined
  }
  return table.modules[wanted.id]
}

/** The part of Bun's server the front uses. */
export interface FrontServer {
  upgrade(request: Request, options: { data: SocketData; headers?: Record<string, string> }): boolean
  requestIP(request: Request): { address: string; port: number } | null
  timeout(request: Request, seconds: number): void
}

export interface FrontDeps {
  /** The host's port: the main thread listens on `127.0.0.1` at it, and frame addresses carry it. */
  port: number
  /** What the page's self-check is answered with (`ADDRESS_CHECK_PATH`). */
  check: string
  /** This host's own names (`OWN.hosts`): a program's address is held to them. */
  own: Iterable<string>
  secret: string
  /** Ask the main thread where a module answers; undefined when it did not answer in time. */
  ask(wanted: Wanted, fresh: boolean): Promise<ProxyTarget | null | undefined>
  /** One request answered here, for the record of traffic. */
  heard?(received: RelayReceived): void
  log: RelayLog
  fetch?: typeof fetch
  /** Where forwarded requests go; the main thread's listener by default. */
  mainOrigin?: string
}

const RECORDED = ['origin', 'sec-fetch-site', 'content-length']

export class RelayFront {
  readonly #deps: FrontDeps
  readonly #own: ReadonlySet<string>
  readonly #fetch: typeof fetch
  readonly #main: string
  #table: RoutingTable
  readonly proxy: ModuleProxy

  constructor(deps: FrontDeps, table: RoutingTable = { modules: {}, versions: [] }) {
    this.#deps = deps
    this.#own = new Set(deps.own)
    this.#fetch = deps.fetch ?? fetch
    this.#main = deps.mainOrigin ?? `http://127.0.0.1:${deps.port}`
    this.#table = table
    this.proxy = new ModuleProxy({
      port: deps.port,
      check: deps.check,
      fetch: this.#fetch,
      target: (wanted, fresh) => this.#target(wanted, fresh),
    })
  }

  /** The main thread's latest table. What was found of a module whose address or token changed is asked again. */
  routes(table: RoutingTable): void {
    for (const [id, was] of Object.entries(this.#table.modules)) {
      const now = table.modules[id]
      if (!now || now.origin !== was.origin || now.token !== was.token) this.proxy.forget(id)
    }
    this.#table = table
  }

  async #target(wanted: Wanted, fresh: boolean): Promise<ProxyTarget | null> {
    const known = lookup(this.#table, wanted)
    if (known && !fresh) return known
    const asked = await this.#deps.ask(wanted, fresh)
    if (asked === undefined) return known ?? null
    /* What the main thread said is the newest there is: kept until its next table. */
    if (!wanted.version) {
      const modules = { ...this.#table.modules }
      if (asked) modules[wanted.id] = asked
      else delete modules[wanted.id]
      this.#table = { ...this.#table, modules }
    }
    return asked
  }

  /** Every request on this thread's listener: relayed to a module, or forwarded to the main thread. */
  async fetch(request: Request, server: FrontServer): Promise<Response | undefined> {
    const at = Date.now()
    const began = performance.now()
    const url = new URL(request.url)
    const host = request.headers.get('host')
    const socket = request.headers.get('upgrade')?.toLowerCase() === 'websocket'
    /* A door call (HTTP at a program's address) may be held or wake a module: that is the main thread's to decide. */
    if (routeOf(host, url.pathname)?.kind === 'machine' && !socket) return this.#forward(request, server)
    /* Nothing a module sends is answered by the main thread: no idle timeout here either, as there. */
    const patient = (asked: Request) => server.timeout(asked, 0)
    let answer: Response | 'upgraded' | null
    try {
      answer = await this.proxy.handle(request, server, this.#own, patient)
    } catch (error) {
      answer = relayFailed(error, request.method, url.pathname, this.#deps.log)
    }
    if (answer === 'upgraded') return undefined
    if (answer === null) return this.#forward(request, server)
    if (this.#deps.heard) this.#heard(request, answer, server, at, performance.now() - began, this.#deps.heard)
    return answer
  }

  /** What the main thread files of one answered request (`receivedRow`, and the watch on reads answered the same: `repeats.ts`). */
  #heard(request: Request, answer: Response, server: FrontServer, at: number, ms: number, heard: (received: RelayReceived) => void): void {
    const client = server.requestIP(request)
    const headers: Record<string, string> = {}
    for (const name of RECORDED) {
      const value = request.headers.get(name)
      if (value !== null) headers[name] = value
    }
    const one: RelayReceived = {
      at,
      ms,
      method: request.method,
      url: request.url,
      headers,
      status: answer.status,
      length: answer.headers.get('content-length'),
      tag: tagOf(request),
      client: client ? { address: client.address, port: client.port } : null,
    }
    const question = questionOf(request)
    const said = question ? answerOf(answer) : null
    if (!question || !said) return heard(one)
    void Promise.all([question, said]).then(
      ([asked, answered]) => heard({ ...one, read: { question: asked, answer: answered } }),
      () => heard(one),
    )
  }

  /** The request as it came, to the main thread's listener, saying who sent it. Never recorded here: the main thread records it. */
  async #forward(request: Request, server: FrontServer): Promise<Response> {
    server.timeout(request, 0)
    const url = new URL(request.url)
    const headers = new Headers(request.headers)
    const client = server.requestIP(request)
    headers.set(RELAY_HEADER, this.#deps.secret)
    if (client) headers.set(PEER_HEADER, `${client.address} ${client.port}`)
    else headers.delete(PEER_HEADER)
    const method = request.method.toUpperCase()
    const init: RequestInit & { duplex?: 'half'; decompress?: boolean } = {
      method,
      headers,
      redirect: 'manual',
      signal: request.signal,
      decompress: false,
    }
    if (method !== 'GET' && method !== 'HEAD' && request.body) {
      init.body = request.body
      init.duplex = 'half'
    }
    try {
      return await untraced(() => this.#fetch(`${this.#main}${url.pathname}${url.search}`, init))
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return new Response(null, { status: 499 })
      return relayFailed(error, request.method, url.pathname, this.#deps.log)
    }
  }
}
