/**
 * Whether the host has been slow lately, so the Inbox can offer to record it (`server/inbox/slowOffer.ts`).
 *
 * Slow is either of:
 *
 *  - **Busy**: over `SLOW.share` of a core, on average, over the last `SLOW.windowMs` (read from the process's own
 *    CPU time every `SLOW.sampleMs`; a window is only judged once it is whole).
 *  - **Freezing**: `SLOW.stalls` or more event-loop stalls of `SLOW.stallMs` or longer within the last
 *    `SLOW.windowMs` (from the stall watcher, `loopStalls.ts`).
 *
 * How long it has been slow counts from the start of the first window that was. Pure apart from the clock and the
 * CPU reading it is given; it keeps a few dozen numbers.
 */

export const SLOW = {
  windowMs: 5 * 60_000,
  share: 0.5,
  stallMs: 1000,
  stalls: 3,
  sampleMs: 15_000,
} as const

export interface Slowness {
  /** Whole minutes it has been slow, at least the window's. */
  minutes: number
  why: 'busy' | 'freezing'
}

export class SlowWatch {
  readonly #now: () => number
  readonly #cpuMs: () => number
  /** CPU readings: when, and the process's CPU ms then. */
  #samples: { at: number; cpu: number }[] = []
  #stalls: number[] = []
  #since: number | null = null

  constructor(now: () => number = Date.now, cpuMs: () => number = () => {
    const used = process.cpuUsage()
    return (used.user + used.system) / 1000
  }) {
    this.#now = now
    this.#cpuMs = cpuMs
  }

  /** One CPU reading; call every `SLOW.sampleMs`. */
  sample(): void {
    const at = this.#now()
    this.#samples.push({ at, cpu: this.#cpuMs() })
    this.#trim(at)
  }

  /** A stall the watcher heard. */
  stall(ms: number): void {
    if (ms < SLOW.stallMs) return
    const at = this.#now()
    this.#stalls.push(at)
    this.#trim(at)
  }

  /** The share of a core over the last whole window, or null while there is not one yet. */
  share(): number | null {
    const at = this.#now()
    const first = this.#samples[0]
    const last = this.#samples.at(-1)
    if (!first || !last || at - first.at < SLOW.windowMs - SLOW.sampleMs || last.at === first.at) return null
    return (last.cpu - first.cpu) / (last.at - first.at)
  }

  /** Whether it is slow now, and since when; null when it is not. */
  slow(): Slowness | null {
    const at = this.#now()
    this.#trim(at)
    const freezing = this.#stalls.length >= SLOW.stalls
    const share = this.share()
    const busy = share !== null && share > SLOW.share
    if (!freezing && !busy) {
      this.#since = null
      return null
    }
    this.#since ??= at - SLOW.windowMs
    return { minutes: Math.max(Math.round(SLOW.windowMs / 60_000), Math.round((at - this.#since) / 60_000)), why: freezing ? 'freezing' : 'busy' }
  }

  #trim(at: number): void {
    const from = at - SLOW.windowMs
    /* One reading at or before the window's start is kept, so the window is measured whole. */
    while (this.#samples.length > 1 && this.#samples[1]!.at <= from) this.#samples.shift()
    this.#stalls = this.#stalls.filter((one) => one > from)
  }
}
