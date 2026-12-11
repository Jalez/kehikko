/**
 * When each module was last needed, and whether an agent is using it right now.
 *
 * A map and a clock, kept by the server for as long as its process lives, and
 * deliberately not written down. It is a claim about what somebody has been
 * looking at in the last few minutes; a host that restarted and read that off a
 * file would be asserting something about a screen it has never seen. A fresh
 * process simply has nothing it may stop, which is the correct answer.
 *
 * ## An open door is use for as long as it is open
 *
 * An agent's MCP client holds its module's door open: the event stream it reads
 * for the server's own messages is one request that lasts the whole
 * conversation, and its calls come and go beside it. Counting a request only
 * when it ARRIVED made a module an agent was connected to look idle five
 * minutes later, and the idle stop (`toStop` in `lifecycle.ts`) took it away
 * under the open stream. The client reconnected at once, the door woke the
 * module again, and the same happened five and a half minutes later, all day:
 * over ten thousand stops in a month on one machine, every one of them the
 * module's state and any call in flight gone. So a request at the door is use
 * from when it arrives until its answer has been sent whole, cancelled or has
 * failed (`began`, and `whenSent` in `doorUse.ts`), and only after that does the
 * grace period start.
 */
export class Idleness {
  #lastNeeded = new Map<string, number>()
  /** Requests at each module's MCP door whose answer has not ended yet. */
  #open = new Map<string, number>()

  /** Everything on an open kehikko has been needed as of `now`. */
  noted(needed: Iterable<string>, now = Date.now()): void {
    for (const id of needed) this.#lastNeeded.set(id, now)
  }

  /**
   * A request at a module's MCP door began: use now, and for as long as it is
   * open. The end it returns is called once its answer ended, and notes that
   * moment as use too; a second call does nothing.
   */
  began(id: string, now = Date.now()): (at?: number) => void {
    this.noted([id], now)
    this.#open.set(id, (this.#open.get(id) ?? 0) + 1)
    let ended = false
    return (at = Date.now()) => {
      if (ended) return
      ended = true
      const left = (this.#open.get(id) ?? 1) - 1
      if (left > 0) this.#open.set(id, left)
      else this.#open.delete(id)
      this.noted([id], at)
    }
  }

  /**
   * The moment to measure idleness from, given when the host started it.
   *
   * The later of the two, and the fallback matters: a module the host started
   * for a kehikko that was closed a second later has never been "last needed"
   * after the fact, and measuring from the epoch would stop it on the next tick.
   * A module with a request at its door still open is in use `now`.
   */
  since(id: string, startedAt: number | null, now = Date.now()): number | null {
    if (this.#open.has(id)) return now
    const last = this.#lastNeeded.get(id)
    if (last === undefined) return startedAt
    if (startedAt === null) return last
    return Math.max(last, startedAt)
  }

  /**
   * Whether an agent (or a page) has used it within `grace` of `now`, or has a request at its door open now: asked
   * again at the very moment of an idle stop, so a call that arrived after the stop was decided keeps the module
   * (Jalez/kehikko#770). The standings the stop was decided from are read a moment earlier, while the host asked
   * every module how it stands.
   */
  usedWithin(id: string, grace: number, now = Date.now()): boolean {
    if (this.#open.has(id)) return true
    const last = this.#lastNeeded.get(id)
    return last !== undefined && now - last < grace
  }

  /** A module that is no longer registered stops being remembered. */
  forgetAllBut(ids: Iterable<string>): void {
    const keep = new Set(ids)
    for (const id of [...this.#lastNeeded.keys()]) if (!keep.has(id)) this.#lastNeeded.delete(id)
    for (const id of [...this.#open.keys()]) if (!keep.has(id)) this.#open.delete(id)
  }
}
