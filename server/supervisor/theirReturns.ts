import { because } from '../base/traffic.ts'
import type { Presence } from '../modules/discover.ts'
import { AWAY_ASKED_FOR_MS, AWAY_ASK_EVERY_MS, THEIRS_TO_RESTART_MS, type Standing } from '../modules/lifecycle.ts'

export interface TheirReturnsDeps {
  /** The modules somebody else was running that have just gone, and when (`ModuleStates.theirs`). */
  theirs: Map<string, number>
  registered: ReadonlyMap<string, { url: string }>
  answersAt: (url: string) => Promise<boolean>
  sweep: () => Promise<{ presences: readonly Presence[] }>
  govern: (presences: readonly Presence[]) => void
  /** A module's standing from the sweep in hand: nothing is asked. */
  standingOf: (id: string) => Promise<Standing | undefined>
  /** The watch, asked of one module: it sweeps, decides and tells the pages when that one changed. */
  ask: (one: Standing) => Promise<void>
  told: () => void
  now: () => number
  after: (ms: number, fn: () => void) => void
}

/** A module somebody else was running has gone: whether it has come back. See `THEIRS_TO_RESTART_MS`. */
export class TheirReturns {
  constructor(private readonly deps: TheirReturnsDeps) {}

  /**
   * Ask once a second whether a module that somebody else was running has come
   * back, and when it has — or when its time is up — look properly, decide, and
   * tell the pages. After the time is up the deciding is the ordinary rule: a
   * module an open kehikko has, that nothing answers for, is started.
   */
  went(id: string): void {
    const { theirs, registered, now, after } = this.deps
    const again = async () => {
      const went = theirs.get(id)
      if (went === undefined) return
      const registration = registered.get(id)
      const back = registration ? await this.deps.answersAt(registration.url) : false
      if (registration && !back && now() - went < THEIRS_TO_RESTART_MS) {
        after(1_000, () => void again())
        return
      }
      theirs.delete(id)
      try {
        this.deps.govern((await this.deps.sweep()).presences)
      } catch {
        /* Nothing found out; the watch asks within half a minute. */
      }
      this.deps.told()
      if (!back) this.#stillAway(id, now() + AWAY_ASKED_FOR_MS)
    }
    after(1_000, () => void because('is the module back', again))
  }

  /**
   * One that did not come back in its time and that the host did not start either (it may not): asked
   * every `AWAY_ASK_EVERY_MS`, until it answers, the host runs it, nothing needs it, it goes again
   * (`went` has it then), or `until`.
   */
  #stillAway(id: string, until: number): void {
    const again = async () => {
      const one = await this.deps.standingOf(id).catch(() => undefined)
      if (!one || this.deps.now() > until || this.deps.theirs.has(id)) return
      if (!one.needed || one.answering || one.starting || one.ours) return
      await this.deps.ask(one)
      this.#stillAway(id, until)
    }
    this.deps.after(AWAY_ASK_EVERY_MS, () => void because('is the module back', again))
  }
}
