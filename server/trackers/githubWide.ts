import { LIMITS, type TrackerRow } from 'kehikot-module-protocol'

import { ownerWide } from '../../src/shared/trackerSources.ts'
import { closedSince } from '../../src/shared/trackerReads.ts'
import type { Ran } from '../git/feedback.ts'
import { chunks, clip, nodes, obj, str, type BoardsRead, type ListHow, type Probe, type Read, type Wanted, UNKNOWN } from './common.ts'
import { covers, type Source } from './sources.ts'

/**
 * An owner's every repository on GitHub, read as one source (`owner/*`, `owner/prefix*`).
 *
 * A source per repository asks each one: thirty-four conditional probes a read, and a query for each
 * that moved. Here one GraphQL `search` finds the items of every repository of the owner the login
 * can read, and one more says whether anything moved at all:
 *
 * - `changed`: the owner's `PROBE` newest updated items, by id and time, against the probe kept.
 *   Search has no 304, so an idle read is one request of one point.
 * - `list`: pages of `WIDE_PAGE`, newest updated first. The fields are the ones a repository's
 *   listing asks (`ISSUE_GRAPH`, `PULL_GRAPH` in `github.ts`), so a row says as much here.
 * - `refs`: the named numbers of several repositories, fifty to a query.
 *
 * ## What search leaves out, and what is left out of it
 *
 * Search gives at most `SEARCH_MOST` results for one query and has no wildcard for a repository's name.
 * So a whole listing of a prefix asks the owner's repositories first (`reposOf`, a request per hundred)
 * and searches those by name, in as many searches as keep each under the limit (`scopesOf`); the whole
 * owner is one scope. A listing that meets the limit says so (`note`). The prefix, forks, archived repositories (also `archived:false` in the query) and the repositories that are sources
 * themselves (`Source.wide`) are left out of what came back. The index may lag, so a read of what
 * changed starts `LAG_MS` earlier than a repository's does.
 */

/** Items to a page: the same a repository's listing reads of both halves at its usual size. */
export const WIDE_PAGE = 50
/** The first page of a read of what changed: most find a handful. */
export const WIDE_FIRST = 20
/** What GitHub's search gives of one query at most. */
export const SEARCH_MOST = 1000
/**
 * Recently closed items a whole listing reads at most. A busy owner closes more in a month than search
 * gives, and a page of fifty takes GitHub seconds: what is open is what the listing is for.
 */
export const CLOSED_MOST = 300
/** Repositories named in one search: GitHub took a hundred (2580 characters) and counted them right, measured 2026-11-30. */
export const SCOPE_REPOS = 80
/** Pages of a hundred repositories asked of an owner at most. */
const REPO_PAGES = 10
/** Newest items a probe compares: more than one, so an item indexed late still shows. */
export const PROBE = 10
const LAG_MS = 8 * 60_000

/** What `github.ts` lends: its one GraphQL call, its fields and its rows. */
export interface WideTools {
  /** One query, with the boards and the linked branches when the host gives them. */
  graph(source: Source, build: (boards: boolean, branches: boolean) => string): Promise<{ ran: Ran; answer: unknown; boards: boolean }>
  /** One query as it is: no boards asked, so nothing is learned of whether the host shows them. */
  ask(source: Source, query: string): Promise<{ ran: Ran; answer: unknown }>
  issueGraph(boards: boolean, branches: boolean): string
  pullGraph(boards: boolean): string
  issueRow(source: Source, raw: unknown, now: string): TrackerRow | null
  pullRow(source: Source, raw: unknown, now: string): TrackerRow | null
  link(rows: TrackerRow[]): TrackerRow[]
  boardsRead(boards: boolean, items: readonly unknown[]): BoardsRead
  trouble(ran: Ran, host: string): string
  size(host: string, full: number): number
}

const REPOSITORY = 'repository { nameWithOwner isFork isArchived }'
const CURSOR = /^[A-Za-z0-9+/=:_-]{1,200}$/
const REPO_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

/** One repository of an owner-wide source, as the source its rows are made for. */
const oneOf = (source: Source, repo: string): Source => ({ tracker: source.tracker, host: source.host, repo, default: false, listed: true })

/** What every query asks, whatever its scope: nothing archived, newest updated first. */
const EVERY = 'archived:false sort:updated-desc'
/** The scope of a query of everything the owner has. */
const wholeOwner = (source: Source): string => `user:${ownerWide(source.repo)!.owner}`

/** A repository of the owner's, and how many open items it has. */
export interface OwnerRepo {
  repo: string
  issues: number
  pulls: number
}

/**
 * The owner's repositories a prefix names, without archived ones, forks unless they are read, and
 * the ones that are sources themselves: a page of a hundred to a request, one point each.
 */
export async function reposOf(tools: Pick<WideTools, 'ask' | 'trouble'>, source: Source): Promise<OwnerRepo[] | { why: string }> {
  const { owner } = ownerWide(source.repo)!
  const out: OwnerRepo[] = []
  let after: string | null = null
  for (let page = 0; page < REPO_PAGES; page += 1) {
    const got = await tools.ask(
      source,
      `query { repositoryOwner(login: "${owner}") { repositories(first: 100${after ? `, after: "${after}"` : ''}, ownerAffiliations: OWNER, isArchived: false${source.wide?.forks ? '' : ', isFork: false'}) { pageInfo { hasNextPage endCursor } nodes { nameWithOwner issues(states: OPEN) { totalCount } pullRequests(states: OPEN) { totalCount } } } } }`,
    )
    const listed = obj(obj(obj(obj(got.answer).data).repositoryOwner).repositories)
    if (!Array.isArray(listed.nodes)) return { why: tools.trouble(got.ran, source.host) }
    for (const raw of nodes(listed).map(obj)) {
      const repo = str(raw.nameWithOwner)
      if (!REPO_NAME.test(repo) || !covers(source, { tracker: source.tracker, host: source.host, repo })) continue
      const open = (v: unknown) => (typeof obj(v).totalCount === 'number' ? (obj(v).totalCount as number) : 0)
      out.push({ repo, issues: open(raw.issues), pulls: open(raw.pullRequests) })
    }
    const info = obj(listed.pageInfo)
    const cursor = str(info.endCursor)
    if (info.hasNextPage !== true || !CURSOR.test(cursor)) break
    after = cursor
  }
  return out
}

/** Repositories as search scopes: at most `SCOPE_REPOS` in one, and no more items than a search gives. */
export function scopesOf(repos: readonly OwnerRepo[], count: (one: OwnerRepo) => number): string[] {
  const out: Array<{ names: string[]; items: number }> = []
  for (const one of repos) {
    const last = out.at(-1)
    if (last && last.names.length < SCOPE_REPOS && last.items + count(one) <= SEARCH_MOST) {
      last.names.push(`repo:${one.repo}`)
      last.items += count(one)
    } else out.push({ names: [`repo:${one.repo}`], items: count(one) })
  }
  return out.map((one) => one.names.join(' '))
}

/**
 * The searches one listing makes. What changed since is asked of the whole owner and filtered (a
 * handful of items, and a repository made since is among them). A whole listing asks what is open,
 * its issues and its pull requests apart so that each may reach `SEARCH_MOST`, and what closed in
 * the window; or everything. `repos`, for a prefix, narrows each to those repositories: search has
 * no wildcard for a repository's name, and filtering afterwards would spend the limit on the rest.
 */
export function searchesFor(source: Source, now: string, how?: ListHow, repos: readonly OwnerRepo[] | null = null): Array<{ q: string; closed?: true }> {
  const reads = how?.reads
  const issues = !reads || reads.kinds.includes('issues')
  const changes = !reads || reads.kinds.includes('changes')
  const only = issues === changes ? '' : issues ? ' is:issue' : ' is:pr'
  const scopes = (count: (one: OwnerRepo) => number) => (repos ? scopesOf(repos, count) : [wholeOwner(source)])
  if (how?.since) return [{ q: `${wholeOwner(source)} ${EVERY}${only} updated:>=${new Date(Date.parse(how.since) - LAG_MS).toISOString()}` }]
  if (!reads || reads.closed === true) return scopes(() => 0).map((one) => ({ q: `${one} ${EVERY}${only}` }))
  const open = [
    ...(only !== ' is:pr' ? scopes((one) => one.issues).map((one) => ({ q: `${one} ${EVERY} is:issue is:open` })) : []),
    ...(only !== ' is:issue' ? scopes((one) => one.pulls).map((one) => ({ q: `${one} ${EVERY} is:pr is:open` })) : []),
  ]
  if (reads.closed === false) return open
  const from = closedSince(reads, Date.parse(now))!
  return [...open, ...scopes(() => 0).map((one) => ({ q: `${one} ${EVERY}${only} is:closed closed:>=${from}`, closed: true as const }))]
}

/** One page of a search. The query is this host's own words: an owner name, instants and qualifiers. */
export function searchQuery(tools: Pick<WideTools, 'issueGraph' | 'pullGraph'>, q: string, after: string | null, size: number, boards: boolean, branches: boolean): string {
  return `query { search(query: ${JSON.stringify(q)}, type: ISSUE, first: ${size}${after ? `, after: "${after}"` : ''}) { issueCount pageInfo { hasNextPage endCursor } nodes { __typename
  ... on Issue { ${tools.issueGraph(boards, branches)} ${REPOSITORY} }
  ... on PullRequest { ${tools.pullGraph(boards)} ${REPOSITORY} } } } }`
}

/** A found item's row, or null when it is not one this source reads. */
function rowOf(tools: WideTools, source: Source, raw: unknown, now: string): TrackerRow | null {
  const node = obj(raw)
  const repository = obj(node.repository)
  const repo = str(repository.nameWithOwner)
  if (!REPO_NAME.test(repo) || repository.isArchived === true || (repository.isFork === true && source.wide?.forks !== true)) return null
  if (!covers(source, { tracker: source.tracker, host: source.host, repo })) return null
  const at = oneOf(source, repo)
  return str(node.__typename) === 'PullRequest' ? tools.pullRow(at, raw, now) : tools.issueRow(at, raw, now)
}

export async function listWide(tools: WideTools, source: Source, limit: number, now: string, how?: ListHow): Promise<Read> {
  const items: unknown[] = []
  let boards = true
  let partial: string | undefined
  const counts = { open: { read: 0, found: 0, cut: false }, closed: { read: 0, found: 0, cut: false } }
  const repos = ownerWide(source.repo)!.prefix && !how?.since ? await reposOf(tools, source) : null
  if (repos && 'why' in repos) return { ok: false, why: repos.why }
  for (const { q, closed } of searchesFor(source, now, how, repos)) {
    const most = closed ? Math.min(limit, CLOSED_MOST) : limit
    let after: string | null = null
    let read = 0
    let found = 0
    for (let pages = 0; read < most; ) {
      const size = Math.min(tools.size(source.host, WIDE_PAGE), how?.since && pages === 0 ? WIDE_FIRST : WIDE_PAGE)
      const at: string | null = after
      const got = await tools.graph(source, (b, branches) => searchQuery(tools, q, at, size, b, branches))
      if (got.ran.timedOut && size > 1) continue
      pages += 1
      boards &&= got.boards
      const search = obj(obj(obj(got.answer).data).search)
      if (!Array.isArray(search.nodes)) {
        const why = tools.trouble(got.ran, source.host)
        if (!items.length) return { ok: false, why }
        partial = clip(`${why} ${items.length} items were read; the rest are as last read.`, LIMITS.REASON)
        break
      }
      const page = nodes(search)
      items.push(...page)
      read += page.length
      found = typeof search.issueCount === 'number' ? search.issueCount : found
      const info = obj(search.pageInfo)
      const cursor = str(info.endCursor)
      if (info.hasNextPage !== true || !CURSOR.test(cursor)) break
      after = cursor
    }
    const count = closed ? counts.closed : counts.open
    count.read += read
    count.found += found
    if (found > read && read >= most) count.cut = true
    if (partial) break
  }
  const note = [
    ...(counts.open.cut
      ? [`GitHub’s search gives at most ${SEARCH_MOST} items: the newest ${counts.open.read} of ${counts.open.found} were read. Read fewer kinds or states here, name a prefix (owner/prefix*), or add the repositories that matter as sources of their own.`]
      : []),
    ...(counts.closed.cut ? [`The newest ${counts.closed.read} of ${counts.closed.found} recently closed items are held.`] : []),
  ].join(' ')
  const seen = new Map<string, TrackerRow>()
  for (const one of items) {
    const row = rowOf(tools, source, one, now)
    if (row) seen.set(row.ref, row)
  }
  return {
    ok: true,
    rows: tools.link([...seen.values()]),
    notFound: [],
    boards: tools.boardsRead(boards, items),
    ...(partial ? { partial } : {}),
    /* Over every item the search answered, the ones of other repositories too: the tracker's newest — but only from a
       search of the whole owner; a prefix's whole listing searches its repositories by name, and says nothing of the
       rest, which the next listing of what changed searches (null: not known). */
    newest: repos ? null : items.reduce<string | null>((most, one) => {
      const at = str(obj(one).updatedAt)
      return at && (!most || Date.parse(at) > Date.parse(most)) ? at : most
    }, null),
    note: note ? clip(note, LIMITS.REASON) : null,
  }
}

/** The named numbers of several repositories, fifty to a query. */
export async function refsWide(tools: WideTools, source: Source, wanted: readonly Wanted[], now: string): Promise<Read> {
  const asked = [...new Map(wanted.flatMap((w) => (w.repo && REPO_NAME.test(w.repo) ? [[`${w.repo.toLowerCase()}#${w.number}`, { repo: w.repo, number: w.number }] as const] : []))).values()]
  const rows: TrackerRow[] = []
  const items: unknown[] = []
  let boards = true
  for (const group of chunks(asked, 50)) {
    const repos = [...new Map(group.map((one) => [one.repo.toLowerCase(), one.repo])).entries()]
    const got = await tools.graph(source, (b, branches) => {
      const parts = repos.map(([key, repo], i) => {
        const [owner, name] = repo.split('/')
        const numbers = group.filter((one) => one.repo.toLowerCase() === key).map((one) => one.number)
        return `r${i}: repository(owner: "${owner}", name: "${name}") {\n${numbers
          .map((n) => `n${n}: issueOrPullRequest(number: ${Math.trunc(n)}) { __typename
  ... on Issue { ${tools.issueGraph(b, branches)} }
  ... on PullRequest { ${tools.pullGraph(b)} } }`)
          .join('\n')}\n}`
      })
      return `query { ${parts.join('\n')} }`
    })
    boards &&= got.boards
    const data = obj(obj(got.answer).data)
    /* A number or a repository that does not exist is null beside the rest; nothing at all is a failure. */
    if (!repos.some((_, i) => `r${i}` in data)) return { ok: false, why: tools.trouble(got.ran, source.host) }
    for (const [i, [key, repo]] of repos.entries()) {
      for (const one of group) {
        if (one.repo.toLowerCase() !== key) continue
        const node = obj(data[`r${i}`])[`n${one.number}`]
        if (node === null || node === undefined) continue
        items.push(node)
        const at = oneOf(source, repo)
        const made = str(obj(node).__typename) === 'PullRequest' ? tools.pullRow(at, node, now) : tools.issueRow(at, node, now)
        if (made) rows.push(made)
      }
    }
  }
  return { ok: true, rows, notFound: [], boards: tools.boardsRead(boards, items) }
}

/** Whether anything of the owner's was updated since the probe kept: its newest items, by id and time. */
export async function changedWide(tools: WideTools, source: Source, kept: Map<string, string>, reader = ''): Promise<Probe> {
  const q = `${wholeOwner(source)} ${EVERY}`
  /* Per reading, for `Adapter.changed`'s reason. */
  const key = `${reader}|${source.host}|${q}`
  const got = await tools.ask(
    source,
    `query { search(query: ${JSON.stringify(q)}, type: ISSUE, first: ${PROBE}) { nodes { ... on Issue { id updatedAt } ... on PullRequest { id updatedAt } } } }`,
  )
  const search = obj(obj(obj(got.answer).data).search)
  if (!Array.isArray(search.nodes)) return UNKNOWN
  const now = JSON.stringify(nodes(search).map((one) => [str(obj(one).id), str(obj(one).updatedAt)]))
  if (kept.get(key) === now) return { changed: false, keep: () => {} }
  return { changed: true, keep: () => void kept.set(key, now) }
}
