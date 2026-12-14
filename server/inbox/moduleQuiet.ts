/**
 * Which modules are not running, as far as this host knows: what their items in the Inbox are marked
 * with (`quiet`, protocol 2.113.0). Never what closes one: a module's work can outlive its server.
 *
 * A module is quiet when the host stopped it because nothing needed it, when a person stopped it, when
 * the process the host ran ended and is not started again on its own, or when nothing has answered at
 * its address for `QUIET_GRACE_MS`. It is not quiet while the host starts, updates or restarts it, nor
 * before the host has looked at it once: a host that has just started knows nothing against a module.
 *
 * Everything asked here is in memory, what the supervisor and the last sweep already hold: no module is
 * asked anything. What is answered (`is`) is what the last `check` found, so it changes only when
 * `changed` was told, and every page that holds the record is told once.
 *
 * Checked when what it reads may have moved (`soon`: the host's news of its modules), and on a clock
 * only while a module counts towards `QUIET_GRACE_MS` (`armedClock.ts`); under both a slow net,
 * `QUIET_SAFETY_MS`. An idle host with every module answering keeps no clock here.
 */

/** How long nothing may answer before a module is said not to be running: past any restart by hand. */
export const QUIET_GRACE_MS = 30_000

/** How often what is held is looked over, while a module counts towards `QUIET_GRACE_MS`. */
export const QUIET_CHECK_MS = 10_000
/** How often it is looked over whatever the news said: a missed piece of news costs this much, at most. */
export const QUIET_SAFETY_MS = 60_000

export interface QuietDeps {
  /** The registered modules. */
  modules(): Iterable<string>
  /** Whether something answered as the module when the host last looked; null when it has not looked. */
  answering(id: string): boolean | null
  /** The host is starting, installing, updating or restarting it, or is about to. */
  inFlight(id: string): boolean
  /** The host stopped it, and nothing has been seen answering since: the last look may be older than that. */
  asleep(id: string): boolean
  /** It is not started on its own: a person stopped it, or its process ended and the host gave up. */
  stopped(id: string): boolean
  /** These became quiet, or stopped being so. */
  changed(ids: readonly string[]): void
  now?: () => number
}

import { armedClock, type ArmedClock, type ArmedClockOptions } from '../base/armedClock.ts'

export class ModuleQuiet {
  readonly #deps: QuietDeps
  readonly #now: () => number
  /** Since when nothing has answered, for each module nothing answers for. */
  readonly #since = new Map<string, number>()
  #quiet: ReadonlySet<string> = new Set()
  #clock: ArmedClock | null = null
  #soon = false

  constructor(deps: QuietDeps) {
    this.#deps = deps
    this.#now = deps.now ?? Date.now
  }

  is(id: string): boolean {
    return this.#quiet.has(id)
  }

  #judge(id: string, now: number): boolean {
    const answering = this.#deps.answering(id)
    if (this.#deps.inFlight(id) || answering === null) {
      this.#since.delete(id)
      return false
    }
    if (this.#deps.asleep(id)) return true
    if (answering) {
      this.#since.delete(id)
      return false
    }
    const since = this.#since.get(id) ?? now
    this.#since.set(id, since)
    return this.#deps.stopped(id) || now - since >= QUIET_GRACE_MS
  }

  check(): void {
    const now = this.#now()
    const here = new Set(this.#deps.modules())
    for (const id of [...this.#since.keys()]) if (!here.has(id)) this.#since.delete(id)
    const was = this.#quiet
    const quiet = new Set([...here].filter((id) => this.#judge(id, now)))
    this.#quiet = quiet
    const changed = [...new Set([...was, ...quiet])].filter((id) => was.has(id) !== quiet.has(id)).sort()
    if (changed.length) this.#deps.changed(changed)
    this.#clock?.arm()
  }

  /** Whether a module counts towards `QUIET_GRACE_MS` now: only then does a clock have anything to find. */
  waiting(): boolean {
    for (const id of this.#since.keys()) if (!this.#quiet.has(id)) return true
    return false
  }

  /** What it reads may have moved (a module started, stopped, answered or not): checked once, after what is running now. */
  soon(): void {
    if (this.#soon) return
    this.#soon = true
    queueMicrotask(() => {
      this.#soon = false
      this.check()
    })
  }

  /** Check from now on: now, on `soon`, on a clock while `waiting`, and on the slow net. Never keeps the process up. */
  start(every = QUIET_CHECK_MS, timers?: ArmedClockOptions['timers']): void {
    this.#clock?.close()
    this.#clock = armedClock({ everyMs: every, safetyMs: QUIET_SAFETY_MS, wanted: () => this.waiting(), tick: () => this.check(), safety: () => this.check(), timers })
    this.check()
  }
}
