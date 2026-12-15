/**
 * Orders for a page that is resting: kept on the host, handed over when it is back.
 *
 * A page nobody can see lets go of its news stream (`src/host/awayRest.ts`) and
 * says so first (`POST /host/open` with `resting: true`). An agent's press,
 * address, jump or frame order for that page then has no stream to go down.
 * Rather than "not listening", the host keeps it — the LATEST of each kind, for
 * `HOLD_MS` — and writes it to the page's next stream, the moment the person
 * brings the window back. The agent is told exactly that (`HELD_WHY`).
 *
 * The latest of each kind, because an order is about how things should be when
 * the person looks: two jumps while away end where the second one went. A
 * resting mark lasts as long as a page's own report does (`STALE_MS`), and is
 * cleared by the page's next stream or its next report that does not rest
 * (which includes its going away). Held orders go down the next stream.
 */
import { STALE_MS } from './open.ts'

/** How long a held order waits for its page to come back. */
export const HOLD_MS = 10 * 60_000

/** What the agent is told of an order that was held. */
export const HELD_WHY =
  'The person’s Kehikot window is hidden, so nothing could be done there now. This is kept and happens the '
  + `moment they bring the window back, if that is within ${HOLD_MS / 60_000} minutes.`

export type OrderKind = 'press' | 'address' | 'jump' | 'frame'

export class HeldOrders<News> {
  #resting = new Map<string, number>()
  #held = new Map<string, Map<OrderKind, { news: News; until: number }>>()

  constructor(private readonly now: () => number = Date.now) {}

  /** The page said it is letting go of its stream. */
  rest(page: string): void {
    this.#resting.set(page, this.now())
  }

  /**
   * The page reported without resting: no more orders are kept for it. What is already kept waits for its
   * next stream — the report on becoming visible may land before the stream does.
   */
  awake(page: string): void {
    this.#resting.delete(page)
    const held = this.#held.get(page)
    if (!held) return
    const now = this.now()
    for (const [kind, one] of held) if (one.until <= now) held.delete(kind)
    if (!held.size) this.#held.delete(page)
  }

  /** A stream of the page opened: what was held for it, and not expired, is taken. */
  back(page: string): News[] {
    this.#resting.delete(page)
    const held = this.#held.get(page)
    this.#held.delete(page)
    if (!held) return []
    const now = this.now()
    return [...held.values()].filter((one) => one.until > now).map((one) => one.news)
  }

  /** Whether this page said it rests, recently enough to be believed. */
  resting(page: string): boolean {
    const since = this.#resting.get(page)
    if (since === undefined) return false
    if (this.now() - since > STALE_MS) {
      this.#resting.delete(page)
      this.#held.delete(page)
      return false
    }
    return true
  }

  /** Keep an order for a resting page, over any earlier one of its kind. `false`: the page is not resting. */
  hold(page: string, kind: OrderKind, news: News): boolean {
    if (!this.resting(page)) return false
    const mine = this.#held.get(page) ?? new Map()
    mine.set(kind, { news, until: this.now() + HOLD_MS })
    this.#held.set(page, mine)
    return true
  }
}
