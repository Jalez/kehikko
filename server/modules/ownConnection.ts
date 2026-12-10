import type { Socket } from 'bun'

/**
 * One HTTP/1.1 request to a module over a TCP connection of its own, for what must never wait behind
 * anything else the host has open: the check of who answers at a module's address (`identify` in
 * `moduleProxy.ts`) and the event streams the host relays (`holdsOpen`).
 *
 * ## Why not `fetch`
 *
 * Bun's `fetch` runs at most 256 requests at once (`BUN_CONFIG_MAX_HTTP_REQUESTS`); the next one
 * waits, unsent, until one of those ends. A request whose answer is an event stream does not end:
 * every agent's MCP client holds its door's listening stream open for the whole conversation (a `GET`
 * of `/mcp`, protocol 2.62.0), one per module door, all relayed by this host, and a module's page holds
 * its own. Thirteen agent conversations with twenty doors each are past 256. From then on every new
 * `fetch` of the host's — the manifest check before a door call, the call itself — waited for a stream
 * to close, timed out, and twelve idle modules were called slow for half an hour at once (#685).
 *
 * So the requests that must not wait do not go through that pool at all: each opens its own
 * connection, says `connection: close`, and is gone when its answer is. Nothing is pooled and nothing
 * queues. The streams no longer fill `fetch`'s pool, so the host's ordinary requests do not wait
 * either.
 *
 * ## What it says when there is no answer
 *
 * A failure is an `Unanswered`, which says in which phase it came — the connection (`connect`), or the
 * answer's status and headers once connected (`response`) — and how long each took. Its `name` is what
 * `silenceOf` (`liveness.ts`) reads, as `fetch`'s would be: `TimeoutError` when a deadline passed,
 * `AbortError` when the caller gave up, `ConnectionError` when nothing took the connection or it
 * dropped. Bytes pass as the module sent them: nothing is decoded but the chunked framing.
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

/** The most bytes of an answer's status line and headers. More, and the connection is dropped. */
export const HEAD_MOST = 64 * 1024

/** The bytes queued for the reader before the connection is paused until it reads. */
const QUEUED_MOST = 64 * 1024

/**
 * Whether a request is for an answer that stays open at the module's pace: a `GET` asking for an
 * event stream (an MCP listening stream, a page's `EventSource`). Those are relayed over a connection
 * of their own.
 */
export function holdsOpen(method: string, headers: Headers): boolean {
  return method.toUpperCase() === 'GET' && (headers.get('accept') ?? '').includes('text/event-stream')
}

const CRLF = new Uint8Array([13, 10])
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Where `needle` first is in `bytes`, from `from`, or -1. */
function indexOf(bytes: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= bytes.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (bytes[i + j] !== needle[j]) continue outer
    return i
  }
  return -1
}

function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

/** An answer's status line and headers, parsed, or null when they are not HTTP/1.x. */
export function parseHead(text: string): { status: number; statusText: string; headers: Headers } | null {
  const lines = text.split('\r\n')
  const status = /^HTTP\/1\.[01] (\d{3})(?: (.*))?$/.exec(lines[0] ?? '')
  if (!status) return null
  const headers = new Headers()
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':')
    /* A folded or nameless line is not HTTP/1.1 (RFC 9112 §5.2): refused, never guessed at. */
    if (colon <= 0 || line[0] === ' ' || line[0] === '\t') return null
    try {
      headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim())
    } catch {
      return null
    }
  }
  return { status: Number(status[1]), statusText: status[2] ?? '', headers }
}

/**
 * An answer's body, unframed (RFC 9112 §6): `push` takes bytes off the wire and returns the body's
 * bytes in them and whether the body is complete. Chunked, a length, or until the connection closes.
 */
export class Unframe {
  #mode: 'chunked' | 'length' | 'close'
  #left: number
  #state: 'size' | 'data' | 'data-end' | 'trailer' | 'done' = 'size'
  #line: Uint8Array = new Uint8Array(0)

  constructor(headers: Headers, bodiless: boolean) {
    const length = headers.get('content-length')
    if (bodiless) {
      this.#mode = 'length'
      this.#left = 0
    } else if ((headers.get('transfer-encoding') ?? '').toLowerCase().includes('chunked')) {
      this.#mode = 'chunked'
      this.#left = 0
    } else if (length !== null && /^\d+$/.test(length.trim())) {
      this.#mode = 'length'
      this.#left = Number(length.trim())
    } else {
      this.#mode = 'close'
      this.#left = Infinity
    }
    if (this.#mode === 'length' && this.#left === 0) this.#state = 'done'
  }

  /** Whether the body is complete. */
  get done(): boolean {
    return this.#state === 'done'
  }

  /** Whether the body ends only when the connection does. */
  get untilClose(): boolean {
    return this.#mode === 'close'
  }

  push(bytes: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = []
    if (this.#mode !== 'chunked') {
      if (this.#state === 'done') return out
      const take = Math.min(bytes.length, this.#left)
      if (take > 0) out.push(bytes.subarray(0, take))
      this.#left -= take
      if (this.#left === 0) this.#state = 'done'
      return out
    }
    let at = 0
    while (at < bytes.length && this.#state !== 'done') {
      if (this.#state === 'data') {
        const take = Math.min(bytes.length - at, this.#left)
        out.push(bytes.subarray(at, at + take))
        at += take
        this.#left -= take
        if (this.#left === 0) this.#state = 'data-end'
        continue
      }
      /* A size line, the CRLF after a chunk, or a trailer line: read up to the next CRLF. */
      const rest = joined(this.#line, bytes.subarray(at))
      const end = indexOf(rest, CRLF)
      if (end < 0) {
        if (rest.length > HEAD_MOST) throw new Error('a chunk line too long')
        this.#line = rest
        return out
      }
      at += end + 2 - this.#line.length
      const line = decoder.decode(rest.subarray(0, end))
      this.#line = new Uint8Array(0)
      if (this.#state === 'data-end') {
        if (line !== '') throw new Error('a chunk not followed by CRLF')
        this.#state = 'size'
      } else if (this.#state === 'size') {
        const size = /^([0-9a-fA-F]+)(?:;.*)?$/.exec(line.trim())
        if (!size) throw new Error('a chunk size that is not one')
        this.#left = parseInt(size[1]!, 16)
        this.#state = this.#left === 0 ? 'trailer' : 'data'
      } else if (line === '') {
        this.#state = 'done'
      }
    }
    return out
  }
}

/** The request as bytes: the request line, the headers with `host` and `connection: close`, and the body. */
function requestBytes(url: URL, method: string, init: OwnInit): Uint8Array {
  const headers = new Headers(init.headers)
  headers.set('host', url.host)
  headers.set('connection', 'close')
  headers.delete('transfer-encoding')
  const body = init.body ?? null
  if (body !== null) headers.set('content-length', String(encoder.encode(body).length))
  else headers.delete('content-length')
  let text = `${method} ${url.pathname}${url.search} HTTP/1.1\r\n`
  for (const [name, value] of headers) text += `${name}: ${value}\r\n`
  return encoder.encode(`${text}\r\n${body ?? ''}`)
}

/**
 * `fetch`, over a connection of its own (see the top of this file). Resolves once the answer's status
 * and headers arrived, with its body streaming as it comes; rejects with an `Unanswered`.
 */
export function ownConnection(input: string | URL, init: OwnInit = {}): Promise<Response> {
  const url = new URL(String(input))
  const method = (init.method ?? 'GET').toUpperCase()
  const bodiless = method === 'HEAD'
  const began = performance.now()
  const since = () => Math.round((performance.now() - began) * 10) / 10

  return new Promise<Response>((resolve, reject) => {
    let phase: Phase = 'connect'
    let connectedMs: number | null = null
    let socket: Socket | null = null
    let settled = false
    let finished = false
    let head: Uint8Array = new Uint8Array(0)
    let unframe: Unframe | null = null
    let reader: ReadableStreamDefaultController<Uint8Array> | null = null
    let unsent: Uint8Array | null = null
    const timers: ReturnType<typeof setTimeout>[] = []

    const close = () => {
      finished = true
      for (const timer of timers) clearTimeout(timer)
      init.signal?.removeEventListener('abort', aborted)
      try {
        socket?.terminate()
      } catch {
        /* Already closed. */
      }
    }
    const fail = (name: 'TimeoutError' | 'AbortError' | 'ConnectionError', why: string) => {
      if (finished) return
      const error = new Unanswered(name, `${url.origin}: ${why}`, phase, connectedMs, since())
      close()
      if (!settled) {
        settled = true
        reject(error)
      } else {
        try {
          reader?.error(error)
        } catch {
          /* The reader is gone. */
        }
      }
    }
    function aborted() {
      fail('AbortError', 'the request was given up')
    }
    const deadline = (ms: number | undefined, still: () => boolean, why: string) => {
      if (ms === undefined) return
      timers.push(setTimeout(() => still() && fail('TimeoutError', why), Math.max(0, ms)))
    }
    if (init.signal?.aborted) return aborted()
    init.signal?.addEventListener('abort', aborted, { once: true })
    deadline(init.connectMs, () => phase === 'connect', `no connection within ${init.connectMs} ms`)
    deadline(init.headMs, () => !settled, `no answer within ${init.headMs} ms`)

    const deliver = (bytes: Uint8Array) => {
      for (const part of unframe!.push(bytes)) if (part.length) reader!.enqueue(part)
      if (unframe!.done) {
        close()
        reader!.close()
      } else if ((reader!.desiredSize ?? 1) <= 0) socket?.pause()
    }
    const answered = (): void => {
      const end = indexOf(head, new Uint8Array([13, 10, 13, 10]))
      if (end < 0) {
        if (head.length > HEAD_MOST) fail('ConnectionError', 'an answer whose headers are too long')
        return
      }
      const parsed = parseHead(decoder.decode(head.subarray(0, end)))
      if (!parsed) return fail('ConnectionError', 'an answer that is not HTTP/1.1')
      const after = head.subarray(end + 4)
      head = new Uint8Array(0)
      /* An interim answer (100 Continue, 103 Early Hints) is followed by the real one. */
      if (parsed.status < 200 && parsed.status !== 101) {
        head = after
        return answered()
      }
      const none = bodiless || parsed.status === 204 || parsed.status === 304
      unframe = new Unframe(parsed.headers, none)
      settled = true
      for (const timer of timers) clearTimeout(timer)
      if (none) {
        close()
        resolve(new Response(null, { status: parsed.status, statusText: parsed.statusText, headers: parsed.headers }))
        return
      }
      const body = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            reader = controller
          },
          pull() {
            socket?.resume()
          },
          cancel() {
            close()
          },
        },
        new ByteLengthQueuingStrategy({ highWaterMark: QUEUED_MOST }),
      )
      resolve(new Response(body, { status: parsed.status, statusText: parsed.statusText, headers: parsed.headers }))
      deliver(after)
    }

    const write = () => {
      if (!socket || !unsent) return
      const wrote = socket.write(unsent)
      unsent = wrote >= unsent.length ? null : unsent.subarray(Math.max(0, wrote))
    }

    const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1')
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
    Bun.connect({
      hostname,
      port,
      ...(url.protocol === 'https:' ? { tls: true } : {}),
      socket: {
        open(opened) {
          if (finished) {
            opened.terminate()
            return
          }
          socket = opened
          connectedMs = since()
          phase = 'response'
          unsent = requestBytes(url, method, init)
          write()
        },
        drain() {
          write()
        },
        data(_socket, chunk) {
          if (finished) return
          try {
            if (unframe) deliver(new Uint8Array(chunk))
            else {
              head = joined(head, new Uint8Array(chunk))
              answered()
            }
          } catch (error) {
            fail('ConnectionError', (error as Error).message)
          }
        },
        end() {
          if (finished) return
          if (unframe && reader && (unframe.done || unframe.untilClose)) {
            close()
            reader.close()
            return
          }
          fail('ConnectionError', settled ? 'the connection closed before the answer ended' : 'the connection closed without an answer')
        },
        close() {
          if (finished) return
          if (unframe && reader && unframe.untilClose) {
            close()
            reader.close()
            return
          }
          fail('ConnectionError', settled ? 'the connection closed before the answer ended' : 'the connection closed without an answer')
        },
        error(_socket, error) {
          fail('ConnectionError', error.message)
        },
        connectError(_socket, error) {
          fail('ConnectionError', `nothing took the connection (${(error as { code?: string }).code ?? error.message})`)
        },
      },
    }).catch((error: Error) => fail('ConnectionError', `nothing took the connection (${(error as { code?: string }).code ?? error.message})`))
  })
}
