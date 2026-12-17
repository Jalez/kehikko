/**
 * How long a request at a module's MCP door is held while the host brings the module back up
 * (a start, a restart, an update). An agent's client retries a dropped door for about half a
 * minute and then gives up until a person reconnects it by hand, so the door waits past that: a
 * module that restarts inside this never looks gone to an agent. See "Riding out a restart".
 */
export const HOLD_MS = 45_000

/** How often a held request looks again whether the module answers. */
export const HOLD_POLL_MS = 250

/**
 * The most requests held for one module at once while the host brings it up. One more is answered at once that it is
 * restarting, which an agent's client counts as a failed connection, and it gives the door up after five: with 32, 69
 * sessions reconnecting after a restart were told so about 400 times (#801). Below 128, the connections macOS lets wait
 * on a listener before it resets the rest: the held ones are all sent at the moment the module answers.
 */
export const HOLD_MOST = 120

/** The same for a module that is slow: each of those waits on a question of its own to it (`identify`). */
export const SLOW_MOST = 32

/**
 * Looks at modules being brought up, each asked at most once per poll however many requests wait for it. Every agent
 * session's door calls wait at once after a restart, and a question for each of them, every poll, held the host's event
 * loop (#801).
 */
export class SharedLooks<Found> {
  /** The last look at each, by key: when it ended (`Infinity` while it runs), and what it found. */
  readonly #last = new Map<string, { at: number; found: Promise<Found> }>()

  constructor(
    private readonly everyMs: () => number,
    private readonly now: () => number,
  ) {}

  /** What the look running now finds, or the last one found less than a poll ago; else a new one. */
  look(key: string, ask: () => Promise<Found>): Promise<Found> {
    const last = this.#last.get(key)
    if (last && this.now() - last.at < this.everyMs()) return last.found
    const look = { at: Infinity, found: ask() }
    this.#last.set(key, look)
    void look.found.finally(() => (look.at = this.now())).catch(() => {})
    return look.found
  }
}
