import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RefWatches } from '../../server/answers/refWatches.ts'
import type { Ran } from '../../server/git/feedback.ts'
import { clearingWith } from '../../server/projects/pullOnce.ts'
import { Peeks } from '../../server/trackers/peek.ts'
import { Trackers } from '../../server/trackers/reading.ts'
import { fixtureTracker } from '../../test/trackerFixture.ts'
import { graphqlCost } from './githubCost.ts'

/**
 * The GraphQL points an hour costs the person with `PROJECTS` projects open and nobody working: the host's own reader,
 * watches and worktree check, run against the fixture tracker on a clock of its own (`githubPointsPerHour`, `static.ts`).
 *
 * The hour is the shape of the one that used the whole share in eighteen minutes (2026-12-17): a person's page open on
 * every project, so each is peeked at once a minute; two projects reading one repository; one push an hour, which reads
 * four times (`nudge.ts`); an item updated every ten minutes; refs agents named that the repository does not have; two
 * watches for CI on changes that have none; and worktrees left behind by merged pull requests. The day's whole listing
 * is left out: it is once a day, not an hour's. Every query is priced by its own text (`githubCost.ts`).
 */
export const PROJECTS = 3
const MIN = 60_000
const GONE = 79
const START = Date.parse('2026-12-17T10:00:00.000Z')

export interface Spent {
  points: number
  /** REST requests that were not answered 304: the other limit, for the record. */
  rest: number
  byWhat: Record<string, number>
}

const whatOf = (argv: readonly string[]): string => {
  if (argv[1] === 'pr') return 'merged worktrees'
  const query = argv.find((one) => one.startsWith('query=')) ?? ''
  return /n\d+: /.test(query) ? 'named items' : 'listings'
}

type Run = (argv: string[], options?: { cwd?: string }) => Promise<Ran>

/** The host's own requests, answered by the fixture as `gh api -i` is. */
const peeksOver = (run: Run, now: () => number): Peeks =>
  new Peeks({
    token: async () => 'token',
    now,
    fetch: async (url, init) => {
      const etag = new Headers(init?.headers).get('if-none-match')
      const ran = await run(['gh', 'api', '-i', String(url).replace('https://api.github.com/', ''), ...(etag ? ['-H', `If-None-Match: ${etag}`] : [])])
      const [head = '', body = ''] = ran.out.split('\r\n\r\n')
      const status = Number(/^HTTP\/\S+ (\d+)/.exec(head)?.[1] ?? 500)
      return new Response(status === 304 ? null : body, { status, headers: { etag: /^etag: (.+)$/im.exec(head)?.[1]?.trim() ?? '' } })
    },
  })

/** As it is when the hour starts: each project read once, so what is held is held, and two watches open. */
async function before(trackers: Trackers, projects: readonly { root: string }[], db: Database): Promise<void> {
  for (const { root } of projects) {
    const gone = Array.from({ length: GONE }, (_, at) => `gh#${9000 + at}`)
    trackers.get(root, { refs: gone }, 'summary', { by: 'agent', own: await trackers.own(root) })
    await trackers.refresh(root, { space: [] }, 'schedule')
  }
  for (const ref of ['gh#595', 'gh#590']) {
    db.query('insert into ref_watches (id, project, module, session, ref, at, until) values (?, 1, ?, ?, ?, ?, ?)').run(ref, 'm', 's', ref, START, START + 3 * 60 * MIN)
  }
}

export async function githubHour(): Promise<Spent> {
  let clock = START
  const spent: Spent = { points: 0, rest: 0, byWhat: {} }
  let counting = false
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-github-hour-')))
  try {
    const repos = ['acme/widgets', 'acme/gadgets'].map((repo) => fixtureTracker({ tracker: 'github', host: 'github.com', repo, size: 600, now: START }))
    const projects = Array.from({ length: PROJECTS }, (_, at) => {
      const root = join(folder, `p${at}`)
      mkdirSync(join(root, '.git'), { recursive: true })
      writeFileSync(join(root, '.git', 'config'), '[remote "origin"]\n')
      return { id: at + 1, root, repo: repos[at === 0 ? 0 : at % 2]!, peeked: '' }
    })
    const byRepo = (argv: readonly string[]) => repos.find((one, at) => argv.some((word) => word.includes(at ? 'gadgets' : 'widgets') && one)) ?? repos[0]!
    const run = async (argv: string[], options?: { cwd?: string }): Promise<Ran> => {
      const at = argv[0] === 'git' ? projects.find((one) => argv.includes(one.root) || options?.cwd === one.root)?.repo ?? repos[0]! : byRepo(argv)
      const ran = await at.run(argv, {})
      if (!counting || argv[0] !== 'gh') return ran
      const query = argv.find((one) => one.startsWith('query='))
      if (query || argv[1] === 'pr') {
        const cost = query ? graphqlCost(query.slice('query='.length)) : 1
        spent.points += cost
        spent.byWhat[whatOf(argv)] = (spent.byWhat[whatOf(argv)] ?? 0) + cost
      } else if (!/^HTTP\/\S+ 304/.test(ran.out)) spent.rest += 1
      return ran
    }
    const landings: Promise<unknown>[] = []
    const leftBehind = ['feat/one', 'feat/two', 'feat/three']
    const peeks = peeksOver(run, () => clock)
    const trackers: Trackers = new Trackers({
      run,
      peeks,
      inProcess: true,
      now: () => new Date(clock),
      log: () => {},
      landed: (root) => {
        const { pull } = clearing.onRead(root)
        landings.push(...leftBehind.map((branch) => pull(root, branch).catch(() => null)))
      },
    })
    const clearing = clearingWith(run, (root) => trackers.rowsHeld(root), () => clock)
    const db = new Database(':memory:')
    db.exec('create table projects (id integer primary key)')
    for (const one of projects) db.query('insert into projects (id) values (?)').run(one.id)
    const watches = new RefWatches({
      db,
      trackers: () => trackers as never,
      projectById: (id) => ({ ...projects.find((one) => one.id === id)!, path: projects.find((one) => one.id === id)!.root }) as never,
      say: () => {},
      now: () => clock,
    })
    await before(trackers, projects, db)
    counting = true
    for (let minute = 1; minute <= 60; minute += 1) {
      clock = START + minute * MIN
      for (const [at, repo] of repos.entries()) if (minute % 10 === at * 5) repo.touch(580 + (minute % 7), new Date(clock - 5_000).toISOString(), { comments: minute })
      for (const one of projects) {
        const newest = [...one.repo.items.values()].reduce((most, it) => (it.updatedAt > most ? it.updatedAt : most), '')
        const moved = one.peeked !== '' && one.peeked !== newest
        one.peeked = newest
        const pushed = minute === 30 || minute === 31 || minute === 33
        if (moved || pushed) await trackers.refresh(one.root, { space: [] }, 'news')
      }
      await watches.tick()
      await Promise.all(landings.splice(0))
    }
    for (const one of projects) trackers.forget(one.root)
    db.close()
    return spent
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

if (import.meta.main) console.log(JSON.stringify(await githubHour(), null, 2))
