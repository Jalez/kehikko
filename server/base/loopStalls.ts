/**
 * Times the event loop could not answer anything, said in the log with what was running.
 *
 * Every request this host answers, every page's stream and every agent's call waits on one
 * thread. Work that holds it — a synchronous read, a `spawnSync`, a long loop — holds all of
 * them, and nothing else says so: the request that gave up blames whatever it asked for. So a
 * timer is kept that should fire every `everyMs`; when it fires late by more than `overMs`, the
 * loop was held that long, and one line says how long and what the host was last doing: the
 * reason the last work was given (`because`, `trafficContext.ts`) and the last step of the
 * start (`startupTimeline.ts`). The same method `perf_hooks.monitorEventLoopDelay` uses, kept in
 * JavaScript so the line can be written at the moment the loop is free again.
 *
 * In memory: the last stalls are kept for a test or a diagnostic to read, and nothing is written
 * anywhere but the log line. Lines are rate-limited — one per `quietMs`, with the count of the
 * stalls held back since — so a host stalling every second does not fill the log with itself.
 *
 * Only while somebody waits. A stall matters to whoever waits on the loop: a request, a relayed frame.
 * Each one is heard from when it begins to when it is answered (`answering`, from the server's `fetch` and its
 * sockets). The timer runs while one is unanswered, at most `armedMs` after the last began, and `tailMs` after the
 * last answer; then it stops, and the next starts it again. Run the whole `armedMs` after every request, one quick
 * request a minute was 100 ticks a minute of an otherwise idle host, and the allocator's thread woke after most. A
 * stall past the tail, with nobody waiting, is not heard, as one past `armedMs` never was. A timer at 50 ms that never
 * stops is 12,000 wake-ups every 10 minutes of a host nobody is using: measured as the whole of 0.7.67's
 * idle regression, from about 1.2 to 3 CPU s per 10 minutes on a loaded machine (Jalez/kehikko#548), and
 * a laptop kept out of its deeper idle states. It was woken by every reason given (`because`), and so by
 * the host's own clocks too: a 10 s look and a 30 s sweep kept it listening most of every idle minute,
 * 600 to 1,000 wake-ups a minute measured on Linux. A stall of clock work while nobody waits holds
 * nobody up, and is not watched; one that a request meets is heard by the request's own wake.
 *
 * The JS heap before a stall and at the tick that heard it is in the line (`heap 250 → 180 MB`), read with
 * `process.memoryUsage()`. A heap that shrank across the stall says the pause was likely garbage collection, which no
 * route or reason would name (Jalez/kehikko#611). "Before" is the last reading, taken at most every `heapEveryMs`
 * (a second), not at every tick: read at every 50 ms tick it was 5.7% of the host's busy time under steady agent
 * traffic (a recording of 2026-12-14), more than any route it watched. The tick that hears a stall always reads it.
 *
 * How much of the stall the main thread itself ran is in the line too (`main thread ran 240 ms of it`,
 * `mainThreadCpu.ts`, read with the heap at each tick while armed). A late timer is wall time: it grows when this
 * host's code runs, when it waits in a synchronous call, and when the machine does not run the process at all — a
 * loaded laptop, a shared CI runner. The main thread's own time is the part that was this code running; the rest it
 * waited, on a synchronous call or for the machine. The start's test judges this host by that part
 * (`test/boot-budget.test.ts`), and counts the synchronous programs it runs on their own, which hold the loop without running.
 */
import { mainThreadCpuMs } from './mainThreadCpu.ts'

/** A heap that lost at least this share across a stall: said as likely garbage collection. */
export const GC_DROP = 0.05

const heapUsed = (): number => process.memoryUsage().heapUsed

export interface Stall {
  /** When the loop was free again, in the process's `performance.now()`. */
  at: number
  /** How long the loop was held, past the timer's own period. */
  ms: number
  /** What the host was last doing, as `doing` said it at that moment. */
  doing: string
  /** The JS heap used, in MB, at the tick before and the tick that heard it; absent when no heap is read. */
  heapMb?: { before: number; after: number }
  /** How long the main thread ran, in ms, from the tick before to the tick that heard it; absent when no clock is read. */
  ranMs?: number
}

/** ` (main thread ran 240 ms of it)`: the part of a stall that was this host's code running. */
export function ranSaid(ran: number | undefined): string {
  return ran === undefined ? '' : ` (main thread ran ${ran} ms of it)`
}

/** `heap 250 → 180 MB`, and whether that looks like garbage collection. */
export function heapSaid(heap: { before: number; after: number } | undefined): string {
  if (!heap) return ''
  const gc = heap.before > 0 && heap.after <= heap.before * (1 - GC_DROP)
  return ` — heap ${heap.before} → ${heap.after} MB${gc ? ', shrank: likely garbage collection' : ''}`
}

export interface StallOptions {
  /** How often the timer should fire. */
  everyMs?: number
  /** A delay over this is a stall. */
  overMs?: number
  /** At most one line per this long. */
  quietMs?: number
  /** What the host was last doing, for the line. */
  doing?: () => string
  log?: (line: string) => void
  now?: () => number
  /** How many stalls are kept. */
  keep?: number
  /** How long the timer keeps running after the last work began: `wake`, and a request not yet answered (`answering`). */
  armedMs?: number
  /** How long it runs on once every request is answered. */
  tailMs?: number
  /** The JS heap used, in bytes; null reads none. */
  heap?: (() => number) | null
  /** The main thread's CPU time, in ms; null reads none. */
  cpu?: (() => number) | null
  /** How often the heap is read while nothing stalls (`HEAP_EVERY_MS`). */
  heapEveryMs?: number
}

const mb = (bytes: number) => Math.round(bytes / 1024 / 1024)

export const STALL_OVER_MS = 100
/** How long the timer runs on after work began: past the slowest continuation of a piece of work that matters. */
export const STALL_ARMED_MS = 5_000
/** How long the timer runs on after the last answer: work an answer leaves behind, while the next request may be coming. */
export const STALL_TAIL_MS = 1_000
/** How often the heap is read between stalls: the "before" of a stall's line is at most this old. */
export const HEAP_EVERY_MS = 1_000

export class LoopStalls {
  readonly #every: number
  readonly #over: number
  readonly #quiet: number
  readonly #doing: () => string
  readonly #log: (line: string) => void
  readonly #now: () => number
  readonly #keep: number
  readonly #armed: number
  readonly #tail: number
  readonly #heap: (() => number) | null
  readonly #cpu: (() => number) | null
  readonly #heapEvery: number
  /** The heap at the last reading, in bytes, and when it was read, in `now()`. */
  #lastHeap = 0
  #heapAt = -Infinity
  /** The main thread's CPU time at the last tick, in ms. */
  #lastCpu = 0
  readonly #kept: Stall[] = []
  readonly #listeners = new Set<(stall: Stall) => void>()
  #timer: ReturnType<typeof setInterval> | null = null
  #started = false
  /** When the timer stops unless work wakes it again, in `now()`. */
  #until = 0
  /** Requests not yet answered, and when the last of them began, in `now()`. */
  #unanswered = 0
  #beganAt = -Infinity
  #last = 0
  #lineAt = -Infinity
  #held = 0
  #worst = 0

  constructor(options: StallOptions = {}) {
    this.#every = options.everyMs ?? 50
    this.#over = options.overMs ?? STALL_OVER_MS
    this.#quiet = options.quietMs ?? 10_000
    this.#doing = options.doing ?? (() => 'unknown')
    this.#log = options.log ?? ((line) => console.warn(line))
    this.#now = options.now ?? (() => performance.now())
    this.#keep = options.keep ?? 50
    this.#armed = options.armedMs ?? STALL_ARMED_MS
    this.#tail = Math.min(options.tailMs ?? STALL_TAIL_MS, this.#armed)
    this.#heap = options.heap === undefined ? heapUsed : options.heap
    this.#cpu = options.cpu === undefined ? mainThreadCpuMs : options.cpu
    this.#heapEvery = options.heapEveryMs ?? HEAP_EVERY_MS
  }

  /** Start listening, for `armedMs` and again whenever work wakes it. Never keeps the process alive by itself. */
  start(): this {
    this.#started = true
    this.wake()
    return this
  }

  /** Work began: listen until `armedMs` from now. Cheap enough to call for every piece of work. */
  wake(): void {
    if (!this.#started) return
    const now = this.#now()
    this.#until = Math.max(this.#until, now + this.#armed)
    this.#listen(now)
  }

  /** Somebody waits from now on: listen until they are answered (the function returned, once), and `tailMs` after. */
  answering(): () => void {
    this.#unanswered++
    if (this.#started) {
      this.#beganAt = this.#now()
      this.#listen(this.#beganAt)
    }
    let answered = false
    return () => {
      if (answered) return
      answered = true
      this.#unanswered--
      this.#until = Math.max(this.#until, this.#now() + this.#tail)
    }
  }

  #listen(now: number): void {
    if (this.#timer) return
    this.#last = now
    if (this.#heap) this.#readHeap(now)
    if (this.#cpu) this.#lastCpu = this.#cpu()
    // kehikot-polling: allow measures how late it fires, only while work runs: no network, no program, no disk
    this.#timer = setInterval(() => this.tick(), this.#every)
    this.#timer.unref?.()
  }

  stop(): void {
    this.#started = false
    this.#sleep()
  }

  /** Whether the timer is running now. */
  get listening(): boolean {
    return this.#timer !== null
  }

  #sleep(): void {
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = null
  }

  /** One firing of the timer: exported for a test to drive with its own clock. */
  tick(): void {
    const now = this.#now()
    this.#heard(now)
    /* Nobody has waited for a while: nothing to listen for until somebody does. */
    const waited = this.#unanswered > 0 && now < this.#beganAt + this.#armed
    if (this.#timer && !waited && now >= this.#until) this.#sleep()
  }

  #heard(now: number): void {
    const late = now - this.#last - this.#every
    this.#last = now
    const ranBefore = this.#lastCpu
    const ran = this.#cpu?.() ?? 0
    this.#lastCpu = ran
    if (late <= this.#over) {
      if (this.#heap && now - this.#heapAt >= this.#heapEvery) this.#readHeap(now)
      return
    }
    const before = this.#lastHeap
    const heap = this.#heap ? this.#readHeap(now) : 0
    const stall: Stall = { at: Math.round(now), ms: Math.round(late), doing: this.#doing() }
    if (this.#heap) stall.heapMb = { before: mb(before), after: mb(heap) }
    if (this.#cpu) stall.ranMs = Math.round(ran - ranBefore)
    this.#kept.push(stall)
    if (this.#kept.length > this.#keep) this.#kept.shift()
    for (const heard of this.#listeners) heard(stall)
    this.#worst = Math.max(this.#worst, stall.ms)
    if (now - this.#lineAt < this.#quiet) {
      this.#held++
      return
    }
    this.#lineAt = now
    const also = this.#held ? ` (and ${this.#held} more since the last line)` : ''
    this.#held = 0
    this.#log(`kehikko: the event loop was held for ${stall.ms} ms at ${stall.at} ms${ranSaid(stall.ranMs)} — last doing: ${stall.doing}${heapSaid(stall.heapMb)}${also}`)
  }

  #readHeap(now: number): number {
    this.#heapAt = now
    this.#lastHeap = this.#heap!()
    return this.#lastHeap
  }

  /** Told of every stall as it is heard, past the log's rate limit (a performance recording). Returns the way to stop. */
  listen(heard: (stall: Stall) => void): () => void {
    this.#listeners.add(heard)
    return () => void this.#listeners.delete(heard)
  }

  /** The stalls kept, oldest first. */
  list(): readonly Stall[] {
    return [...this.#kept]
  }

  /** The longest stall since the start, in milliseconds; 0 for none. */
  get worst(): number {
    return this.#worst
  }
}

/**
 * The words a stall line says the host was doing: the last reason given, the last step of the start, and the work in
 * flight with how long each has been (`inFlight`, `trafficContext.ts`): the last reason alone named whatever ran last, often not
 * what held the loop.
 */
export function doingSaid(
  reason: string | null,
  step: string | null,
  inFlight: readonly { reason: string; ms: number }[] = [],
): string {
  const flying = inFlight.length ? `in flight: ${inFlight.map((one) => `“${one.reason}” ${Math.round(one.ms)} ms`).join(', ')}` : null
  const parts = [reason ? `“${reason}”` : null, step ? `after the start step “${step}”` : null, flying].filter(Boolean)
  return parts.length ? parts.join(', ') : 'nothing named'
}
