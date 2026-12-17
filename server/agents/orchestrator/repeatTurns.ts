import type { Entry } from '../../../src/shared/inbox.ts'

/**
 * Turns of a sub-space's conversation that finished with nothing new (Jalez/kehikko#794).
 *
 * A finished turn of a conversation its parent did not start is no news to the parent: what it has to say it reports,
 * and the report is shown to the parent by itself (`wakeRules.ts`). But a conversation that could do nothing — its
 * doors were down — was woken about once a minute and ended each turn at once. So turns that end saying the same as the
 * one before (its Inbox line's words), with no report to the parent meanwhile, are counted, and the streak wakes the
 * parent once: "finished N turns without progress since …; it may be blocked" (2.173.0, `turns` and `since`).
 *
 * Kept in memory: a host that restarts counts afresh.
 */
/** Turns finished with nothing new after which the parent is woken once to hear it (`seen`). */
export const REPEAT_WAKES = 5

type Turn = Pick<Entry, 'module' | 'session' | 'label' | 'detail'>

export class RepeatTurns {
  readonly #last = new Map<string, { words: string; since: number; turns: number }>()

  /**
   * One look at a finished turn's entry under parent `row`. `told`: this turn's end was counted already. `spoke`: whether
   * it told the parent anything since then, which is progress and ends the streak. The streak to say once it is long
   * enough, its key its own, so it is said once.
   */
  seen(row: number, entry: Turn, now: number, told: boolean, spoke: (since: number) => boolean): { key: string; turns: number; since: string } | null {
    if (!entry.session) return null
    const at = `${row}\n${entry.module}\n${entry.session}`
    if (!told) this.#count(at, `${entry.label}\n${entry.detail ?? ''}`, now)
    const last = this.#last.get(at)
    if (!last || last.turns < REPEAT_WAKES) return null
    if (spoke(last.since)) {
      this.#last.delete(at)
      return null
    }
    return { key: `child-stuck:${entry.module}:${entry.session}:${last.since}`, turns: last.turns, since: new Date(last.since).toISOString() }
  }

  #count(at: string, words: string, now: number): void {
    const last = this.#last.get(at)
    if (last?.words === words) last.turns += 1
    else this.#last.set(at, { words, since: now, turns: 1 })
    if (this.#last.size > 2_000) this.#last.delete(this.#last.keys().next().value!)
  }

  /** How many turns one conversation finished, since when: for the tests. */
  turns(row: number, module: string, session: string): { turns: number; since: number } | null {
    const last = this.#last.get(`${row}\n${module}\n${session}`)
    return last ? { turns: last.turns, since: last.since } : null
  }
}
