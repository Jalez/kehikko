import { afterEach, describe, expect, test } from 'bun:test'

import { followNews, type NewsFollower } from 'kehikot-module-protocol/serve'

import { NewsLedger } from '../server/page/newsLedger.ts'
import { newsDesk } from '../server/page/newsRoute.ts'
import { Wakes, type News } from '../server/page/wake.ts'
import { heardWake } from '../src/host/canvasesClient.ts'
import { noticesReader } from '../src/host/noticesRead.ts'
import { followParents } from '../src/host/parentsFollow.ts'
import { forgetTopics, onTopicMoved, onTopicsReopened, topicRevision, topicsReopened } from '../src/host/topicsNews.ts'

/**
 * Protocol 2.179.0: one change feed, by topic. The host's revision table (`NewsLedger` in `Wakes`), its feed for a
 * module's server (`/host/news`, followed with the protocol's `followNews`), `topics` on the page's `/host/watch` news,
 * and the page's readers that read again only when their own topic moved. Every drop here is mid-change, and the change
 * lands: through the replay, a full read on a new boot, or the safety net.
 */

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(what: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await wait(10)
  }
}

describe('the revision table', () => {
  test('a tracker read that changed nothing moves no news (changedAt, protocol 2.185.0); a real change does', () => {
    const wakes = new Wakes(new NewsLedger('boot1'))
    const heard: News[] = []
    wakes.listen((news) => void heard.push(news))
    wakes.trackerChanged(3, { at: '2026-12-16T03:00:00Z', refreshing: false, changedAt: '2026-12-16T03:00:00Z' })
    wakes.trackerChanged(3, { at: '2026-12-16T03:01:00Z', refreshing: true, changedAt: '2026-12-16T03:00:00Z' })
    wakes.trackerChanged(3, { at: '2026-12-16T03:01:00Z', refreshing: false, changedAt: '2026-12-16T03:00:00Z' })
    wakes.trackerChanged(3, { at: '2026-12-16T03:02:00Z', refreshing: false, changedAt: '2026-12-16T03:02:00Z' })
    const topics = heard.map((news) => (news as { topics?: Record<string, string> }).topics ?? null)
    expect(topics).toEqual([{ tracker: 'boot1.1' }, null, null, { tracker: 'boot1.2' }])
    /* The page still hears every read, with changedAt, for the bar's "read X ago". */
    expect(heard.map((news) => (news as { changedAt?: string }).changedAt)).toEqual(['2026-12-16T03:00:00Z', '2026-12-16T03:00:00Z', '2026-12-16T03:00:00Z', '2026-12-16T03:02:00Z'])
  })

  test('every *Changed moves its topic, and the page news carries the revision', () => {
    const wakes = new Wakes(new NewsLedger('boot1'))
    const heard: News[] = []
    wakes.listen((news) => void heard.push(news))
    wakes.inboxChanged(3, 7)
    wakes.noticesChanged(3)
    wakes.messagesChanged(3)
    wakes.mapChanged(3)
    wakes.epicsChanged(3)
    wakes.registryChanged()
    wakes.projectsChanged()
    wakes.readsChanged(3, 'parents')
    wakes.trackerChanged(3, { at: null, refreshing: true })
    wakes.trackerChanged(3, { at: '2026-12-14T10:00:00Z', refreshing: false })
    const topics = heard.map((news) => (news as { topics?: Record<string, string> }).topics ?? null)
    expect(topics).toEqual([
      { inbox: 'boot1.1' },
      { notices: 'boot1.1' },
      { messages: 'boot1.1' },
      { spaces: 'boot1.1' },
      { host: 'boot1.1' },
      { registry: 'boot1.1' },
      { projects: 'boot1.1' },
      { orchestration: 'boot1.1' },
      null,
      { tracker: 'boot1.1' },
    ])
    expect(wakes.news.revision(3, 'inbox')).toBe('boot1.1')
    expect(wakes.news.revision(9, 'inbox')).toBe('boot1.0')
    /* A topic of the host's is the same in every project. */
    expect(wakes.news.revision(9, 'registry')).toBe('boot1.1')
  })

  test('content moves only the sources that are newer, each as its own topic', () => {
    const wakes = new Wakes(new NewsLedger('b'))
    const heard: News[] = []
    wakes.listen((news) => void heard.push(news))
    wakes.contentChanged(1, [{ source: 'steps', epic: 'a', at: '2026-12-14T10:00:00.000Z' }])
    wakes.contentChanged(1, [
      { source: 'steps', epic: 'a', at: '2026-12-14T10:00:00.000Z' },
      { source: 'kehikot.notes', epic: null, at: '2026-12-14T10:00:01.000Z' },
    ])
    wakes.contentChanged(1, [{ source: 'steps', epic: 'a', at: '2026-12-14T10:00:00.000Z' }])
    expect(heard.map((news) => (news as { topics?: unknown }).topics ?? null)).toEqual([{ steps: 'b.1' }, { 'kehikot.notes': 'b.1' }, null])
  })
})

describe('the page reads a topic again only when it moved', () => {
  afterEach(() => forgetTopics())

  test('topics on /host/watch news are kept per project, and only a move is told', () => {
    const told: (number | null)[] = []
    const off = onTopicMoved('notices', (project) => void told.push(project))
    heardWake({ notices: 4, topics: { notices: 'b.1' } }, {} as never)
    heardWake({ notices: 4, topics: { notices: 'b.1' } }, {} as never)
    heardWake({ inbox: 4, rev: 2, topics: { inbox: 'b.3' } }, { inboxed: () => {} } as never)
    off()
    expect(told).toEqual([4])
    expect(topicRevision(4, 'notices')).toBe('b.1')
    expect(topicRevision(5, 'notices')).toBeNull()
  })

  test('the notice board is read once per move of its topic, again after a reopened stream, and past the safety net', async () => {
    let reads = 0
    let now = 0
    const read = noticesReader(async () => ++reads, () => now)
    await read(1)
    await read(1)
    await read(1)
    expect(reads).toBe(1)
    /* An Inbox revision moves nothing here. */
    heardWake({ inbox: 1, rev: 9, topics: { inbox: 'b.9' } }, { inboxed: () => {} } as never)
    await read(1)
    expect(reads).toBe(1)
    heardWake({ notices: 1, topics: { notices: 'b.1' } }, {} as never)
    await read(1)
    expect(reads).toBe(2)
    /* The stream dropped mid-change: what moved meanwhile was told to nobody, so it is read again. */
    topicsReopened()
    await read(1)
    expect(reads).toBe(3)
    /* Push is never the only way: an answer older than the safety net is read again. */
    now += 3 * 60_000
    await read(1)
    expect(reads).toBe(4)
  })
})

describe('the parent spaces on the page follow their news, and a dropped stream loses nothing', () => {
  afterEach(() => forgetTopics())

  /** The page's stream, as the parents hear it: `reads: parents` news while it is up, nothing while it is down. */
  function pageStream() {
    const hearers = new Set<(project: number) => void>()
    let up = true
    return {
      heard: (then: (project: number) => void) => {
        hearers.add(then)
        return () => void hearers.delete(then)
      },
      tell: (project: number) => {
        if (up) for (const hear of [...hearers]) hear(project)
      },
      drop: () => void (up = false),
      /* What canvasesClient does when its stream opens again. */
      reopen: () => {
        up = true
        topicsReopened()
      },
    }
  }

  function follow(stream: ReturnType<typeof pageStream>) {
    let parents = 'first'
    const loads: string[] = []
    const seen: string[] = []
    let tick: (() => void) | null = null
    let visible = true
    const stop = followParents(
      1,
      async () => {
        loads.push(parents)
        return parents
      },
      (view) => void seen.push(view),
      {
        heard: stream.heard,
        reopened: onTopicsReopened,
        every: (then) => {
          tick = then
          return () => void (tick = null)
        },
        visible: () => visible,
      },
      180_000,
    )
    return {
      stop,
      loads,
      seen,
      move: (to: string) => void (parents = to),
      safety: () => tick?.(),
      hide: () => void (visible = false),
      show: () => void (visible = true),
    }
  }

  test('a move told while the stream is up is read once; one made while it is down lands when it reopens', async () => {
    const stream = pageStream()
    const page = follow(stream)
    await until(() => page.seen.length === 1)
    page.move('second')
    stream.tell(1)
    stream.tell(2)
    await until(() => page.seen.length === 2)
    expect(page.seen).toEqual(['first', 'second'])
    /* Dropped mid-change: the host's news of the move goes nowhere. */
    stream.drop()
    page.move('third')
    stream.tell(1)
    await wait(20)
    expect(page.seen.at(-1)).toBe('second')
    stream.reopen()
    await until(() => page.seen.at(-1) === 'third')
    page.stop()
    stream.reopen()
    await wait(20)
    expect(page.loads).toEqual(['first', 'second', 'third'])
  })

  test('a move that no news and no reopen told lands on the safety read, and not while the page is hidden', async () => {
    const stream = pageStream()
    const page = follow(stream)
    await until(() => page.seen.length === 1)
    stream.drop()
    page.move('second')
    stream.tell(1)
    page.hide()
    page.safety()
    await wait(20)
    expect(page.seen).toEqual(['first'])
    page.show()
    page.safety()
    await until(() => page.seen.at(-1) === 'second')
    expect(page.loads).toEqual(['first', 'second'])
    page.stop()
  })
})

describe('/host/news, followed by a module server', () => {
  let follower: NewsFollower | null = null
  let server: ReturnType<typeof Bun.serve> | null = null
  afterEach(() => {
    /* A catch of the safety net is a move the feed lost: a bug, so a test that sees one fails. */
    const caught = follower?.state().caught ?? 0
    follower?.stop()
    server?.stop(true)
    follower = null
    server = null
    expect(caught).toBe(0)
  })

  function host(options: { may?: (module: string, capability: string) => boolean; vouch?: boolean } = {}) {
    const wakes = new Wakes(new NewsLedger('one'))
    const desk = newsDesk({
      ledger: wakes.news,
      known: (module) => module === 'kehikot.test',
      vouched: async () => options.vouch ?? true,
      may: options.may ?? (() => true),
      projectIdAt: (folder) => (folder === '/p' ? 1 : null),
    })
    server = Bun.serve({ port: 0, fetch: async (request) => (await desk.route(request, new URL(request.url))) ?? new Response('', { status: 404 }) })
    return { wakes, origin: `http://127.0.0.1:${server.port}` }
  }

  const follow = (origin: string, topics: string[], more: Partial<Parameters<typeof followNews>[0]> = {}) => {
    const moved: { topic: string; why: string }[] = []
    follower = followNews({
      module: 'kehikot.test',
      project: '/p',
      topics,
      onMoved: (topic, about) => void moved.push({ topic, why: about.why }),
      env: { KEHIKOT_HOST: origin },
      safetyMs: 0,
      backoff: { firstMs: 20, mostMs: 40 },
      ...more,
    })
    return moved
  }

  test('a move of a followed topic reaches the server once per burst, and another project’s does not', async () => {
    const { wakes, origin } = host()
    const moved = follow(origin, ['inbox', 'messages'])
    await until(() => follower!.state().mode === 'push')
    wakes.inboxChanged(1, 1)
    wakes.inboxChanged(1, 2)
    wakes.inboxChanged(2, 1)
    wakes.noticesChanged(1)
    await until(() => moved.length > 0)
    await wait(100)
    expect(moved).toEqual([{ topic: 'inbox', why: 'moved' }])
    expect(wakes.news.feeds()).toHaveLength(1)
    expect(wakes.news.feeds()[0]).toMatchObject({ module: 'kehikot.test', project: 1, behind: 0, stale: false })
  })

  test('after a burst the safety net finds nothing the feed did not already tell', async () => {
    const { wakes, origin } = host()
    const moved = follow(origin, ['inbox', 'messages', 'notices'])
    await until(() => follower!.state().mode === 'push')
    for (let i = 0; i < 20; i++) {
      wakes.inboxChanged(1, i)
      wakes.messagesChanged(1)
      wakes.noticesChanged(1)
    }
    await until(() => moved.length >= 3)
    await follower!.safety()
    expect(follower!.state().caught).toBe(0)
  })

  test('a feed dropped mid-change comes back with since, and the host replays the move', async () => {
    const { wakes, origin } = host()
    const moved = follow(origin, ['messages'])
    await until(() => follower!.state().mode === 'push')
    /* Drop every open feed on the host's side, then move while it is away. */
    wakes.news.endAll()
    wakes.messagesChanged(1)
    await until(() => moved.length > 0, 5000)
    expect(moved).toEqual([{ topic: 'messages', why: 'moved' }])
    expect(follower!.state().replays).toBe(1)
    expect(wakes.news.reconnects()).toEqual({ 'kehikot.test': 1 })
  })

  test('a drop longer than the host keeps reads every topic once, and the change lands', async () => {
    const { wakes, origin } = host()
    const moved = follow(origin, ['inbox', 'notices'])
    await until(() => follower!.state().mode === 'push')
    wakes.news.endAll()
    wakes.inboxChanged(1, 1)
    /* More moves elsewhere than the ring keeps: the one above falls out of it. */
    for (let i = 0; i < 600; i++) wakes.messagesChanged(2)
    await until(() => moved.length >= 2, 5000)
    expect(moved.map((one) => `${one.topic} ${one.why}`).sort()).toEqual(['inbox reconnect', 'notices reconnect'])
  })

  test('a topic the module does not declare is refused; an unknown one is a 400', async () => {
    const { origin } = host({ may: (_module, capability) => capability !== 'inbox:person' })
    const refused = await fetch(`${origin}/host/news?module=kehikot.test&pass=x&topics=inbox&project=/p`)
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { refused: string }).refused).toBe('grant')
    const unknown = await fetch(`${origin}/host/news?module=kehikot.test&pass=x&topics=facts&project=/p`)
    expect(unknown.status).toBe(400)
    const global = await fetch(`${origin}/host/news?module=kehikot.test&pass=x&topics=registry&once=1`)
    expect(((await global.json()) as { boot: string }).boot).toBe('one')
  })

  test('a module that does not vouch for its pass is told nothing', async () => {
    const { origin } = host({ vouch: false })
    const said = await fetch(`${origin}/host/news?module=kehikot.test&pass=x&topics=messages&project=/p`)
    expect(said.status).toBe(403)
    expect(((await said.json()) as { refused: string }).refused).toBe('pass')
  })
})
