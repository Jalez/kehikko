/**
 * Which of this host's reasons use its CPU (#548), so a reading on any machine names what to fix.
 *
 * Work is tagged with a reason already (`because`, `trafficContext.ts`): every request by its route or its
 * method, every timer by what it is for. Here each piece of tagged work is timed in CPU, cheaply:
 *
 * - **The synchronous part, exactly.** `process.cpuUsage()` before and after the slice `because` runs (about a
 *   microsecond each). A reason given inside another's slice is taken out of the outer one, so nothing counts twice.
 * - **The rest, shared.** Each second the process's own CPU is read; what the timed slices did not account for (the
 *   continuations after an `await`, streams, timers, the collector) is shared out evenly among the reasons whose work
 *   was in flight that second, or filed as `UNNAMED` when none was. Approximate, and said so.
 *
 * Kept in memory only: the current window (`WINDOW_MS`) and the one before it. When a window ends and the host used
 * more than `LOG_SHARE` of a core over it, one log line names the top reasons. Nothing else is written.
 */

/** The window the top reasons are said over. */
export const WINDOW_MS = 10 * 60_000
/** A window whose CPU was over this share of one core is said in the log. */
export const LOG_SHARE = 0.2
/** How often the process's own CPU is read and the rest shared out. */
export const SAMPLE_MS = 1000
/** What CPU no tagged work was in flight for is filed under. */
export const UNNAMED = '(no reason in flight: timers, streams, the collector)'
/** How many reasons a line and a reading name. */
export const TOP = 8

export interface CpuReason {
  reason: string
  /** CPU used, in milliseconds. */
  ms: number
  /** Of the window's CPU, 0–1. */
  share: number
}

export interface CpuWindow {
  /** When it began, epoch ms. */
  from: number
  /** How long it has run (the current one) or ran, in ms. */
  ms: number
  /** The process's CPU over it, in ms. */
  cpuMs: number
  /** Of one core, 0–1 and more on several. */
  core: number
  top: CpuReason[]
}

export interface InFlight {
  reason: string
  /** How long it has been in flight, in ms. */
  ms: number
}

type CpuNow = () => number

const processCpu: CpuNow = () => {
  const used = process.cpuUsage()
  return used.user + used.system
}

export interface CpuBooksOptions {
  /** The process's CPU so far, in microseconds. */
  cpu?: CpuNow
  /** Wall clock, epoch ms. */
  now?: () => number
  log?: (line: string) => void
}

export class CpuBooks {
  readonly #cpu: CpuNow
  readonly #now: () => number
  readonly #log: (line: string) => void
  /** Per reason, microseconds, this window. */
  #used = new Map<string, number>()
  #from: number
  #cpuFrom: number
  #previous: CpuWindow | null = null
  /** Exactly timed this second, microseconds. */
  #timed = 0
  #lastCpu: number
  /** The slices running now, innermost last. */
  readonly #stack: { reason: string; start: number; inner: number }[] = []
  /** Work in flight past its synchronous part: per reason, how many and since when each. */
  readonly #flying = new Map<number, { reason: string; since: number }>()
  /** Reasons that were in flight at some point this second. */
  #flew = new Set<string>()
  #next = 0
  #timer: ReturnType<typeof setInterval> | null = null

  constructor(options: CpuBooksOptions = {}) {
    this.#cpu = options.cpu ?? processCpu
    this.#now = options.now ?? Date.now
    this.#log = options.log ?? ((line) => console.info(line))
    this.#from = this.#now()
    this.#cpuFrom = this.#cpu()
    this.#lastCpu = this.#cpuFrom
  }

  /** Run `work` under `reason`, its synchronous part timed exactly and its promise, if any, counted in flight. */
  run<T>(reason: string, work: () => T): T {
    const slice = { reason, start: this.#cpu(), inner: 0 }
    this.#stack.push(slice)
    let out: T
    try {
      out = work()
    } finally {
      this.#stack.pop()
      const spent = Math.max(0, this.#cpu() - slice.start)
      const own = Math.max(0, spent - slice.inner)
      this.#add(reason, own)
      const outer = this.#stack.at(-1)
      if (outer) outer.inner += spent
      else this.#timed += spent
    }
    if (out instanceof Promise) {
      const id = this.#next++
      this.#flying.set(id, { reason, since: this.#now() })
      this.#flew.add(reason)
      const done = () => void this.#flying.delete(id)
      out.then(done, done)
    }
    return out
  }

  /** One second: what the timed slices did not account for, shared among the reasons in flight. Exported for tests. */
  sample(): void {
    const cpu = this.#cpu()
    const rest = Math.max(0, cpu - this.#lastCpu - this.#timed)
    this.#lastCpu = cpu
    this.#timed = 0
    for (const one of this.#flying.values()) this.#flew.add(one.reason)
    const among = [...this.#flew]
    this.#flew = new Set()
    if (rest > 0) {
      if (among.length === 0) this.#add(UNNAMED, rest)
      else for (const reason of among) this.#add(reason, rest / among.length)
    }
    if (this.#now() - this.#from >= WINDOW_MS) this.#close()
  }

  /** The window so far, and the one before it. */
  reading(): { now: CpuWindow; previous: CpuWindow | null; inFlight: InFlight[] } {
    return { now: this.#window(), previous: this.#previous, inFlight: this.inFlight() }
  }

  /** The work in flight now, oldest first: what a stall line names beside the last reason given. */
  inFlight(most = 5): InFlight[] {
    const now = this.#now()
    return [...this.#flying.values()]
      .sort((a, b) => a.since - b.since)
      .slice(0, most)
      .map((one) => ({ reason: one.reason, ms: now - one.since }))
  }

  start(): this {
    if (this.#timer) return this
    this.#timer = setInterval(() => this.sample(), SAMPLE_MS)
    ;(this.#timer as { unref?: () => void }).unref?.()
    return this
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = null
  }

  #add(reason: string, us: number): void {
    if (us <= 0) return
    this.#used.set(reason, (this.#used.get(reason) ?? 0) + us)
  }

  #window(): CpuWindow {
    const ms = Math.max(1, this.#now() - this.#from)
    const cpuUs = Math.max(0, this.#cpu() - this.#cpuFrom)
    const all = [...this.#used.values()].reduce((sum, one) => sum + one, 0) || 1
    const top = [...this.#used]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP)
      .map(([reason, us]) => ({ reason, ms: Math.round(us / 1000), share: Math.round((us / all) * 1000) / 1000 }))
    return { from: this.#from, ms, cpuMs: Math.round(cpuUs / 1000), core: Math.round((cpuUs / 1000 / ms) * 1000) / 1000, top }
  }

  #close(): void {
    const ended = this.#window()
    this.#previous = ended
    this.#used = new Map()
    this.#from = this.#now()
    this.#cpuFrom = this.#cpu()
    if (ended.core > LOG_SHARE) this.#log(cpuLine(ended))
  }
}

/** The log line for a window: how much of a core, and the top reasons with their shares. */
export function cpuLine(window: CpuWindow): string {
  const minutes = Math.round(window.ms / 60_000)
  const top = window.top.map((one) => `${one.reason} ${Math.round(one.share * 100)}% (${(one.ms / 1000).toFixed(1)} s)`).join('; ')
  return `kehikko: used ${Math.round(window.core * 100)}% of a core over ${minutes} min (${(window.cpuMs / 1000).toFixed(1)} CPU s) — most for: ${top || 'nothing named'}`
}

/** The words a reading says in "Copy recent diagnostics": one line. */
export function cpuSaid(reading: { now: CpuWindow; previous: CpuWindow | null }): string {
  const one = reading.previous ?? reading.now
  return cpuLine(one).replace(/^kehikko: /, '')
}

/** This process's books: `because` times its work here. */
export const cpuBooks = new CpuBooks()
