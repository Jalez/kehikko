/**
 * A clock that runs only while it has something to do. An idle host keeps no clock that ticks to find
 * nothing: each tick is a wake-up of the process, and a 10 s clock that only finds nothing is six a minute
 * of a host nobody uses.
 *
 * The event that may give the clock work calls `arm()`; the clock then ticks every `everyMs` while
 * `wanted()` holds, and stops itself at the first tick that finds it does not. Nothing is ever only armed
 * by an event: a slow safety net (`safetyMs`) runs `safety` (by default `arm()`), so a missed event costs
 * a late tick, never a lost one. No timer keeps the process up.
 */

export interface ArmedClockOptions {
  everyMs: number
  /** The slow net under the events: how often `safety` runs whatever the events said. */
  safetyMs: number
  /** Whether there is anything for a tick to do now. */
  wanted(): boolean
  /** One tick, while wanted. */
  tick(): void
  /** What the safety net does; default: arm the clock if it is wanted. */
  safety?(): void
  /** For tests. */
  timers?: { every(ms: number, run: () => void): unknown; clear(handle: unknown): void }
}

export interface ArmedClock {
  /** There may be something to do: tick from now on, while there is. */
  arm(): void
  /** Whether the clock ticks now. */
  readonly running: boolean
  /** Stop the clock and its safety net, for good. */
  close(): void
}

const realTimers = {
  every(ms: number, run: () => void): unknown {
    // kehikot-polling: allow runs what its owner hands it, which says its own reason (the hold) or calls nothing
    const handle = setInterval(run, ms)
    ;(handle as { unref?: () => void }).unref?.()
    return handle
  },
  clear(handle: unknown): void {
    clearInterval(handle as ReturnType<typeof setInterval>)
  },
}

export function armedClock(options: ArmedClockOptions): ArmedClock {
  const timers = options.timers ?? realTimers
  let clock: unknown = null
  const stop = () => {
    if (clock === null) return
    timers.clear(clock)
    clock = null
  }
  const arm = () => {
    if (clock !== null || !options.wanted()) return
    clock = timers.every(options.everyMs, () => {
      if (!options.wanted()) return stop()
      options.tick()
    })
  }
  const net = timers.every(options.safetyMs, () => (options.safety ? options.safety() : arm()))
  return {
    arm,
    get running() {
      return clock !== null
    },
    close() {
      stop()
      timers.clear(net)
    },
  }
}
