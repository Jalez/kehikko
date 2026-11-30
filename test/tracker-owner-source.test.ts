import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

import type { Ran } from '../server/git/feedback.ts'
import { editTrackers, spell } from '../server/trackers/edit.ts'
import { CLOSED_MOST, SCOPE_REPOS, scopesOf, SEARCH_MOST, WIDE_FIRST } from '../server/trackers/githubWide.ts'
import { Trackers, WHOLE_EVERY_MS } from '../server/trackers/reading.ts'
import { covers, holds, readConfig, refAt, rowKeys, sourcesOf } from '../server/trackers/sources.ts'
import { ownerWide, rolesOf } from '../src/shared/trackerSources.ts'

/**
 * An owner's every repository as one source (`owner/*`): one search for all of them instead of a
 * request each. Against a fake `gh` whose answers have the shape GitHub's GraphQL gave (recorded
 * 2026-11-30: `search` with `issueCount`, `pageInfo` and mixed `Issue` and `PullRequest` nodes
 * carrying `repository`). Nothing here reaches GitHub.
 */

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-owner-source-')))
  mkdirSync(join(folder, '.git'))
  writeFileSync(join(folder, '.git', 'config'), '[remote "origin"]\n')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const START = Date.parse('2026-10-05T12:00:00.000Z')
const MIN = 60_000
const DAY = 24 * 60 * MIN
const iso = (ms: number) => new Date(ms).toISOString()
const file = () => join(folder, '.kehikot', 'host', 'trackers.json')
const json = () => JSON.parse(readFileSync(file(), 'utf8'))
const put = (value: unknown) => {
  mkdirSync(join(folder, '.kehikot', 'host'), { recursive: true })
  writeFileSync(file(), JSON.stringify(value))
}

interface It {
  repo: string
  number: number
  kind: 'issue' | 'change'
  state: 'OPEN' | 'CLOSED'
  updatedAt: string
  closedAt?: string | null
  isFork?: boolean
  isArchived?: boolean
  checks?: 'SUCCESS' | 'PENDING'
}

const ok = (out: unknown): Ran => ({ code: 0, out: JSON.stringify(out), err: '' })

/** A `gh` answering for `items` across an owner's repositories. `total` says a search found more than it gives. */
function fakeGh(items: It[], options: { origin?: string; total?: () => number } = {}) {
  const asked: string[] = []
  const node = (it: It) => ({
    __typename: it.kind === 'issue' ? 'Issue' : 'PullRequest',
    id: `${it.repo}#${it.number}`,
    number: it.number,
    state: it.state,
    title: `${it.repo} ${it.number}`,
    url: `https://github.com/${it.repo}/${it.kind === 'issue' ? 'issues' : 'pull'}/${it.number}`,
    createdAt: iso(START - 20 * DAY),
    updatedAt: it.updatedAt,
    closedAt: it.closedAt ?? null,
    author: { login: 'mona' },
    labels: { nodes: [] },
    assignees: { nodes: [] },
    timelineItems: { nodes: [{ __typename: 'IssueComment', createdAt: it.updatedAt, author: { __typename: 'User', login: 'bob' } }] },
    projectItems: { nodes: [] },
    ...(it.kind === 'change' ? { commits: { nodes: [{ commit: { committedDate: it.updatedAt, statusCheckRollup: { state: it.checks ?? 'SUCCESS' } } }] }, body: '', isDraft: false } : { linkedBranches: { nodes: [] } }),
    repository: { nameWithOwner: it.repo, isFork: it.isFork === true, isArchived: it.isArchived === true },
  })
  const run = async (argv: string[]): Promise<Ran> => {
    if (argv[0] === 'git') return { code: 0, out: options.origin ? `origin\t${options.origin} (fetch)\n` : '', err: '' }
    const query = (argv.find((a) => a.startsWith('query=')) ?? '').slice(6)
    asked.push(query || argv.join(' '))
    if (argv[1] === 'api' && argv[2] === 'user') return ok({ login: 'alice' })
    if (argv[1] === 'issue') return ok({ body: `body of ${argv[3]} in ${argv[5]}` })
    const listed = /repositoryOwner\(login: "([^"]+)"\) \{ repositories\(first: (\d+)(?:, after: "c(\d+)")?, ownerAffiliations: OWNER, isArchived: false(, isFork: false)?\)/.exec(query)
    if (listed) {
      const of = [...new Map(items.filter((it) => it.repo.toLowerCase().startsWith(`${listed[1]!.toLowerCase()}/`) && !it.isArchived && !(listed[4] && it.isFork)).map((it) => [it.repo, it])).keys()]
      const from = Number(listed[3] ?? 0)
      const to = from + Number(listed[2])
      const open = (repo: string, kind: It['kind']) => ({ totalCount: items.filter((it) => it.repo === repo && it.kind === kind && it.state === 'OPEN').length })
      return ok({ data: { repositoryOwner: { repositories: { pageInfo: { hasNextPage: to < of.length, endCursor: to < of.length ? `c${to}` : null }, nodes: of.slice(from, to).map((repo) => ({ nameWithOwner: repo, issues: open(repo, 'issue'), pullRequests: open(repo, 'change') })) } } } })
    }
    const search = /search\(query: ("(?:[^"\\]|\\.)*"), type: ISSUE, first: (\d+)(?:, after: "c(\d+)")?\)/.exec(query)
    if (search) {
      const q = JSON.parse(search[1]!) as string
      const since = /updated:>=(\S+)/.exec(q)?.[1]
      const closed = /closed:>=(\S+)/.exec(q)?.[1]
      const owner = /user:(\S+)/.exec(q)?.[1]
      const named = new Set([...q.matchAll(/repo:(\S+)/g)].map((m) => m[1]!.toLowerCase()))
      let found = items.filter((it) => (owner ? it.repo.toLowerCase().startsWith(`${owner.toLowerCase()}/`) : named.has(it.repo.toLowerCase())))
      if (since) found = found.filter((it) => it.updatedAt >= since)
      if (q.includes('is:open')) found = found.filter((it) => it.state === 'OPEN')
      if (closed) found = found.filter((it) => it.state === 'CLOSED' && (it.closedAt ?? '') >= closed)
      if (q.includes('is:issue')) found = found.filter((it) => it.kind === 'issue')
      if (q.includes('is:pr')) found = found.filter((it) => it.kind === 'change')
      found = [...found].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      const first = Number(search[2])
      const from = Number(search[3] ?? 0)
      const given = found.slice(0, SEARCH_MOST)
      const more = from + first < given.length
      return ok({ data: { search: { issueCount: options.total?.() ?? found.length, pageInfo: { hasNextPage: more, endCursor: more ? `c${from + first}` : null }, nodes: given.slice(from, from + first).map(node) } } })
    }
    const data: Record<string, unknown> = {}
    for (const m of query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{([\s\S]*?)(?=\n\}\s*(?:r\d+:|\}$))/g)) {
      const repo = `${m[2]}/${m[3]}`.toLowerCase()
      const known = items.some((it) => it.repo.toLowerCase() === repo)
      const here: Record<string, unknown> = {}
      for (const n of m[4]!.matchAll(/n(\d+): issueOrPullRequest/g)) {
        const it = items.find((one) => one.repo.toLowerCase() === repo && one.number === Number(n[1]))
        here[`n${n[1]}`] = it ? node(it) : null
      }
      data[m[1]!] = known ? here : null
    }
    return ok({ data })
  }
  return { run, asked, graphs: () => asked.filter((one) => one.startsWith('query')) }
}

function reading(items: It[], options: Parameters<typeof fakeGh>[1] = {}) {
  let clock = START
  const gh = fakeGh(items, options)
  const trackers = new Trackers({ run: (argv) => gh.run([...argv]), now: () => new Date(clock), log: () => {} })
  return {
    gh,
    trackers,
    read: (by: 'schedule' | 'press' = 'schedule') => trackers.refresh(folder, { project: true }, by),
    later: (ms: number) => (clock += ms),
    now: () => clock,
    refs: () => trackers.rowsHeld(folder).map((r) => r.ref).sort(),
  }
}

/** `n` repositories of acme with two open items each. */
const many = (n: number): It[] =>
  Array.from({ length: n }, (_, i) => [
    { repo: `acme/mod-${i}`, number: 1, kind: 'issue' as const, state: 'OPEN' as const, updatedAt: iso(START - (i + 1) * 60 * MIN) },
    { repo: `acme/mod-${i}`, number: 2, kind: 'change' as const, state: 'OPEN' as const, updatedAt: iso(START - (i + 1) * 61 * MIN) },
  ]).flat()

describe('in the file', () => {
  test('a host from before it reads the file whole and drops the key; as a source it would break it', () => {
    /* The schema this host had before owners, as it was. */
    const NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/
    const before = z.object({ version: z.literal(1), sources: z.array(z.object({ tracker: z.enum(['github', 'gitlab']), repo: z.string().regex(NAME) })).default([]), remotes: z.boolean().default(true) })
    expect(editTrackers(folder, { kind: 'add', input: 'acme/mod-*', tracker: 'github' }, []).outcome).toBe('changed')
    expect(json()).toEqual({ version: 1, owners: [{ tracker: 'github', repo: 'acme/mod-*' }] })
    expect(before.parse(json())).toEqual({ version: 1, sources: [], remotes: true })
    expect(before.safeParse({ version: 1, sources: json().owners }).success).toBe(false)
  })

  test('add, forks, off, on, reads, remove: one writer, the rest of the file kept', () => {
    put({ version: 1, sources: [{ tracker: 'github', repo: 'x/y', mine: 1 }], every: 5, theirs: true })
    const key = { tracker: 'github', host: 'github.com', repo: 'acme/*' } as const
    const edit = (e: Parameters<typeof editTrackers>[1]) => editTrackers(folder, e, [])
    expect(edit({ kind: 'add', input: 'https://github.com/acme/*' }).said).toStartWith('acme/* is added. Name a prefix')
    expect(edit({ kind: 'add', input: 'acme/*' }).outcome).toBe('unchanged')
    expect(edit({ kind: 'set', ...key, forks: true }).outcome).toBe('changed')
    expect(json().owners).toEqual([{ tracker: 'github', repo: 'acme/*', forks: true }])
    expect(edit({ kind: 'set', ...key, off: true }).outcome).toBe('changed')
    expect(sourcesOf((readConfig(folder) as { config: Parameters<typeof sourcesOf>[0] }).config, []).map((s) => s.repo)).toEqual(['x/y'])
    expect(edit({ kind: 'set', ...key, off: false }).outcome).toBe('changed')
    expect(edit({ kind: 'set', ...key, reads: { kinds: ['issues'] } }).outcome).toBe('changed')
    expect(edit({ kind: 'set', ...key, default: true }).why).toContain('no short spelling')
    expect(edit({ kind: 'add', input: 'other/*', default: true }).outcome).toBe('declined')
    expect(edit({ kind: 'set', tracker: 'github', host: 'github.com', repo: 'x/y', forks: true }).outcome).toBe('declined')
    expect(edit({ kind: 'remove', ...key }).outcome).toBe('changed')
    expect(json()).toEqual({ version: 1, sources: [{ tracker: 'github', repo: 'x/y', mine: 1 }], every: 5, theirs: true })
  })

  test('an entry this host cannot read is left out of what it reads and kept in the file', () => {
    put({ version: 1, owners: [{ tracker: 'forge', repo: 'a/*' }, { tracker: 'github', repo: 'a/b' }, { tracker: 'github', repo: 'acme/*' }] })
    const config = readConfig(folder)
    if (!config.ok) throw new Error(config.why)
    expect(sourcesOf(config.config, []).map((s) => s.repo)).toEqual(['acme/*'])
    editTrackers(folder, { kind: 'add', input: 'b/*' }, [])
    expect(json().owners).toHaveLength(4)
    put({ version: 1, owners: 'nonsense' })
    expect(readConfig(folder).ok).toBe(true)
  })

  test('what is typed', () => {
    expect(spell('acme/*')).toEqual({ ok: true, tracker: 'github', host: 'github.com', repo: 'acme/*' })
    expect(spell('acme/kehikko-*', 'github')).toMatchObject({ ok: true, repo: 'acme/kehikko-*' })
    expect(spell('acme/*', 'gitlab')).toMatchObject({ ok: false })
    expect(spell('*')).toMatchObject({ ok: false })
    expect(spell('a b/*')).toMatchObject({ ok: false })
    expect(ownerWide('acme/x" is:open/*')).toBeNull()
    expect(ownerWide('a" org:b/*')).toBeNull()
  })
})

describe('which source reads a repository', () => {
  const wide = { tracker: 'github', host: 'github.com', repo: 'Acme/kehikko-*', default: false, listed: true, wide: { forks: false, except: ['acme/kehikko-own'] } } as const
  const at = (repo: string, host = 'github.com') => ({ tracker: 'github', host, repo }) as const
  const own = { ...at('acme/kehikko-own'), default: true, listed: true }
  const all = [own, { ...wide, wide: { ...wide.wide, except: [...wide.wide.except] } }]

  test('its own source first, else the owner-wide one that covers it, else none', () => {
    const key = rowKeys(all)
    expect(key(at('ACME/kehikko-own'))).toBe('github|github.com|acme/kehikko-own')
    expect(key(at('acme/Kehikko-x'))).toBe('github|github.com|acme/kehikko-*')
    expect(key(at('acme/other'))).toBeNull()
    expect(key(at('acme/kehikko-x', 'ghe.example.org'))).toBeNull()
    expect(covers(all[1]!, at('acme/kehikko-own'))).toBe(false)
    expect(holds(own, at('acme/kehikko-own'))).toBe(true)
    expect(refAt(all, 'gh:acme/kehikko-x#4')).toMatchObject({ source: { repo: 'Acme/kehikko-*' }, at: { repo: 'acme/kehikko-x' } })
    expect(refAt(all, 'gh:acme/kehikko-own#4')?.source).toBe(own)
    expect(refAt(all, 'gh#4')?.source).toBe(own)
    expect(refAt([all[1]!], 'gh#4')).toBeNull()
  })

  test('a ref it covers takes no source of its own; one it does not, does; a repository that is off stays off', () => {
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/*' }], sources: [{ tracker: 'github', repo: 'acme/quiet', off: true }] })
    const config = readConfig(folder)
    if (!config.ok) throw new Error(config.why)
    const sources = sourcesOf(config.config, ['https://github.com/acme/own.git'], ['gh:acme/one#1', 'gh:acme/two#2', 'gh:other/three#3', 'gh:acme/quiet#4'])
    expect(sources.map((s) => s.repo)).toEqual(['acme/own', 'acme/*', 'other/three'])
    expect(sources.map((s) => s.default)).toEqual([true, false, false])
    expect(sources[1]!.wide?.except).toEqual(['acme/own', 'acme/quiet'])
    expect(sources[1]!.listed).toBe(true)
  })

  test('said as what it is', () => {
    const listed = { ...all[1]!, origin: 'file' as const, remote: null, off: false, at: null, error: null, issues: null, changes: null }
    expect(rolesOf(listed).join('; ')).toBe('added by you; every repository of Acme named kehikko-… your login can read, without archived ones and forks; recent issues and changes are listed')
    expect(rolesOf({ ...listed, repo: 'acme/*', forks: true })[1]).toBe('every repository of acme your login can read, without archived ones')
  })
})

describe('reading it', () => {
  beforeEach(() => put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/*' }] }))

  test('thirty-four repositories: the first read is three searches after the probe, an idle one is one, a change two', async () => {
    const items = many(34)
    const t = reading(items)
    expect((await t.read()).outcome).toBe('read')
    /* The probe; the open issues, the open changes, and what closed lately. */
    expect(t.gh.graphs()).toHaveLength(4)
    expect(t.refs()).toHaveLength(68)
    expect(t.refs()).toContain('gh:acme/mod-3#1')
    t.gh.asked.length = 0
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs()).toHaveLength(1)
    expect(t.refs()).toHaveLength(68)
    t.gh.asked.length = 0
    items[0]!.updatedAt = iso(t.now() + MIN)
    items.push({ repo: 'acme/brand-new', number: 1, kind: 'issue', state: 'OPEN', updatedAt: iso(t.now() + 2 * MIN) })
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs()).toHaveLength(2)
    expect(t.gh.graphs()[1]).toContain(`type: ISSUE, first: ${WIDE_FIRST})`)
    expect(t.gh.graphs()[1]).toContain('archived:false sort:updated-desc updated:>=')
    expect(t.refs()).toContain('gh:acme/brand-new#1')
    expect(t.trackers.rowsHeld(folder).find((r) => r.ref === 'gh:acme/mod-0#1')?.lastActivity?.login).toBe('bob')
  })

  test('a prefix reads only its repositories: searched by name on a whole listing, the owner filtered for what changed', async () => {
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/mod-*' }] })
    /* Thirty-four to read, and one repository beside them that would fill a search on its own. */
    const items = many(34)
    for (let i = 1; i <= SEARCH_MOST + 50; i += 1) items.push({ repo: 'acme/busy', number: i, kind: 'issue', state: 'OPEN', updatedAt: iso(START - i * 1000) })
    const t = reading(items)
    await t.read()
    /* The probe, the repositories, and their open issues, open changes and recently closed items. */
    expect(t.gh.graphs()).toHaveLength(5)
    expect(t.gh.graphs()[1]).toContain('repositoryOwner(login: "acme")')
    const searches = t.gh.graphs().slice(2)
    expect(searches.every((q) => q.includes('repo:acme/mod-') && !q.includes('user:') && !q.includes('acme/busy'))).toBe(true)
    expect(t.refs()).toHaveLength(68)
    expect((await t.trackers.describe(folder)).sources[0]?.note).toBeNull()
    t.gh.asked.length = 0
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs()).toHaveLength(1)
    /* A new repository of the prefix, and one beside it, both since: two requests, one row more. */
    items.push({ repo: 'acme/mod-new', number: 1, kind: 'issue', state: 'OPEN', updatedAt: iso(t.now() + MIN) })
    items.push({ repo: 'acme/other', number: 1, kind: 'issue', state: 'OPEN', updatedAt: iso(t.now() + MIN) })
    t.gh.asked.length = 0
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs()).toHaveLength(2)
    expect(t.refs()).toContain('gh:acme/mod-new#1')
    expect(t.refs()).not.toContain('gh:acme/other#1')
  })

  test('more than a hundred repositories are asked for page by page; none by that name reads nothing', async () => {
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/z-*' }] })
    const items: It[] = Array.from({ length: 130 }, (_, i) => ({ repo: `acme/a-${i}`, number: 1, kind: 'issue', state: 'OPEN', updatedAt: iso(START - i * MIN) }))
    items.push({ repo: 'acme/z-last', number: 1, kind: 'issue', state: 'OPEN', updatedAt: iso(START - 300 * MIN) })
    const t = reading(items)
    await t.read()
    expect(t.refs()).toEqual(['gh:acme/z-last#1'])
    expect(t.gh.graphs().filter((q) => q.includes('repositoryOwner'))).toHaveLength(2)
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/none-*' }] })
    t.gh.asked.length = 0
    t.later(15 * MIN)
    expect((await t.read()).outcome).toBe('read')
    expect(t.gh.graphs().filter((q) => q.includes('issueCount'))).toHaveLength(0)
    expect(t.refs()).toEqual([])
  })

  test('repositories that could not be listed fail the read and keep the rows', async () => {
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/mod-*' }] })
    const t = reading(many(2))
    await t.read()
    const run = t.gh.run
    t.gh.run = async (argv) => (argv.some((a) => a.includes('repositoryOwner')) ? { code: 1, out: '', err: 'dial tcp: no such host' } : run(argv))
    t.later(WHOLE_EVERY_MS)
    expect((await t.read()).outcome).toBe('failed')
    expect(t.refs()).toHaveLength(4)
  })

  test('a search’s repositories: no more than it takes, and no more items than it gives', () => {
    const repo = (n: number, issues: number) => ({ repo: `a/r${n}`, issues, pulls: 0 })
    const sizes = (list: ReturnType<typeof repo>[]) => scopesOf(list, (one) => one.issues).map((one) => one.split(' ').length)
    expect(sizes(Array.from({ length: SCOPE_REPOS + 1 }, (_, i) => repo(i, 1)))).toEqual([SCOPE_REPOS, 1])
    expect(sizes([repo(1, 600), repo(2, 400), repo(3, 1), repo(4, 2000), repo(5, 1)])).toEqual([2, 1, 1, 1])
    expect(scopesOf([], () => 0)).toEqual([])
  })

  test('a failed read keeps the rows and does not make the next probe say nothing changed', async () => {
    const items = many(2)
    const t = reading(items)
    await t.read()
    items[0]!.updatedAt = iso(t.now() + MIN)
    t.later(15 * MIN)
    const run = t.gh.run
    let n = 0
    t.gh.run = async (argv) => (argv.some((a) => a.startsWith('query=')) && ++n === 2 ? { code: 1, out: '', err: 'dial tcp: no such host' } : run(argv))
    expect((await t.read()).outcome).toBe('failed')
    expect(t.refs()).toHaveLength(4)
    t.gh.run = run
    t.gh.asked.length = 0
    t.later(15 * MIN)
    expect((await t.read()).outcome).toBe('read')
    expect(t.gh.graphs()).toHaveLength(2)
  })

  test('forks, archived repositories, other prefixes and repositories that are sources are left out', async () => {
    const at = iso(START - 60 * MIN)
    const items: It[] = [
      { repo: 'acme/kehikko-a', number: 1, kind: 'issue', state: 'OPEN', updatedAt: at },
      { repo: 'acme/kehikko-fork', number: 1, kind: 'issue', state: 'OPEN', updatedAt: at, isFork: true },
      { repo: 'acme/kehikko-old', number: 1, kind: 'issue', state: 'OPEN', updatedAt: at, isArchived: true },
      { repo: 'acme/other', number: 1, kind: 'issue', state: 'OPEN', updatedAt: at },
      { repo: 'acme/kehikko-own', number: 1, kind: 'issue', state: 'OPEN', updatedAt: at },
    ]
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/kehikko-*' }], sources: [{ tracker: 'github', repo: 'acme/kehikko-own', list: false }] })
    const t = reading(items)
    await t.read()
    expect(t.refs()).toEqual(['gh:acme/kehikko-a#1'])
    /* Nor when they are what changed. */
    for (const it of items.slice(1)) it.updatedAt = iso(t.now() + MIN)
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs().at(-1)).toContain('updated:>=')
    expect(t.refs()).toEqual(['gh:acme/kehikko-a#1'])
    editTrackers(folder, { kind: 'set', tracker: 'github', host: 'github.com', repo: 'acme/kehikko-*', forks: true }, [])
    t.later(15 * MIN)
    await t.read()
    /* The choice changed, so the listing is whole though nothing moved. */
    expect(t.refs()).toEqual(['gh:acme/kehikko-a#1', 'gh:acme/kehikko-fork#1'])
  })

  test('named refs of several repositories are one query, and one that does not exist is not found', async () => {
    const items = many(3)
    items.push({ repo: 'acme/mod-0', number: 90, kind: 'issue', state: 'CLOSED', updatedAt: iso(START - 300 * DAY), closedAt: iso(START - 300 * DAY) })
    items.push({ repo: 'acme/mod-1', number: 91, kind: 'issue', state: 'CLOSED', updatedAt: iso(START - 300 * DAY), closedAt: iso(START - 300 * DAY) })
    const t = reading(items)
    await t.read()
    t.trackers.get(folder, { refs: ['gh:acme/mod-0#90', 'gh:ACME/mod-1#91', 'gh:acme/nothing#1', 'gh:acme/mod-2#999'] })
    t.gh.asked.length = 0
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs().filter((q) => q.includes('issueOrPullRequest'))).toHaveLength(1)
    const got = t.trackers.get(folder, { refs: ['gh:acme/mod-0#90', 'gh:ACME/mod-1#91', 'gh:acme/nothing#1', 'gh:acme/mod-2#999'] })
    if ('refused' in got) throw new Error(got.refused)
    expect(got.rows.map((r) => r.ref)).toEqual(['gh:acme/mod-0#90', 'gh:ACME/mod-1#91'])
    expect(got.missing).toEqual([{ ref: 'gh:acme/nothing#1', reason: 'not-found' }, { ref: 'gh:acme/mod-2#999', reason: 'not-found' }])
  })

  test('open changes whose CI was running are read again, across repositories, in one query', async () => {
    const items = many(3)
    for (const it of items) if (it.kind === 'change') it.checks = 'PENDING'
    const t = reading(items)
    await t.read()
    for (const it of items) it.checks = 'SUCCESS'
    t.gh.asked.length = 0
    t.later(15 * MIN)
    await t.read()
    expect(t.gh.graphs()).toHaveLength(2)
    expect(t.trackers.rowsHeld(folder).filter((r) => r.kind === 'change').map((r) => r.pipeline)).toEqual(['success', 'success', 'success'])
  })

  test('a notice’s refs that closed are known by their own repository', async () => {
    const items = many(2)
    Object.assign(items[0]!, { state: 'CLOSED', closedAt: iso(START - MIN) })
    const t = reading(items)
    await t.read()
    expect(t.trackers.spelled(folder, 'gh:ACME/mod-0#1')).toBe('gh:acme/mod-0#1')
    expect(t.trackers.spelled(folder, 'gh:acme/mod-1#1')).toBe('gh:acme/mod-1#1')
    expect(t.trackers.closedAmong(folder, ['gh:acme/mod-0#1', 'gh:acme/mod-1#1', 'gh:acme/nothing#1'])).toEqual(['gh:acme/mod-0#1'])
  })

  test('an item’s detail is read from its own repository', async () => {
    const t = reading(many(2))
    await t.read()
    t.trackers.get(folder, { refs: ['gh:acme/mod-1#1'] }, 'detail')
    await new Promise((done) => setTimeout(done, 20))
    const got = t.trackers.get(folder, { refs: ['gh:acme/mod-1#1'] }, 'detail')
    if ('refused' in got) throw new Error(got.refused)
    expect(got.rows[0]?.detail?.body).toBe('body of 1 in acme/mod-1')
  })

  test('more than search gives is said until the next whole listing, and is not a failure', async () => {
    const items: It[] = Array.from({ length: CLOSED_MOST + 20 }, (_, i) => ({ repo: 'acme/busy', number: i + 1, kind: 'issue', state: 'CLOSED', updatedAt: iso(START - (i + 1) * MIN), closedAt: iso(START - (i + 1) * MIN) }))
    const t = reading(items)
    expect((await t.read()).outcome).toBe('read')
    expect(t.refs()).toHaveLength(CLOSED_MOST)
    const note = async () => (await t.trackers.describe(folder)).sources[0]
    expect((await note())?.note).toBe(`The newest ${CLOSED_MOST} of ${CLOSED_MOST + 20} recently closed items are held.`)
    expect((await note())?.error).toBeNull()
    /* Kept over a read of what changed; the next of them lists only that. */
    items[0]!.updatedAt = iso(t.now() + MIN)
    t.later(15 * MIN)
    t.gh.asked.length = 0
    await t.read()
    expect(t.gh.graphs()).toHaveLength(2)
    expect((await note())?.note).toContain('recently closed')
    items.length = 10
    t.later(WHOLE_EVERY_MS)
    await t.read()
    expect((await note())?.note).toBeNull()
  })

  test('open items past the search limit are said as that', async () => {
    const items: It[] = Array.from({ length: SEARCH_MOST + 5 }, (_, i) => ({ repo: 'acme/busy', number: i + 1, kind: 'issue', state: 'OPEN', updatedAt: iso(START - (i + 1) * MIN) }))
    const t = reading(items)
    await t.read()
    expect(t.refs()).toHaveLength(SEARCH_MOST)
    expect((await t.trackers.describe(folder)).sources[0]?.note).toContain(`the newest ${SEARCH_MOST} of ${SEARCH_MOST + 5} were read`)
  })

  test('removed, its rows go; a repository made a source takes its own rows over, once each', async () => {
    const t = reading(many(2))
    await t.read()
    expect(t.refs()).toHaveLength(4)
    expect((await t.trackers.describe(folder)).sources[0]).toMatchObject({ repo: 'acme/*', issues: 2, changes: 2 })
    editTrackers(folder, { kind: 'remove', tracker: 'github', host: 'github.com', repo: 'acme/*' }, [])
    editTrackers(folder, { kind: 'add', input: 'other/*' }, [])
    t.later(15 * MIN)
    await t.read()
    expect(t.refs()).toEqual([])
  })

  test('open issues and open changes each reach the search limit', async () => {
    const items: It[] = Array.from({ length: 2 * SEARCH_MOST }, (_, i) => ({ repo: 'acme/busy', number: i + 1, kind: i % 2 ? 'issue' : 'change', state: 'OPEN', updatedAt: iso(START - (i + 1) * MIN) }))
    const t = reading(items)
    await t.read()
    expect(t.refs()).toHaveLength(2 * SEARCH_MOST)
    expect((await t.trackers.describe(folder)).sources[0]?.note).toBeNull()
  })

  test('the kinds it reads narrow the search', async () => {
    put({ version: 1, owners: [{ tracker: 'github', repo: 'acme/*', reads: { kinds: ['issues'], closed: false } }] })
    const t = reading(many(2))
    await t.read()
    const searches = t.gh.graphs().filter((q) => q.includes('issueCount'))
    expect(searches).toHaveLength(1)
    expect(searches[0]).toContain('is:issue is:open')
    expect(t.refs()).toEqual(['gh:acme/mod-0#1', 'gh:acme/mod-1#1'])
  })
})
