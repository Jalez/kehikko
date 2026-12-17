import type { Ran } from '../git/feedback.ts'
import { chunks, obj, str, type HttpGet, type ListHow } from './common.ts'
import type { Source } from './sources.ts'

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

const whereOf = (source: Source) => `${source.host}|${source.repo.toLowerCase()}`
const sincePath = (repo: string, since: string): string => `repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=${SINCE_PAGE}&since=${encodeURIComponent(since)}`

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

  keep(source: Source, node: unknown, boards: boolean, now: number): void {
    const one = obj(node)
    const updatedAt = Date.parse(str(one.updatedAt))
    if (typeof one.number !== 'number' || !Number.isFinite(updatedAt)) return
    const key = `${whereOf(source)}#${one.number}`
    this.#items.delete(key)
    this.#items.set(key, { node, updatedAt, boards, at: now, openChange: str(one.__typename) === 'PullRequest' && str(one.state) === 'OPEN' })
    if (this.#items.size > MOST) this.#items.delete(this.#items.keys().next().value!)
  }

  /** The item as read at this version, while that still answers for it. */
  at(source: Source, moved: Moved, now: number): { node: unknown; boards: boolean } | null {
    const held = this.#items.get(`${whereOf(source)}#${moved.number}`)
    if (!held || held.updatedAt !== Date.parse(moved.updatedAt)) return null
    return now - held.at < (held.openChange ? OPEN_CHANGE_MS : SETTLED_MS) ? held : null
  }
}

/** What `github.ts` reads an item and asks GraphQL with. */
export interface SinceTools<Hub> {
  issue(boards: boolean, branches: boolean): string
  pull(boards: boolean): string
  repository(source: Source): string
  graph(hub: Hub, source: Source, build: (boards: boolean, branches: boolean) => string): Promise<{ answer: unknown; ran: Ran; boards: boolean }>
  trouble(ran: Ran, host: string): string
}

interface SinceHub {
  clock: () => number
  http: HttpGet | undefined
  timed: (argv: string[], host: string) => Promise<Ran>
  items: ReadItems
}

/** At most this many items in one query, as a listing's page. */
const GROUP = 50

/** What changed since `how.since`, by REST's list of it and the items by number; null when a listing is to say it instead. */
export async function readSince<Hub extends SinceHub>(hub: Hub, source: Source, how: ListHow, tools: SinceTools<Hub>): Promise<{ ok: true; items: unknown[]; boards: boolean } | { ok: false; why: string } | null> {
  const listed = movedOf(await restList(hub, source, sincePath(source.repo, how.since!)))
  if (!listed) return null
  const kinds = how.reads?.kinds
  const items: unknown[] = []
  const ask: Moved[] = []
  let boards = true
  for (const one of listed) {
    if (kinds && !kinds.includes(one.pull ? 'changes' : 'issues')) continue
    const held = hub.items.at(source, one, hub.clock())
    if (held) items.push(held.node)
    else ask.push(one)
    if (held) boards &&= held.boards
  }
  for (const group of chunks(ask, GROUP)) {
    const got = await tools.graph(hub, source, (withBoards, branches) => movedQuery(source, group, tools, withBoards, branches))
    const data = obj(obj(obj(got.answer).data).repository)
    if (!Object.keys(data).length) return { ok: false, why: tools.trouble(got.ran, source.host) }
    boards &&= got.boards
    for (const node of group.map((one) => data[`n${one.number}`])) {
      if (node === null || node === undefined) continue
      items.push(node)
      hub.items.keep(source, node, got.boards, hub.clock())
    }
  }
  return { ok: true, items, boards }
}

/** REST's list, asked in this process when that can be, else with `gh`; '' when neither answered. */
async function restList(hub: SinceHub, source: Source, path: string): Promise<string> {
  const got = hub.http ? await hub.http('gh', source.host, path, undefined).catch(() => null) : null
  if (got?.status === 200) return got.body
  const ran = await hub.timed(['gh', 'api', path, ...(source.host !== 'github.com' ? ['--hostname', source.host] : [])], source.host)
  return ran.code === 0 ? ran.out : ''
}

/** The GraphQL for items whose kind is known: each is asked only its own kind's fields, so an issue costs next to nothing. */
function movedQuery<Hub>(source: Source, moved: readonly Moved[], tools: SinceTools<Hub>, boards: boolean, branches: boolean): string {
  const asked = moved.map(({ number, pull }) => (pull ? `n${number}: pullRequest(number: ${number}) { __typename ${tools.pull(boards)} }` : `n${number}: issue(number: ${number}) { __typename ${tools.issue(boards, branches)} }`))
  return `query { ${tools.repository(source)} {\n${asked.join('\n')}\n} }`
}
