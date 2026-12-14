import type { Entry } from '../../../src/shared/inbox.ts'

/**
 * Turns of a sub-space's conversation that finished with nothing new (Jalez/kehikko#794).
 *
 * A parent is told each time one of its sub-spaces' conversations finishes its turn (`child-finished`, watch.ts): told
 * once while the turn's end stands, and again after the conversation works and finishes once more. A conversation that
 * could do nothing — its doors were down — was woken about once a minute, ended each turn at once, and its parent was
 * told and woken every time: eleven wakes in fifteen minutes, each a whole turn of the parent's that learned nothing.
 *
 * So a finished turn that says the same as the last one told for that conversation (its Inbox line's words) is no news:
 * it is kept as told without a line, and counted. The first is told; one that says something else is told again (a
 * report the conversation sends is told as its own fact). Kept in memory: a host that restarts tells the next one.
 */
/** Turns finished with nothing new after which the parent is woken once to hear it (`seen`). */
export const REPEAT_WAKES = 5

/** Whether an event only rides along with a wake (a streak still short of `REPEAT_WAKES`). */
export const ridesAlong = (key: string): boolean => key.startsWith('child-repeat:')

export class RepeatTurns {
  readonly #last = new Map<string, { words: string; since: number; turns: number }>()

  /** Whether this finished turn repeats the last one told for its conversation under parent `row` (and so is not told); counted when it does. */
  again(row: number, entry: Pick<Entry, 'module' | 'session' | 'label' | 'detail' | 'entered'>, now: number): boolean {
    if (!entry.session) return false
    const key = `${row}\n${entry.module}\n${entry.session}`
    const words = `${entry.label}\n${entry.detail ?? ''}`
    const last = this.#last.get(key)
    if (last && last.words === words) {
      last.turns += 1
      return true
    }
    this.#last.set(key, { words, since: now, turns: 1 })
    if (this.#last.size > 2_000) this.#last.delete(this.#last.keys().next().value!)
    return false
  }

  /**
   * One look at a finished turn's entry (`told`: its turn's end was told already, or this is the first look): whether it
   * is a repeat (kept as told, no line), and the streak to say when there is one (2.173.0, `turns` and `since`). A
   * streak of fewer than `REPEAT_WAKES` turns rides along with the parent's next wake, waking nothing by itself
   * (`ridesAlong`); at `REPEAT_WAKES` it wakes the parent once: "finished N turns without progress since …; it may be
   * blocked." Each streak's line is its own key, so it is said once.
   */
  seen(row: number, entry: Pick<Entry, 'module' | 'session' | 'label' | 'detail' | 'entered'>, now: number, told: boolean): { repeat: boolean; streak: { key: string; turns: number; since: string } | null } {
    const repeat = !told && this.again(row, entry, now)
    const last = entry.session ? this.turns(row, entry.module, entry.session) : null
    if (!last || last.turns < 2) return { repeat, streak: null }
    const prefix = last.turns >= REPEAT_WAKES ? 'child-stuck' : 'child-repeat'
    return { repeat, streak: { key: `${prefix}:${entry.module}:${entry.session}:${last.since}`, turns: last.turns, since: new Date(last.since).toISOString() } }
  }

  /** How many turns one conversation finished, since when, the first told and the rest not: for read_orchestration and the tests. */
  turns(row: number, module: string, session: string): { turns: number; since: number } | null {
    const last = this.#last.get(`${row}\n${module}\n${session}`)
    return last ? { turns: last.turns, since: last.since } : null
  }
}
