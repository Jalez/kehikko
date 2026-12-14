import { CONTENT_MESSAGES, CONTENT_SPACES, CONTENT_SPACES_EVERYWHERE, CONTENT_STEP_RECORD, CONTENT_STEP_STATUS, type ContentChange } from 'kehikot-module-protocol'

/**
 * What moved in a project's content list, judged by the newest instant per source and epic (#548).
 *
 * The host sends the whole list with every piece of news, capped at its newest `LIMITS.CONTENT`. Compared whole,
 * an entry pushed out by any busy source reads as a change; and news of whose turn a step is (told on every agent's
 * activity) read the page's holdings (`/host/epics`) again each time, 33 times in 2 minutes with the same answer.
 * Here only an instant newer than the newest held for its source and epic is a move; an entry that dropped out is not.
 */
export class ContentMoved {
  readonly #newest = new Map<number, Map<string, number>>()

  /** The sources that moved in `changes` for `project`; null the first time a project is heard (all of it is news). */
  heard(project: number, changes: readonly ContentChange[]): Set<string> | null {
    const had = this.#newest.get(project)
    const now = had ?? new Map<string, number>()
    const moved = new Set<string>()
    for (const one of changes) {
      const key = `${one.source}\u0001${one.epic ?? ''}`
      const at = Date.parse(one.at)
      if (!Number.isFinite(at)) continue
      if (at > (now.get(key) ?? Number.NEGATIVE_INFINITY)) {
        now.set(key, at)
        moved.add(one.source)
      }
    }
    this.#newest.set(project, now)
    return had ? moved : null
  }
}

/**
 * The host's own news that never changes what a project holds (its spaces, epics and the parts modules publish):
 * whose turn a step is, a step's record, messages, and the spaces' map (`CONTENT_SPACES`, and its every-project
 * twin): a link, a parent, a turn of the Inbox. A change of the tree itself is told as `epics`, which reads the
 * holdings again on its own (`wrote`); the map's news came with every Inbox turn of every project, and read them
 * again two to four times a burst, answered as before. Every other source may (any module publishes its `parts.json`).
 */
export const NOT_HOLDINGS: ReadonlySet<string> = new Set([CONTENT_STEP_STATUS, CONTENT_STEP_RECORD, CONTENT_MESSAGES, CONTENT_SPACES, CONTENT_SPACES_EVERYWHERE])

/** Whether news that moved `moved` may change the project's holdings: unknown (null) does, nothing moved does not. */
export const movesHoldings = (moved: ReadonlySet<string> | null): boolean => moved === null || [...moved].some((source) => !NOT_HOLDINGS.has(source))
