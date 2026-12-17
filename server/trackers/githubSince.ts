import { obj, str } from './common.ts'

/**
 * What changed in one GitHub repository since an instant, at about a GraphQL point an item instead of fifteen a read.
 *
 * GitHub prices a listing by the items it COULD return, each with its people, threads and timeline: the page of ten
 * issues and ten pull requests that finds the two that changed costs 15 points. REST's issues list names the two in one
 * request of the other limit, and the query then asks for those by number and kind. A change another reading, or the
 * last one (a read asks again from a little before it), already read at that `updated_at` is not asked at all.
 */

/** More than one REST page of changes is listed as before: by then a listing is the cheaper way. */
export const SINCE_PAGE = 100
/** How long an item read at a version answers for it. An open change's checks move without its version, so only a moment. */
export const SETTLED_MS = 10 * 60_000
export const OPEN_CHANGE_MS = 30_000
const MOST = 500

export interface Moved {
  number: number
  pull: boolean
  updatedAt: string
}

export const sincePath = (repo: string, since: string): string => `repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=${SINCE_PAGE}&since=${encodeURIComponent(since)}`

/** The items REST's issues list names, or null when it is no such list or there may be more than it holds. */
export function movedOf(body: string): Moved[] | null {
  let answer: unknown
  try {
    answer = JSON.parse(body)
  } catch {
    return null
  }
  if (!Array.isArray(answer) || answer.length >= SINCE_PAGE) return null
  const out: Moved[] = []
  for (const one of answer.map(obj)) {
    if (typeof one.number !== 'number' || !Number.isInteger(one.number)) return null
    out.push({ number: one.number, pull: one.pull_request !== undefined && one.pull_request !== null, updatedAt: str(one.updated_at) })
  }
  return out
}

/** The newest answer this process read of each item, by repository and number. */
export class ReadItems {
  readonly #items = new Map<string, { node: unknown; updatedAt: number; boards: boolean; at: number; openChange: boolean }>()

  keep(where: string, node: unknown, boards: boolean, now: number): void {
    const one = obj(node)
    const updatedAt = Date.parse(str(one.updatedAt))
    if (typeof one.number !== 'number' || !Number.isFinite(updatedAt)) return
    const key = `${where}#${one.number}`
    this.#items.delete(key)
    this.#items.set(key, { node, updatedAt, boards, at: now, openChange: str(one.__typename) === 'PullRequest' && str(one.state) === 'OPEN' })
    if (this.#items.size > MOST) this.#items.delete(this.#items.keys().next().value!)
  }

  /** The item as read at this version, while that still answers for it. */
  at(where: string, moved: Moved, now: number): { node: unknown; boards: boolean } | null {
    const held = this.#items.get(`${where}#${moved.number}`)
    if (!held || held.updatedAt !== Date.parse(moved.updatedAt)) return null
    return now - held.at < (held.openChange ? OPEN_CHANGE_MS : SETTLED_MS) ? held : null
  }
}
