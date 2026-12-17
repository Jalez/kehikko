import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { graphqlCost } from '../dev/scoreboard/githubCost.ts'
import { judgeChecks, REF_WATCH } from '../server/answers/refWatches.ts'
import type { Ran } from '../server/git/feedback.ts'
import { allowedBy, BURST, freeAgainAt, leastLeft } from '../server/git/githubPace.ts'
import { roomOf, type Room } from '../server/git/githubRoom.ts'
import { pullOnce } from '../server/projects/pullOnce.ts'
import { ANYWAY_MS, CiMoved } from '../server/trackers/ciMoved.ts'
import type { HttpGet } from '../server/trackers/common.ts'
import { listQuery, refsQuery } from '../server/trackers/github.ts'
import { probeStore } from '../server/trackers/keptProbes.ts'
import { loadReading, Trackers } from '../server/trackers/reading.ts'
import type { Source } from '../server/trackers/sources.ts'
import { fixtureTracker, type Fixture } from './trackerFixture.ts'

/**
 * The person's GitHub GraphQL limit is spent on what changed and nothing else, over the whole hour, and running out of
 * Kehikot's share of it is no error. Against the fixture tracker: nothing here reaches GitHub.
 */

const START = Date.parse('2026-12-17T10:00:00.000Z')
const MIN = 60_000
const HOUR = 60 * MIN

let base: string
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-github-budget-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

function project(name: string): string {
  const root = join(base, name)
  mkdirSync(join(root, '.git'), { recursive: true })
  writeFileSync(join(root, '.git', 'config'), '[remote "origin"]\n')
  return root
}

const world = () => {
  const f = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 600, now: START })
  const at = { clock: START }
  const trackers = (more: Partial<ConstructorParameters<typeof Trackers>[0]> = {}) => new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(at.clock), log: () => {}, ...more })
  return { f, at, trackers }
}
const queries = (f: Fixture) => f.asked.filter((argv) => argv.includes('graphql')).map((argv) => argv.find((one) => one.startsWith('query='))!)
const whole = { space: [] as string[] }

describe('what a query costs', () => {
  const source = { tracker: 'github', host: 'github.com', repo: 'a/b' } as Source
  const refs = (n: number) => graphqlCost(refsQuery(source, Array.from({ length: n }, (_, at) => at + 1)))

  test('is what GitHub said of the host’s own queries on 2026-12-17, never under it and at most an eighth over', () => {
    const since = graphqlCost(listQuery(source, { issues: null, pulls: null }, true, 10, true, { updatedFrom: '2026-12-17T10:00:00Z' }))
    for (const [ours, theirs] of [[since, 15], [refs(1), 1], [refs(6), 8], [refs(33), 43], [refs(50), 65]] as const) {
      expect(ours).toBeGreaterThanOrEqual(theirs)
      expect(ours).toBeLessThanOrEqual(Math.ceil(theirs * 1.125))
    }
  })
})

describe('a read asks only what changed', () => {
  test('a ref GitHub said does not exist is not asked again on the schedule; Refresh all and naming it alone ask', async () => {
    const { f, at, trackers } = world()
    const root = project('one')
    const reader = trackers()
    reader.get(root, { refs: ['gh#9001'] }, 'summary', { by: 'agent', own: await reader.own(root) })
    await reader.refresh(root, whole, 'schedule')
    expect(queries(f).some((one) => one.includes('number: 9001'))).toBe(true)
    f.reset()
    at.clock += 15 * MIN
    f.touch(595, new Date(at.clock - MIN).toISOString())
    await reader.refresh(root, whole, 'schedule')
    expect(queries(f).length).toBeGreaterThan(0)
    expect(queries(f).some((one) => one.includes('9001'))).toBe(false)
    f.reset()
    await reader.refresh(root, whole, 'press')
    expect(queries(f).some((one) => one.includes('number: 9001'))).toBe(true)
  })

  test('two changed: REST names them and one query reads those two, each as its own kind', async () => {
    const { f, at, trackers } = world()
    const root = project('one')
    const reader = trackers()
    await reader.refresh(root, whole, 'schedule')
    at.clock += 15 * MIN
    const moved = new Date(at.clock - MIN).toISOString()
    f.touch(595, moved, { comments: 99 })
    f.touch(594, moved, { state: 'closed', closedAt: moved })
    f.reset()
    expect((await reader.refresh(root, whole, 'schedule')).outcome).toBe('read')
    expect(queries(f)).toHaveLength(1)
    expect(queries(f)[0]).toContain('n595: pullRequest(number: 595)')
    expect(queries(f)[0]).toContain('n594: issue(number: 594)')
    expect(graphqlCost(queries(f)[0]!)).toBeLessThanOrEqual(3)
    expect(reader.rowsHeld(root).find((row) => row.number === 594)?.state).toBe('closed')
  })

  test('a second project on the same repository is told from the first one’s read', async () => {
    const { f, at, trackers } = world()
    const [one, two] = [project('one'), project('two')]
    const reader = trackers()
    for (const root of [one, two]) await reader.refresh(root, whole, 'schedule')
    at.clock += 15 * MIN
    const moved = new Date(at.clock - MIN).toISOString()
    f.touch(594, moved, { state: 'closed', closedAt: moved })
    await reader.refresh(one, whole, 'schedule')
    f.reset()
    await reader.refresh(two, whole, 'schedule')
    expect(queries(f)).toEqual([])
    expect(reader.rowsHeld(two).find((row) => row.number === 594)?.state).toBe('closed')
  })
})

describe('a restart', () => {
  test('is not a reason to read again: the ETag is in frame.sqlite', async () => {
    const { f, at, trackers } = world()
    const root = project('one')
    const db = new Database(':memory:')
    const before = trackers({ probes: probeStore(db) })
    await before.refresh(root, whole, 'schedule')
    before.flush()
    const stored = (await loadReading(root, () => {})).stored
    expect(stored.at).not.toBeNull()
    at.clock += 15 * MIN
    f.reset()
    const after = trackers({ probes: probeStore(db) })
    await after.ready(root)
    expect((await after.refresh(root, whole, 'schedule')).outcome).toBe('read')
    expect(queries(f)).toEqual([])
  })

  test('an ETag of a read the file on disk does not have (a crash) is not believed', () => {
    const db = new Database(':memory:')
    probeStore(db).set('/p|github.com|x', 'W/"new"', '2026-12-17T10:30:00.000Z')
    const asked = (at: string | null) => {
      const store = probeStore(db)
      store.loaded('/p', at)
      return store.get('/p|github.com|x')
    }
    expect(asked('2026-12-17T10:00:00.000Z')).toBeUndefined()
    expect(asked(null)).toBeUndefined()
    expect(probeStore(db).get('/p|github.com|x')).toBeUndefined()
    expect(asked('2026-12-17T10:30:00.000Z')).toBe('W/"new"')
  })
})

describe('the share lasts the hour', () => {
  const window = { reset: START + HOUR, started: START }

  test('a quarter at once, the rest evenly until the reset', () => {
    expect(allowedBy(2000, window, START)).toBe(2000 * BURST)
    expect(allowedBy(2000, window, START + 30 * MIN)).toBe(1250)
    expect(allowedBy(2000, window, START + 2 * HOUR)).toBe(2000)
    const again = freeAgainAt(1250, 2000, window)
    expect(again).toBeGreaterThan(START + 30 * MIN)
    expect(allowedBy(2000, window, again)).toBeGreaterThan(1250)
    expect(freeAgainAt(5000, 2000, window)).toBe(START + HOUR)
  })

  test('a background read keeps to the pace and off the floor; the item somebody has open goes until the share is used', () => {
    const at = (used: number, remaining: number) => roomOf({ graphql: () => ({ signedIn: true, limit: { limit: 5000, used: 5000 - remaining, remaining, reset: START + HOUR }, spend: { used, ...window }, backoff: null, share: 0.4, now: START }) })
    expect([at(100, 4000)('background').ok, at(600, 4000)('background').ok, at(600, 4000)('looking').ok]).toEqual([true, false, true])
    expect([at(100, 900)('background').ok, at(100, 900)('looking').ok]).toEqual([false, true])
    expect([at(2000, 3000)('background').ok, at(2000, 3000)('looking').ok]).toEqual([false, false])
  })

  test('of GitHub’s two counters for one login the one with the least left counts, until its window ends', () => {
    const limit = (remaining: number, reset: number) => ({ limit: 5000, used: 5000 - remaining, remaining, reset })
    const low = limit(400, START + 10 * MIN)
    const high = limit(4300, START + 40 * MIN)
    expect(leastLeft(low, high, START)).toBe(low)
    expect(leastLeft(high, low, START)).toBe(low)
    expect(leastLeft(low, high, START + 11 * MIN)).toBe(high)
    expect(leastLeft(low, limit(390, START + 10 * MIN), START)).toEqual(limit(390, START + 10 * MIN))
  })

  test('with no room a background read waits: no error, one line in the log, read when there is room; a press goes', async () => {
    const { f, at, trackers } = world()
    const root = project('one')
    const log: string[] = []
    let room: Room = { ok: true }
    const reader = trackers({ room: () => room, log: (line) => log.push(line) })
    await reader.refresh(root, whole, 'schedule')
    room = { ok: false, until: START + HOUR, why: 'Kehikot’s share is used' }
    at.clock += 5 * MIN
    const moved = new Date(at.clock - MIN).toISOString()
    f.touch(594, moved, { state: 'closed', closedAt: moved })
    f.reset()
    expect((await reader.refresh(root, whole, 'news')).outcome).toBe('declined')
    expect((await reader.refresh(root, whole, 'news')).outcome).toBe('declined')
    expect(f.asked.filter((argv) => argv[0] === 'gh')).toEqual([])
    expect(log.filter((line) => line.includes('wait'))).toHaveLength(1)
    const listing = await reader.describe(root)
    expect(listing.sources.map((one) => one.error)).toEqual([null])
    expect(listing.paused).toBe('Kehikot’s share is used.')
    expect((await reader.refresh(root, whole, 'press')).outcome).toBe('read')
    f.touch(593, new Date(at.clock).toISOString())
    room = { ok: true }
    expect((await reader.describe(root)).paused).toBeNull()
  })

  test('a call held back part way leaves the source as it was', async () => {
    const { f, at, trackers } = world()
    const root = project('one')
    let held = false
    const why = 'Kehikot’s share of your GitHub GraphQL limit is used until 01:24 PM'
    const reader = trackers({ run: async (argv, o): Promise<Ran> => (held && argv.includes('graphql') ? { code: null, out: '', err: why, held: true } : f.run(argv, o)) })
    await reader.refresh(root, whole, 'schedule')
    const rows = reader.rowsHeld(root).length
    at.clock += 15 * MIN
    f.touch(594, new Date(at.clock - MIN).toISOString())
    held = true
    expect((await reader.refresh(root, whole, 'schedule')).outcome).toBe('declined')
    expect((await reader.describe(root)).sources[0]!.error).toBeNull()
    expect(reader.rowsHeld(root)).toHaveLength(rows)
    held = false
    f.reset()
    await reader.refresh(root, whole, 'schedule')
    expect(queries(f)[0]).toContain('n594')
  })
})

describe('waiting for CI', () => {
  const own = [{ tracker: 'github', host: 'github.com', repo: 'acme/widgets', listed: true, default: true }] as unknown as Source[]

  test('is free while nothing moved: read first, then after news, a minute after that, and every 20 minutes', async () => {
    let checks = 'queued'
    let clock = START
    const asked: string[] = []
    const get: HttpGet = async (_tool, _host, path, etag) => {
      asked.push(path)
      const body = path.includes('/pulls/') ? JSON.stringify({ head: { sha: 'a'.repeat(40) } }) : checks
      return etag === body ? { status: 304, etag, body: '' } : { status: 200, etag: body, body }
    }
    const ci = new CiMoved(get, () => clock)
    const tick = async (read = true) => {
      clock += MIN
      const news = await ci.of(own, ['gh#5'])
      if (read) news.landed()
      return news.refs.length
    }
    expect([await tick(), await tick(), await tick()]).toEqual([1, 0, 0])
    checks = 'done'
    /* A read that did not land is asked for again. */
    expect([await tick(false), await tick(), await tick(), await tick()]).toEqual([1, 1, 1, 0])
    clock += ANYWAY_MS
    expect(await tick()).toBe(1)
    expect(asked.every((path) => path.startsWith('repos/acme/widgets/'))).toBe(true)
  })

  test('with no way to ask, or no answer, the ref is read as before', async () => {
    expect((await new CiMoved(undefined, () => START).of(own, ['gh#5'])).refs).toEqual(['gh#5'])
    const silent = new CiMoved(async () => null, () => START)
    for (let n = 0; n < 3; n += 1) {
      const news = await silent.of(own, ['gh#5'])
      news.landed()
      expect(news.refs).toEqual(['gh#5'])
    }
  })

  test('a change that has shown no CI for half an hour ends its watch, but only on a reading that could ask', () => {
    const watch = { id: 'w', ref: 'gh#5', at: START, until: START + REF_WATCH.LASTS_MS, saw: false, last: null }
    const row = { kind: 'change', state: 'open', ref: 'gh#5', title: 'T', pipeline: null } as never
    const late = START + REF_WATCH.NO_CI_MS
    expect(judgeChecks(watch, row, late - 1)).toMatchObject({ wait: true })
    expect(judgeChecks(watch, row, late, false)).toMatchObject({ wait: true })
    expect(judgeChecks({ ...watch, saw: true }, row, late)).toMatchObject({ wait: true })
    expect(judgeChecks(watch, row, late)).toMatchObject({ fire: expect.stringContaining('has shown no CI in 30 minutes') })
  })
})

test('a merged branch’s pull request is asked once per version of it, not per reading', async () => {
  let asked = 0
  let row = { kind: 'change', state: 'merged', ref: 'gh#5', number: 5, headBranch: 'feat/x', updatedAt: '1' }
  let head: string | null = null
  const pull = pullOnce(async () => ((asked += 1), { state: 'merged' as const, head, base: 'main' }), () => [row] as never, new Map())
  await pull('/w', 'feat/x')
  await pull('/w', 'feat/x')
  /* No commit in the answer: it was not GitHub's, and is asked again. */
  expect(asked).toBe(2)
  head = 'a'.repeat(40)
  for (let n = 0; n < 5; n += 1) await pull('/w', 'feat/x')
  expect(asked).toBe(3)
  row = { ...row, updatedAt: '2' }
  await pull('/w', 'feat/x')
  expect(asked).toBe(4)
})
