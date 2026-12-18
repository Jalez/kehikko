import { statSync } from 'node:fs'

import type { Presence } from '../modules/discover.ts'
import type { Nursery } from '../modules/launch.ts'
import type { Standing } from '../modules/lifecycle.ts'
import { againLine, HUNG_AFTER_MS, hungLine, hungNow } from '../modules/recovery.ts'
import type { Registration } from '../modules/registrations.ts'
import { because } from '../base/traffic.ts'
import type { Processes } from './processes.ts'
import type { ModuleStates } from './state.ts'

/**
 * What brings a module back by itself (`recovery.ts` is the policy): a process of the host's that is
 * hung is stopped and started again, and a module that failed is tried again when its wait is over.
 *
 * Push, not poll. The one timer is armed for the soonest try due (`arm`) and only while something is
 * down; a silent process of ours is looked at once more `HUNG_AFTER_MS` after it went quiet
 * (`lookAgainIfHung`), and not again unless it is still so. With nothing down there is no timer at all.
 */
export interface RecovererDeps {
  states: ModuleStates
  nursery: Pick<Nursery, 'ended'>
  processes: Pick<Processes, 'halt'>
  lastPresences: ReadonlyMap<string, Presence>
  registered: ReadonlyMap<string, Registration>
  spokenName(id: string): string
  manifests: { forget(id: string): void }
  /** Sweep, decide (`govern`) and tell the pages. */
  look(): Promise<void>
  /** The pages read the modules again. */
  told(): void
  now: () => number
  after: (ms: number, fn: () => void) => void
  log: (line: string) => void
  logs: { file(id: string): string; tail(file: string): string[] }
}

export class Recoverer {
  readonly #deps: RecovererDeps
  /** When each process of ours was first seen alive, not answering and not starting (`hungNow`). */
  readonly #silentSince = new Map<string, number>()
  /** The modules whose look again after `HUNG_AFTER_MS` is armed. */
  readonly #looks = new Set<string>()
  /** The hung processes being stopped: nothing starts these until they have gone. */
  readonly #recovering = new Set<string>()
  /** When the one retry timer fires, or null when none is armed. */
  #armedFor: number | null = null

  constructor(deps: RecovererDeps) {
    this.#deps = deps
    deps.states.onRetry = (at) => this.arm(at)
  }

  /**
   * Whether a process of ours is hung, from one sweep's facts; and since when it has been silent.
   * `answers` is `answersNow`: a process that takes the connection and answers nothing is busy — which
   * is how the measured hang looked — and busy past `HUNG_AFTER_MS` is hung.
   */
  hung(id: string, facts: { ours: boolean; answers: boolean; starting: boolean; neverAnswered: boolean }, now: number): boolean {
    if (facts.ours && !facts.answers && !facts.starting) {
      if (!this.#silentSince.has(id)) this.#silentSince.set(id, now)
    } else this.#silentSince.delete(id)
    const silentSince = this.#silentSince.get(id) ?? null
    return hungNow({ ours: facts.ours, answering: facts.answers, starting: facts.starting, neverAnswered: facts.neverAnswered, silentSince, now })
  }

  /** Being stopped for hanging: `begin` starts nothing of it until it has gone. */
  recovering(id: string): boolean {
    return this.#recovering.has(id)
  }

  forgetAllBut(here: ReadonlySet<string>): void {
    for (const id of [...this.#silentSince.keys()]) if (!here.has(id)) this.#silentSince.delete(id)
  }

  /** The one timer, armed for the soonest try due. A due try arms nothing more; one nobody needs is not started (`toStart`). */
  arm(at: number): void {
    const now = this.#deps.now()
    if (this.#armedFor !== null && this.#armedFor > now && this.#armedFor <= at) return
    this.#armedFor = at
    this.#deps.after(Math.max(0, at - now) + 20, () => {
      if (this.#armedFor !== at) return
      this.#armedFor = null
      void because('a module that failed is tried again', () => this.again())
    })
  }

  /** Look and decide (what is due is started), then arm the next try still to come, if any. */
  async again(): Promise<void> {
    try {
      await this.#deps.look()
    } catch {
      /* Nothing found out; the watch asks again. */
    } finally {
      const now = this.#deps.now()
      const next = Math.min(...[...this.#deps.states.failures.values()].map((one) => one.retryAt ?? Infinity).filter((at) => at > now))
      if (Number.isFinite(next)) this.arm(next)
      this.#deps.told()
    }
  }

  /** A process of ours seen silent and not yet hung: looked at once more when it would be. Nothing for any other. */
  lookAgainIfHung(standing: readonly Standing[]): void {
    for (const one of standing) {
      const since = this.#silentSince.get(one.id)
      if (since === undefined || one.hung || this.#looks.has(one.id) || !(one.needed || (one.warm ?? null) !== null)) continue
      this.#looks.add(one.id)
      this.#deps.after(Math.max(0, since + HUNG_AFTER_MS - this.#deps.now()) + 20, () => {
        this.#looks.delete(one.id)
        if (!this.#silentSince.has(one.id)) return
        this.#deps.manifests.forget(one.id)
        void because('is a silent module hung', () => this.again())
      })
    }
  }

  /**
   * Stop a hung process of ours, wait until it has gone, and have it started again after its wait
   * (`Recovery`). The failure is set BEFORE the stop, so nothing starts a second copy beside the one
   * still going — the port race — and `begin` refuses it until it has gone. Nobody had to press.
   */
  async recover(id: string): Promise<void> {
    if (this.#recovering.has(id)) return
    const { states, nursery, processes, logs } = this.#deps
    this.#recovering.add(id)
    try {
      const now = this.#deps.now()
      const log = logs.file(id)
      const presence = this.#deps.lastPresences.get(id)
      const name = presence?.name ?? this.#deps.spokenName(id)
      const at = presence?.at ?? this.#deps.registered.get(id)?.url ?? id
      const never = states.starting.has(id)
      const detail = logs.tail(log)
      const retryAt = states.failed(id, (next) => ({ line: `${hungLine(name, at, log, never)} ${againLine(next)}`, detail }), now)
      states.starting.delete(id)
      this.#silentSince.delete(id)
      processes.halt(id)
      this.#deps.log(`kehikko: ${id} was running but ${never ? 'never answered' : 'stopped answering'} — stopped it; started again in ${Math.round((retryAt - now) / 1000)} s`)
      this.#deps.told()
      await nursery.ended(id)
    } finally {
      this.#recovering.delete(id)
    }
    /* Gone: if its try is already due, it is made now rather than at the next tick. */
    if (!this.#deps.states.held(id, this.#deps.now())) await this.again()
  }

  /** A start that ended without answering: said with what it printed and when the next try is. The seconds to it. */
  startFailed(id: string, line: string, now: number): number {
    const log = this.#deps.logs.file(id)
    const retryAt = this.#deps.states.failed(id, (next) => ({ line: `${line} ${againLine(next)}`, detail: this.#deps.logs.tail(log) }), now)
    return Math.round((retryAt - now) / 1000)
  }
}

/** When a module's log was last written, or null: a stat. */
export function printedAt(file: string): number | null {
  try {
    return statSync(file).mtimeMs
  } catch {
    return null
  }
}

/** The policy's pick, for the supervisor's one import of what brings a module back. */
export { toRecover } from '../modules/recovery.ts'
