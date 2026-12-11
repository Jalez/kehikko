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

  /** How many turns one conversation finished, since when, the first told and the rest not: for read_orchestration and the tests. */
  turns(row: number, module: string, session: string): { turns: number; since: number } | null {
    const last = this.#last.get(`${row}\n${module}\n${session}`)
    return last ? { turns: last.turns, since: last.since } : null
  }
}
