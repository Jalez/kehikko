import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Openness } from '../server/page/open.ts'
import { etags } from '../server/trackers/common.ts'
import type { Ran } from '../server/git/feedback.ts'
import { Peeks, TOKEN_AGAIN_MS, peekAddresses, type Fetch } from '../server/trackers/peek.ts'
import { Trackers } from '../server/trackers/reading.ts'
import type { Source } from '../server/trackers/sources.ts'
import { fixtureTracker } from './trackerFixture.ts'

/**
 * While somebody looks, a tracker is asked once a minute whether anything moved, in this process, conditionally
 * (`server/trackers/peek.ts`): a 304 is no news and starts nothing; something new starts the read the schedule would.
 */

const GH: Source = { tracker: 'github', host: 'github.com', repo: 'acme/widgets', default: true, listed: true }
const GL: Source = { tracker: 'gitlab', host: 'gitlab.example.org', repo: 'team/app', default: true, listed: true }

/** A tracker that answers by ETag: `etag` is what it holds now; a request with that ETag gets a 304. */
function fakeTracker() {
  const state = { etag: '"v1"', status: 0, poll: null as string | null, asked: [] as Array<{ url: string; headers: Record<string, string> }> }
  const fetch: Fetch = async (url, init) => {
    state.asked.push({ url, headers: init.headers })
    const status = state.status || (init.headers['If-None-Match'] === state.etag ? 304 : 200)
    const headers = new Map<string, string>([['etag', state.etag]])
    if (state.poll) headers.set('x-poll-interval', state.poll)
    return { status, headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null }, text: async () => (status === 200 ? '[]' : '') }
  }
  return { state, fetch }
}

describe('Peeks', () => {
  function setUp() {
    let clock = 1_000_000
    const t = fakeTracker()
    const tokens: string[] = []
    const peeks = new Peeks({
      token: async (tracker, host) => {
        tokens.push(`${tracker}|${host}`)
        return 'secret-token'
      },
      fetch: t.fetch,
      now: () => clock,
    })
    return { t, tokens, peeks, later: (ms: number) => (clock += ms) }
  }

  test('the first answer is a baseline, then 304 is no news and a new ETag is news', async () => {
    const { t, peeks } = setUp()
    expect(await peeks.changed(GH)).toBeNull()
    expect(await peeks.changed(GH)).toBe(false)
    expect(t.state.asked[1]!.headers['If-None-Match']).toBe('"v1"')
    t.state.etag = '"v2"'
    expect(await peeks.changed(GH)).toBe(true)
    expect(await peeks.changed(GH)).toBe(false)
  })

  test('the token is asked of the CLI once per host and goes only in the Authorization header', async () => {
    const { t, tokens, peeks } = setUp()
    for (let i = 0; i < 5; i++) await peeks.changed(GH)
    expect(tokens).toEqual(['github|github.com'])
    expect(t.state.asked.every((one) => one.headers.Authorization === 'Bearer secret-token')).toBe(true)
    expect(t.state.asked.every((one) => !one.url.includes('secret-token'))).toBe(true)
  })

  test('a refused token is let go and asked again only after a while', async () => {
    const { t, tokens, peeks, later } = setUp()
    t.state.status = 401
    expect(await peeks.changed(GH)).toBeNull()
    t.state.status = 0
    expect(await peeks.changed(GH)).toBeNull()
    expect(tokens).toHaveLength(1)
    later(TOKEN_AGAIN_MS + 1)
    await peeks.changed(GH)
    expect(tokens).toHaveLength(2)
  })

  test("the tracker's X-Poll-Interval is the least time between peeks of that host", async () => {
    const { t, peeks, later } = setUp()
    t.state.poll = '60'
    await peeks.changed(GH)
    const asked = t.state.asked.length
    later(30_000)
    expect(await peeks.changed(GH)).toBeNull()
    expect(t.state.asked).toHaveLength(asked)
    later(31_000)
    expect(await peeks.changed(GH)).toBe(false)
  })

  test('offline, a timeout or a server error is no news, never a read', async () => {
    const { peeks } = setUp()
    const down = new Peeks({ token: async () => 't', fetch: async () => { throw new Error('offline') } })
    expect(await down.changed(GH)).toBeNull()
    const t = fakeTracker()
    const broken = new Peeks({ token: async () => 't', fetch: t.fetch })
    await broken.changed(GH)
    t.state.status = 502
    expect(await broken.changed(GH)).toBeNull()
    expect(peeks.asked).toBe(0)
  })

  test('GitLab: issues and merge requests, with its own token header', async () => {
    const { t, peeks } = setUp()
    await peeks.changed(GL)
    expect(t.state.asked.map((one) => one.url)).toEqual(peekAddresses(GL))
    expect(t.state.asked[0]!.headers['PRIVATE-TOKEN']).toBe('secret-token')
    expect(await peeks.changed(GL)).toBe(false)
  })

  test('what cannot be peeked is not asked: an owner-wide source, no token', async () => {
    expect(peekAddresses({ ...GH, repo: 'acme/*' })).toEqual([])
    const t = fakeTracker()
    const none = new Peeks({ token: async () => null, fetch: t.fetch })
    expect(await none.changed(GH)).toBeNull()
    expect(t.state.asked).toHaveLength(0)
  })
})

describe('Trackers.peek', () => {
  let folder: string
  beforeEach(() => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-tracker-peek-')))
    mkdirSync(join(folder, '.git'))
    writeFileSync(join(folder, '.git', 'config'), '[remote "origin"]\n')
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  function setUp() {
    const START = Date.parse('2026-10-05T12:00:00.000Z')
    const f = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 20, now: START })
    const t = fakeTracker()
    const peeks = new Peeks({ token: async () => 'tok', fetch: t.fetch })
    const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(START), peeks })
    return { f, t, trackers }
  }

  test('nothing moved: one request, no process, no read', async () => {
    const { f, t, trackers } = setUp()
    await trackers.refresh(folder, { space: [] }, 'press')
    await trackers.peek(folder)
    f.reset()
    expect(await trackers.peek(folder)).toBe(false)
    expect(f.asked).toHaveLength(0)
    expect(t.state.asked.at(-1)!.headers['If-None-Match']).toBe('"v1"')
  })

  test('something moved: the read the schedule would make starts at once', async () => {
    const { f, t, trackers } = setUp()
    await trackers.refresh(folder, { space: [] }, 'press')
    await trackers.peek(folder)
    t.state.etag = '"v2"'
    f.reset()
    expect(await trackers.peek(folder)).toBe(true)
    await trackers.refresh(folder, { space: [] }, 'news')
    expect(f.asked.length).toBeGreaterThan(0)
  })

  test('a project never read, in manual or off, or not held is not peeked', async () => {
    const { t, trackers } = setUp()
    expect(await trackers.peek('/not/held')).toBe(false)
    trackers.signal(folder)
    await trackers.refresh(folder, { space: [] }, 'press')
    await trackers.edit(folder, { kind: 'mode', mode: 'manual' })
    const asked = t.state.asked.length
    expect(await trackers.peek(folder)).toBe(false)
    expect(t.state.asked).toHaveLength(asked)
  })
})

describe('Openness.streaming: somebody actually looking', () => {
  test('a page with its stream open is looking; its word alone, or a closed stream, is not', () => {
    const openness = new Openness()
    openness.reported('page-a', 7)
    expect(openness.streaming()).toEqual([])
    openness.streamed('conn-1', 'page-a', 7)
    expect(openness.streaming()).toEqual([7])
    openness.closed('conn-1')
    expect(openness.streaming()).toEqual([])
    expect(openness.every()).toEqual([7])
  })
})

describe("the schedule's probe, in this process", () => {
  const spawned = (into: string[][]) => async (argv: string[]): Promise<Ran> => {
    into.push(argv)
    return { code: 0, out: 'HTTP/2.0 200 OK\r\nEtag: "cli"\r\n\r\n[]', err: '' }
  }

  test('asked over HTTP with the ETag kept: 304 is the same, no process', async () => {
    const t = fakeTracker()
    const peeks = new Peeks({ token: async () => 'tok', fetch: t.fetch })
    const store = etags(peeks.get)
    const argv: string[][] = []
    const at = { tool: 'gh' as const, host: 'github.com', path: 'repos/acme/widgets/issues?per_page=1' }
    const first = await store.ask(spawned(argv), ['gh', 'api', at.path], 'k', at)
    expect(first.changed).toBe(true)
    first.keep()
    expect((await store.ask(spawned(argv), ['gh', 'api', at.path], 'k', at)).changed).toBe(false)
    expect(argv).toHaveLength(0)
    expect(t.state.asked.map((one) => one.url)).toEqual([
      'https://api.github.com/repos/acme/widgets/issues?per_page=1',
      'https://api.github.com/repos/acme/widgets/issues?per_page=1',
    ])
    expect(t.state.asked[1]!.headers['If-None-Match']).toBe('"v1"')
  })

  test('no token, or no network: the CLI asks, as before', async () => {
    const argv: string[][] = []
    const at = { tool: 'glab' as const, host: 'gitlab.example.org', path: 'projects/a%2Fb/issues' }
    const noToken = etags(new Peeks({ token: async () => null, fetch: fakeTracker().fetch }).get)
    expect((await noToken.ask(spawned(argv), ['glab', 'api', '--hostname', at.host, at.path], 'k', at)).changed).toBe(true)
    const offline = etags(new Peeks({ token: async () => 'tok', fetch: async () => { throw new Error('offline') } }).get)
    expect((await offline.ask(spawned(argv), ['glab', 'api', '--hostname', at.host, at.path], 'k', at)).changed).toBe(true)
    expect(argv).toHaveLength(2)
    expect(argv[0]!.slice(0, 3)).toEqual(['glab', 'api', '-i'])
  })

  test('GitLab: its API, its token header, and the body for a probe that is also the first page', async () => {
    const t = fakeTracker()
    const store = etags(new Peeks({ token: async () => 'tok', fetch: t.fetch }).get)
    const at = { tool: 'glab' as const, host: 'gitlab.example.org', path: 'projects/a%2Fb/repository/branches?per_page=100&page=1' }
    const got = await store.ask(async () => { throw new Error('no process') }, ['glab', 'api', at.path], 'k', at)
    expect(got.body).toBe('[]')
    expect(t.state.asked[0]!.url).toBe(`https://gitlab.example.org/api/v4/${at.path}`)
    expect(t.state.asked[0]!.headers['PRIVATE-TOKEN']).toBe('tok')
  })

  test('a scheduled read with nothing new spawns nothing at all', async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-tracker-probe-')))
    try {
      mkdirSync(join(folder, '.git'))
      writeFileSync(join(folder, '.git', 'config'), '[remote "origin"]\n')
      const START = Date.parse('2026-10-05T12:00:00.000Z')
      let clock = START
      const f = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 20, now: START })
      const t = fakeTracker()
      const peeks = new Peeks({ token: async () => 'tok', fetch: t.fetch })
      const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(clock), peeks, inProcess: true })
      await trackers.refresh(folder, { space: [] }, 'schedule')
      clock += 15 * 60_000
      f.reset()
      expect((await trackers.refresh(folder, { space: [] }, 'schedule')).outcome).toBe('read')
      const ghRuns = f.asked.filter((argv) => argv[0] === 'gh' || argv[0] === 'glab')
      expect(ghRuns).toEqual([])
      expect(t.state.asked.at(-1)!.headers['If-None-Match']).toBe('"v1"')
      trackers.forget(folder)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
