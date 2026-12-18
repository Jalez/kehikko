import { TOOLS_LIST_CHANGED, TOOLS_RETRY_MS, TOOLS_WATCH_EVENT, TOOLS_WATCH_HEADER, markOfEventId, toolsMark } from 'kehikot-module-protocol/serve'

import { because } from '../base/traffic.ts'
import type { Asker } from './identifyProbe.ts'

/**
 * An agent's listening stream at a module's MCP door, served by this host (Jalez/kehikko: the door streams' fan-out).
 *
 * Every agent session holds one listening stream per HTTP MCP door (protocol 2.62.0), to hear that the door's tools
 * changed: about 24 per Claude Code session. Each used to be relayed to the module process and held a socket there
 * the whole session long, and counted as use (`doorUse.ts`), so a module an agent had a door to never idled. Now the
 * stream ends here:
 *
 *  - **Its mark**: the door's `tools/list` for the stream's query (the place token in it), asked once per query and
 *    module process, without waking the module (`Upstream.mark`). Event ids are the module's own form,
 *    `<mark>.<nonce>.<n>`, so an agent that reconnects across a host restart or a module update with its
 *    `last-event-id` is told at once when its list moved, as the module told it.
 *  - **One watch per module process** (protocol 2.186.0, `TOOLS_WATCH_HEADER`), only while an agent listens: told
 *    every `toolsChanged()` the module calls. When it is told, and when it opens on a new process (the module was
 *    started again: an update, a restart, a wake), every query's mark is asked again and the streams whose mark
 *    moved are told `notifications/tools/list_changed`; the others are told nothing.
 *  - **A module built before 2.186.0** answers the watch as an agent's stream (`old`): its streams are passed
 *    through to it as before, and the streams this host held for it are closed so their agents reconnect there.
 *
 * A module process holds no socket per agent: one watch per module with listeners.
 */

/** What this host asks of a module for its agents' streams. */
export interface Upstream {
  /**
   * The door's `tools/list` for one query, unfiltered, as the module answers it, without waking a module that is not
   * running: the list, `null` when the door lists none (the module would answer the stream 405), `undefined` when
   * nothing answered.
   */
  list(id: string, path: string, query: string): Promise<unknown[] | null | undefined>
  /**
   * The module's watch of its tools: its body, `'old'` when the module refuses it (405: one before 2.186.0 that lists
   * no tools), or null when nothing answered. Ended through `signal`. A body whose first event is not the watch's (a
   * module before 2.186.0 opens an agent's stream instead) is found out here (`old`).
   */
  watch(id: string, path: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | 'old' | null>
}

export interface DoorStreamsOptions {
  /** Keep-alive comment on every open stream, in ms (the module's doors used 25 s). */
  beatMs?: number
  /** The first wait before a dropped watch is opened again, doubled each try up to `retryMostMs`. */
  retryMs?: number
  retryMostMs?: number
  log?: (line: string) => void
}

/** A mark for "the door lists nothing": distinct from every 8-hex mark, so a list appearing or going is a move. */
const NONE = 'none'

interface Stream {
  controller: ReadableStreamDefaultController<Uint8Array>
  /** The mark this stream's agent holds: what it was primed or last told under; null while unknown. */
  holds: string | null
}

interface Query {
  /** The query's mark under the running process; undefined until asked (the module was not running). */
  mark: string | undefined
  streams: Set<Stream>
}

interface Door {
  id: string
  path: string
  queries: Map<string, Query>
  watch: AbortController | null
  /** A watch open on a process: what was told on it is read. */
  watching: boolean
  retry: ReturnType<typeof setTimeout> | null
  retryMs: number
  /** Asks of every query's mark, one after another. */
  asking: Promise<void>
}

const STREAM_HEADERS = { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }

export class DoorStreams {
  readonly #up: Upstream
  readonly #doors = new Map<string, Door>()
  /** Modules built before 2.186.0: their streams go to them, as before. Forgotten when the module answers a watch. */
  readonly #old = new Set<string>()
  readonly #encoder = new TextEncoder()
  readonly #nonce = Math.random().toString(36).slice(2, 10)
  #next = 0
  #beat: ReturnType<typeof setInterval> | null = null
  readonly #beatMs: number
  readonly #retryMs: number
  readonly #retryMostMs: number
  readonly #log: (line: string) => void

  constructor(up: Upstream, options: DoorStreamsOptions = {}) {
    this.#up = up
    this.#beatMs = options.beatMs ?? 25_000
    this.#retryMs = options.retryMs ?? 1000
    this.#retryMostMs = options.retryMostMs ?? 30_000
    this.#log = options.log ?? (() => {})
  }

  /**
   * An agent's listening stream at `path` of module `id`, with the request's query: the answer, or null when the
   * stream is the module's to serve (a module before 2.186.0).
   */
  async open(id: string, path: string, query: string, lastEventId: string | null): Promise<Response | null> {
    if (this.#old.has(id)) return null
    const door = this.#door(id, path)
    let asked = door.queries.get(query)
    if (!asked) {
      asked = { mark: undefined, streams: new Set() }
      door.queries.set(query, asked)
    }
    const one = asked
    if (one.mark === undefined) {
      const list = await this.#up.list(id, path, query)
      if (list !== undefined && one.mark === undefined) one.mark = markOf(list)
    }
    if (one.mark === NONE) {
      if (!one.streams.size) door.queries.delete(query)
      this.#forgetIfQuiet(door)
      return new Response(JSON.stringify({ ok: false, error: 'This door sends nothing on its own.' }), { status: 405, headers: { 'content-type': 'application/json', allow: 'POST' } })
    }
    const told = markOfEventId(lastEventId)
    let mine: Stream | null = null
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const stream: Stream = { controller, holds: one.mark ?? told }
        mine = stream
        one.streams.add(stream)
        this.#write(stream, `retry: ${TOOLS_RETRY_MS}\nid: ${this.#id(one.mark ?? told ?? '00000000')}\ndata:\n\n`)
        if (one.mark !== undefined && told !== null && told !== one.mark) this.#tell(stream, one.mark)
        this.#beating()
      },
      cancel: () => {
        if (mine) this.#drop(door, query, mine)
      },
    })
    this.#watch(door)
    return new Response(body, { status: 200, headers: STREAM_HEADERS })
  }

  /** A request reached module `id`: a watch that dropped while it was down is opened now, not at its next try. */
  reached(id: string): void {
    for (const door of this.#doors.values()) {
      if (door.id !== id || door.watch) continue
      if (door.retry) clearTimeout(door.retry)
      door.retry = null
      this.#watch(door)
    }
  }

  /** Whether module `id` serves its own streams (built before 2.186.0). */
  isOld(id: string): boolean {
    return this.#old.has(id)
  }

  /** Open streams, and watches held, for a measure or a test. */
  get counts(): { streams: number; watches: number } {
    let streams = 0
    let watches = 0
    for (const door of this.#doors.values()) {
      if (door.watching) watches++
      for (const one of door.queries.values()) streams += one.streams.size
    }
    return { streams, watches }
  }

  /** Every stream and watch ended (the host stopping, or a test). */
  close(): void {
    for (const door of [...this.#doors.values()]) {
      for (const one of door.queries.values()) for (const stream of one.streams) this.#end(stream)
      this.#stopWatch(door)
    }
    this.#doors.clear()
    if (this.#beat) clearInterval(this.#beat)
    this.#beat = null
  }

  #door(id: string, path: string): Door {
    const key = `${id}\n${path}`
    let door = this.#doors.get(key)
    if (!door) {
      door = { id, path, queries: new Map(), watch: null, watching: false, retry: null, retryMs: this.#retryMs, asking: Promise.resolve() }
      this.#doors.set(key, door)
    }
    return door
  }

  /** Opens the door's watch, unless one is open or on its way. */
  #watch(door: Door): void {
    if (door.watch || door.retry || !this.#listened(door)) return
    const abort = new AbortController()
    door.watch = abort
    void this.#up
      .watch(door.id, door.path, abort.signal)
      .then(async (body) => {
        if (abort.signal.aborted) {
          if (body && body !== 'old') await body.cancel().catch(() => {})
          return
        }
        if (body === 'old') return this.#becameOld(door)
        if (body === null) return this.#again(door)
        this.#old.delete(door.id)
        door.watching = true
        door.retryMs = this.#retryMs
        const old = await this.#read(door, body, abort.signal)
        door.watching = false
        if (old) return this.#becameOld(door)
        if (!abort.signal.aborted) this.#again(door)
      })
      .catch(() => {
        door.watching = false
        if (!abort.signal.aborted) this.#again(door)
      })
  }

  /**
   * What the watch says, until it ends. Its first event says it is the watch, and asks every mark again (it may be a
   * new process: an update, a restart, a wake); each `tools-changed` after it does too. True when the first event is
   * an agent's stream's instead: a module before 2.186.0.
   */
  async #read(door: Door, body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<boolean> {
    const reader = body.getReader()
    const stop = () => void reader.cancel().catch(() => {})
    signal.addEventListener('abort', stop, { once: true })
    const decoder = new TextDecoder()
    let text = ''
    let first = true
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        text += decoder.decode(next.value, { stream: true })
        let end = text.indexOf('\n\n')
        while (end >= 0) {
          const lines = text.slice(0, end).split('\n').map((line) => line.trim())
          text = text.slice(end + 2)
          if (first) {
            first = false
            if (!lines.includes(`: ${TOOLS_WATCH_EVENT} watch`)) {
              void reader.cancel().catch(() => {})
              return true
            }
            this.#askAll(door)
          } else if (lines.includes(`event: ${TOOLS_WATCH_EVENT}`)) this.#askAll(door)
          end = text.indexOf('\n\n')
        }
      }
    } catch {
      /* The process went: the watch is opened again on the next. */
    } finally {
      signal.removeEventListener('abort', stop)
    }
    return false
  }

  /** The watch dropped or found nothing: tried again after a wait that doubles, while anyone listens. */
  #again(door: Door): void {
    door.watch = null
    if (!this.#listened(door)) return this.#forgetIfQuiet(door)
    const wait = door.retryMs
    door.retryMs = Math.min(door.retryMs * 2, this.#retryMostMs)
    // kehikot-polling: allow a dropped door watch tried again after a wait that doubles, only while someone listens
    door.retry = setTimeout(() => {
      door.retry = null
      this.#watch(door)
    }, wait)
    door.retry.unref?.()
  }

  /** A module before 2.186.0: its own streams from now on; the ones held here are closed, so their agents reconnect there. */
  #becameOld(door: Door): void {
    door.watch = null
    this.#old.add(door.id)
    this.#log(`[door-streams] ${door.id} has no tools watch (protocol before 2.186.0): its agents' streams go to it`)
    for (const one of door.queries.values()) for (const stream of one.streams) this.#end(stream)
    door.queries.clear()
    this.#forgetIfQuiet(door)
  }

  /** Every query's mark asked again, one door's at a time; each stream whose agent holds another is told. */
  #askAll(door: Door): void {
    door.asking = door.asking.then(async () => {
      for (const [query, one] of [...door.queries]) {
        if (!one.streams.size) continue
        const list = await this.#up.list(door.id, door.path, query).catch(() => undefined)
        if (list === undefined) continue
        const mark = markOf(list)
        one.mark = mark
        for (const stream of one.streams) {
          if (stream.holds === null) stream.holds = mark
          else if (stream.holds !== mark) this.#tell(stream, mark)
        }
      }
    })
  }

  #tell(stream: Stream, mark: string): void {
    stream.holds = mark
    this.#write(stream, `id: ${this.#id(mark)}\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: TOOLS_LIST_CHANGED })}\n\n`)
  }

  #id(mark: string): string {
    return `${mark === NONE ? '00000000' : mark}.${this.#nonce}.${this.#next++}`
  }

  #write(stream: Stream, text: string): void {
    try {
      stream.controller.enqueue(this.#encoder.encode(text))
    } catch {
      /* Its reader is gone; `cancel` drops it. */
    }
  }

  #end(stream: Stream): void {
    try {
      stream.controller.close()
    } catch {
      /* Already closed by its reader. */
    }
  }

  #drop(door: Door, query: string, stream: Stream): void {
    const one = door.queries.get(query)
    one?.streams.delete(stream)
    if (one && !one.streams.size) door.queries.delete(query)
    this.#forgetIfQuiet(door)
  }

  #listened(door: Door): boolean {
    for (const one of door.queries.values()) if (one.streams.size) return true
    return false
  }

  /** No agent listens at the door: its watch is let go, and it is forgotten. */
  #forgetIfQuiet(door: Door): void {
    if (this.#listened(door)) return
    this.#stopWatch(door)
    this.#doors.delete(`${door.id}\n${door.path}`)
    if (!this.#doors.size && this.#beat) {
      clearInterval(this.#beat)
      this.#beat = null
    }
  }

  #stopWatch(door: Door): void {
    if (door.retry) clearTimeout(door.retry)
    door.retry = null
    door.watch?.abort()
    door.watch = null
    door.watching = false
  }

  /** A keep-alive comment on every open stream: writes only. */
  #beatAll(): void {
    for (const door of this.#doors.values()) for (const one of door.queries.values()) for (const stream of one.streams) this.#write(stream, ': beat\n\n')
  }

  #beating(): void {
    if (this.#beat) return
    // kehikot-polling: allow a keep-alive comment into the open door streams this host serves: no network, no program
    this.#beat = setInterval(() => this.#beatAll(), this.#beatMs)
    this.#beat.unref?.()
  }
}

/** A tool list's mark, as the module's doors make it; `NONE` for a door that lists nothing. */
function markOf(list: unknown[] | null): string {
  return (list && toolsMark(list)) ?? NONE
}

/** What this host's own asks of a module for its agents' streams are filed under (Monitor). */
export const DOOR_STREAMS_REASON = 'the host listens for a module’s tools to change, for its agents'

/**
 * `Upstream` at a module the proxy reaches (`moduleProxy.ts`): `reach` says where the module answers without waking it
 * (null: not running), `ownHeaders` what this host's own calls carry (its launch secret), `direct` a connection of its
 * own for the watch, so it never holds a place in `fetch`'s pool (#685).
 */
export function moduleUpstream(deps: {
  reach(id: string, path: string): Promise<string | null>
  ownHeaders(): Record<string, string>
  fetch?: typeof fetch
  direct: Asker
}): Upstream {
  return {
    list: (id, path, query) =>
      because(DOOR_STREAMS_REASON, async () => {
        const origin = await deps.reach(id, path)
        if (!origin) return undefined
        try {
          const answer = await (deps.fetch ?? fetch)(`${origin}${path}${query}`, {
            method: 'POST',
            headers: { ...deps.ownHeaders(), 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 'kehikot-tools-mark', method: 'tools/list', params: {} }),
            signal: AbortSignal.timeout(10_000),
          })
          const text = await answer.text()
          if (answer.status >= 300) return null
          const json = (answer.headers.get('content-type') ?? '').includes('text/event-stream')
            ? (text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).at(-1) ?? '')
            : text
          const tools = (JSON.parse(json) as { result?: { tools?: unknown } } | null)?.result?.tools
          return Array.isArray(tools) ? tools : null
        } catch {
          return undefined
        }
      }),
    watch: (id, path, signal) =>
      because(DOOR_STREAMS_REASON, async () => {
        const origin = await deps.reach(id, path)
        if (!origin || signal.aborted) return null
        try {
          const answer = await deps.direct(`${origin}${path}`, {
            method: 'GET',
            headers: { ...deps.ownHeaders(), accept: 'text/event-stream', [TOOLS_WATCH_HEADER]: '1' },
            signal,
            connectMs: 5_000,
          })
          if (answer.status === 200 && answer.body) return answer.body
          void answer.body?.cancel().catch(() => {})
          return answer.status === 405 ? 'old' : null
        } catch {
          return null
        }
      }),
  }
}
