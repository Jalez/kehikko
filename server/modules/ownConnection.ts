import http, { type ClientRequest, type IncomingMessage } from 'node:http'
import https from 'node:https'

import { recordedHere } from '../base/traffic.ts'

/**
 * One request to a module on a TCP connection of its own, for what must never wait behind anything
 * else the host has open: the check of who answers at a module's address (`identify` in
 * `moduleProxy.ts`, the sweep's `fetchManifest`, the health door's `probe`) and the event streams the
 * host relays (`holdsOpen`).
 *
 * ## Why not `fetch`
 *
 * Bun's `fetch` runs at most 256 requests at once (`BUN_CONFIG_MAX_HTTP_REQUESTS`, read only when the
 * process starts); the next one waits, unsent, until one of those ends. A request whose answer is an
 * event stream does not end: every agent's MCP client holds its door's listening stream open for the
 * whole conversation (a `GET` of `/mcp`, protocol 2.62.0), one per module door, all relayed by this
 * host, and a module's page holds its own. Thirteen agent conversations with twenty doors each are past
 * 256. From then on every new `fetch` of the host's — the manifest check before a door call, the
 * sweep, the call itself — waited for a stream to close, timed out, and twelve idle modules were called
 * slow for half an hour at once (#685).
 *
 * ## Why `node:http`
 *
 * Bun's `node:http` client is not counted against `fetch`'s 256 (measured on Bun 1.4.4: with 256
 * `fetch` streams held, a `node:http` request answers in under 20 ms while a `fetch` times out; 300
 * `node:http` event streams open and close cleanly beside them). It is the platform's HTTP/1.1 client,
 * so the framing is the platform's, not ours. Its agent keeps no connection alive: each request opens
 * its own and is gone when its answer is, so nothing is pooled and nothing queues.
 *
 * ## What it says when there is no answer
 *
 * A failure is an `Unanswered`, which says in which phase it came — the connection (`connect`), or the
 * answer's status and headers once connected (`response`) — and how long each took. Its `name` is what
 * `silenceOf` (`liveness.ts`) reads, as `fetch`'s would be: `TimeoutError` when a deadline passed,
 * `AbortError` when the caller gave up, `ConnectionError` when nothing took the connection or it
 * dropped. Bytes pass as the module sent them: nothing is decompressed.
 */

/** Where a request was when it ended without an answer. */
export type Phase = 'connect' | 'response'

/** A request that got no answer, and where and when it ended. */
export class Unanswered extends Error {
  constructor(
    name: 'TimeoutError' | 'AbortError' | 'ConnectionError',
    message: string,
    readonly phase: Phase,
    /** Milliseconds until the connection was taken, or null when it never was. */
    readonly connectedMs: number | null,
    /** Milliseconds from the start until it ended. */
    readonly tookMs: number,
  ) {
    super(message)
    this.name = name
  }
}

/** What a request says, as `fetch` would be told, and its two deadlines. */
export interface OwnInit {
  method?: string
  headers?: HeadersInit
  body?: string | null
  signal?: AbortSignal | null
  /** How long the connection may take, from the start. Absent: no limit of its own. */
  connectMs?: number
  /** How long until the answer's status and headers have arrived, from the start. Absent: the module's to answer. */
  headMs?: number
}

/** The bytes queued for the reader before the module's answer is paused until it reads. */
const QUEUED_MOST = 64 * 1024

/** One connection per request, never kept: a stream holds its own, and a check never waits for one. */
const AGENTS = {
  http: new http.Agent({ keepAlive: false, maxSockets: Infinity }),
  https: new https.Agent({ keepAlive: false, maxSockets: Infinity }),
}

/**
 * Whether a request is for an answer that stays open at the module's pace: a `GET` asking for an
 * event stream (an MCP listening stream, a page's `EventSource`). Those are relayed on a connection
 * of their own.
 */
export function holdsOpen(method: string, headers: Headers): boolean {
  return method.toUpperCase() === 'GET' && (headers.get('accept') ?? '').includes('text/event-stream')
}

/** An answer's headers as `fetch` gives them: every value, repeated ones (`set-cookie`) appended. */
function headersOf(raw: readonly string[]): Headers {
  const headers = new Headers()
  for (let i = 0; i + 1 < raw.length; i += 2) headers.append(raw[i]!, raw[i + 1]!)
  return headers
}

/** One request on its own connection, from the connect to the last byte of its answer. */
class OwnRequest {
  readonly #url: URL
  readonly #init: OwnInit
  readonly #resolve: (response: Response) => void
  readonly #reject: (error: Unanswered) => void
  readonly #began = performance.now()
  readonly #timers: ReturnType<typeof setTimeout>[] = []
  #request: ClientRequest | null = null
  #answer: IncomingMessage | null = null
  #reader: ReadableStreamDefaultController<Uint8Array> | null = null
  #phase: Phase = 'connect'
  #connectedMs: number | null = null
  /** The answer's head has arrived and the promise is resolved. */
  #settled = false
  /** Nothing more happens: the answer ended, failed or was given up. */
  #finished = false
  readonly #aborted = () => this.#fail('AbortError', 'the request was given up')

  constructor(url: URL, init: OwnInit, resolve: (response: Response) => void, reject: (error: Unanswered) => void) {
    this.#url = url
    this.#init = init
    this.#resolve = resolve
    this.#reject = reject
  }

  #since(): number {
    return Math.round((performance.now() - this.#began) * 10) / 10
  }

  start(): void {
    const { signal, connectMs, headMs, body } = this.#init
    if (signal?.aborted) return this.#aborted()
    signal?.addEventListener('abort', this.#aborted, { once: true })
    this.#deadline(connectMs, () => this.#phase === 'connect', `no connection within ${connectMs} ms`)
    this.#deadline(headMs, () => !this.#settled, `no answer within ${headMs} ms`)
    const secure = this.#url.protocol === 'https:'
    const request = (secure ? https : http).request(this.#url, {
      method: (this.#init.method ?? 'GET').toUpperCase(),
      headers: Object.fromEntries(new Headers(this.#init.headers)),
      agent: secure ? AGENTS.https : AGENTS.http,
    })
    this.#request = request
    request.on('socket', (socket) => (socket.connecting ? socket.once('connect', () => this.#connected()) : this.#connected()))
    request.on('response', (answer) => this.#respond(answer))
    request.on('error', (error: Error & { code?: string }) => this.#fail('ConnectionError', this.#phase === 'connect' ? `nothing took the connection (${error.code ?? error.message})` : error.message))
    request.end(body ?? undefined)
  }

  #connected(): void {
    if (this.#phase !== 'connect') return
    this.#connectedMs = this.#since()
    this.#phase = 'response'
  }

  #deadline(ms: number | undefined, still: () => boolean, why: string): void {
    if (ms === undefined) return
    this.#timers.push(setTimeout(() => still() && this.#fail('TimeoutError', why), Math.max(0, ms)))
  }

  /** Everything let go: the timers, the signal and the connection. */
  #close(): void {
    this.#finished = true
    for (const timer of this.#timers) clearTimeout(timer)
    this.#init.signal?.removeEventListener('abort', this.#aborted)
    this.#request?.destroy()
  }

  #fail(name: 'TimeoutError' | 'AbortError' | 'ConnectionError', why: string): void {
    if (this.#finished) return
    const error = new Unanswered(name, `${this.#url.origin}: ${why}`, this.#phase, this.#connectedMs, this.#since())
    this.#close()
    if (!this.#settled) {
      this.#settled = true
      this.#reject(error)
      return
    }
    try {
      this.#reader?.error(error)
    } catch {
      /* The reader is gone. */
    }
  }

  #respond(answer: IncomingMessage): void {
    if (this.#finished) return void answer.destroy()
    this.#connected()
    this.#answer = answer
    this.#settled = true
    for (const timer of this.#timers) clearTimeout(timer)
    const status = answer.statusCode ?? 502
    const init = { status, statusText: answer.statusMessage ?? '', headers: headersOf(answer.rawHeaders) }
    if (this.#init.method?.toUpperCase() === 'HEAD' || status === 204 || status === 304) {
      this.#close()
      return this.#resolve(new Response(null, init))
    }
    const body = new ReadableStream<Uint8Array>(
      {
        start: (controller) => void (this.#reader = controller),
        pull: () => void this.#answer?.resume(),
        cancel: () => this.#close(),
      },
      new ByteLengthQueuingStrategy({ highWaterMark: QUEUED_MOST }),
    )
    answer.on('data', (chunk: Buffer) => this.#deliver(chunk))
    answer.on('end', () => this.#ended())
    answer.on('close', () => this.#fail('ConnectionError', 'the connection closed before the answer ended'))
    this.#resolve(new Response(body, init))
  }

  #deliver(chunk: Buffer): void {
    if (this.#finished || !this.#reader) return
    this.#reader.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
    if ((this.#reader.desiredSize ?? 1) <= 0) this.#answer?.pause()
  }

  #ended(): void {
    if (this.#finished) return
    const reader = this.#reader
    this.#close()
    reader?.close()
  }
}

/**
 * `fetch`, on a connection of its own (see the top of this file). Resolves once the answer's status
 * and headers arrived, with its body streaming as it comes; rejects with an `Unanswered`.
 */
export function ownConnection(input: string | URL, init: OwnInit = {}): Promise<Response> {
  return new Promise<Response>((resolve, reject) => new OwnRequest(new URL(String(input)), init, resolve, reject).start())
}

/** `fetch`'s arguments, with the two deadlines `ownConnection` keeps (a plain `fetch` ignores them). */
export type CheckInit = RequestInit & { connectMs?: number; headMs?: number }

/**
 * `ownConnection` called as `fetch` is: the client of every check the host makes of a module — the
 * door's manifest check, the sweep's manifests (`fetchManifest`), the health door (`probe`) — and of
 * the streams it relays. Only what those send is carried: a method, headers, a string body, a signal.
 * Redirects are never followed (a check reads the answer it got). Every call is filed in the record of
 * traffic as a `fetch` would be (`recordedHere`), with the reason it is asked under.
 */
export const ownFetch = recordedHere(((input: string | URL | Request, init: CheckInit = {}) =>
  ownConnection(input instanceof Request ? input.url : String(input), {
    method: init.method ?? 'GET',
    ...(init.headers ? { headers: init.headers } : {}),
    body: typeof init.body === 'string' ? init.body : null,
    signal: init.signal ?? null,
    ...(init.connectMs !== undefined ? { connectMs: init.connectMs } : {}),
    ...(init.headMs !== undefined ? { headMs: init.headMs } : {}),
  })) as typeof fetch)

/** How many connections this host holds open to modules on its own, right now: a relayed stream's, a check's. */
export function ownSockets(): number {
  let open = 0
  for (const agent of Object.values(AGENTS)) for (const list of Object.values(agent.sockets)) open += list?.length ?? 0
  return open
}
