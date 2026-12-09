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
 */

export interface Stall {
  /** When the loop was free again, in the process's `performance.now()`. */
  at: number
  /** How long the loop was held, past the timer's own period. */
  ms: number
  /** What the host was last doing, as `doing` said it at that moment. */
  doing: string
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
}

export const STALL_OVER_MS = 100

export class LoopStalls {
  readonly #every: number
  readonly #over: number
  readonly #quiet: number
  readonly #doing: () => string
  readonly #log: (line: string) => void
  readonly #now: () => number
  readonly #keep: number
  readonly #kept: Stall[] = []
  #timer: ReturnType<typeof setInterval> | null = null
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
  }

  /** Start listening. Never keeps the process alive by itself. */
  start(): this {
    if (this.#timer) return this
    this.#last = this.#now()
    this.#timer = setInterval(() => this.tick(), this.#every)
    this.#timer.unref?.()
    return this
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = null
  }

  /** One firing of the timer: exported for a test to drive with its own clock. */
  tick(): void {
    const now = this.#now()
    const late = now - this.#last - this.#every
    this.#last = now
    if (late <= this.#over) return
    const stall: Stall = { at: Math.round(now), ms: Math.round(late), doing: this.#doing() }
    this.#kept.push(stall)
    if (this.#kept.length > this.#keep) this.#kept.shift()
    this.#worst = Math.max(this.#worst, stall.ms)
    if (now - this.#lineAt < this.#quiet) {
      this.#held++
      return
    }
    this.#lineAt = now
    const also = this.#held ? ` (and ${this.#held} more since the last line)` : ''
    this.#held = 0
    this.#log(`kehikko: the event loop was held for ${stall.ms} ms at ${stall.at} ms — last doing: ${stall.doing}${also}`)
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
 * flight with how long each has been (`cpuAccounting.ts`): the last reason alone named whatever ran last, often not
 * what held the loop.
 */
export function doingSaid(
  reason: string | null,
  step: string | null,
  inFlight: readonly { reason: string; ms: number }[] = [],
  slowDisk: readonly { what: string; path: string; ms: number }[] = [],
): string {
  const flying = inFlight.length ? `in flight: ${inFlight.map((one) => `“${one.reason}” ${Math.round(one.ms)} ms`).join(', ')}` : null
  /* Synchronous disk work over a second (`slowDisk.ts`): what and where, which the reasons above cannot say. */
  const disk = slowDisk.length ? `slow disk work: ${slowDisk.map((one) => `${one.what}${one.path ? ` of ${one.path}` : ''} ${one.ms} ms`).join(', ')}` : null
  const parts = [reason ? `“${reason}”` : null, step ? `after the start step “${step}”` : null, flying, disk].filter(Boolean)
  return parts.length ? parts.join(', ') : 'nothing named'
}
