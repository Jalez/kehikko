import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/**
 * The page's end of the wake stream: what it does with each shape that arrives.
 *
 * ## Why this is worth a test at all, when there is no DOM here
 *
 * Because the fault this half was written for is invisible to everything else
 * in this suite, and because a completely dead page once shipped under six
 * hundred green tests — nothing in `test/` renders the app, so nothing in
 * `test/` can catch a page that has stopped working.
 *
 * This does not render anything either. It stubs the two globals
 * `watchCanvases` touches and drives the message handler by hand, which is
 * enough to say the thing worth saying: that a `registry` message reaches the
 * sweep, that a `kehikko` message does not reach it by accident, and that a
 * message this page does not understand reaches neither. Everything above the
 * callbacks — the effect in `App.tsx`, the container, the light — is still
 * unverified by anything but `dev/watch.probe.ts` and a person looking.
 */

/** The `EventSource` the page opens, kept so a test can post into it. */
class FakeSource {
  static last: FakeSource | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = 0
  closed = false

  constructor(readonly url: string) {
    FakeSource.last = this
  }

  close(): void {
    this.closed = true
    this.readyState = 2
  }

  send(data: string): void {
    this.onmessage?.({ data })
  }
}

const had = {
  window: (globalThis as { window?: unknown }).window,
  source: (globalThis as { EventSource?: unknown }).EventSource,
}

beforeAll(() => {
  ;(globalThis as { window?: unknown }).window = { location: { origin: 'http://127.0.0.1:4181' } }
  ;(globalThis as { EventSource?: unknown }).EventSource = FakeSource
})

afterAll(() => {
  ;(globalThis as { window?: unknown }).window = had.window
  ;(globalThis as { EventSource?: unknown }).EventSource = had.source
})

const { watchCanvases } = await import('../src/host/canvasesClient.ts')

const listening = () => {
  const woke: number[] = []
  let looked = 0
  const stop = watchCanvases(7, { woke: (id) => woke.push(id), looked: () => (looked += 1) })
  const source = FakeSource.last
  if (!source) throw new Error('no stream was opened')
  return { woke, source, stop, looks: () => looked }
}

describe('what the page does with each kind of news', () => {
  test('a kehikko is re-read, and the sweep is not run', () => {
    const one = listening()
    one.source.send(JSON.stringify({ kehikko: 7 }))
    expect(one.woke).toEqual([7])
    /* The two are separate on purpose. Re-reading the kehikot is cheap and
       local; a sweep is a request to every registered program, and a page that
       swept on every arrangement an agent changed would be paying that price
       for news that says nothing about what is running. */
    expect(one.looks()).toBe(0)
    one.stop()
  })

  test('a changed registry runs the sweep, and re-reads no kehikko', () => {
    const one = listening()
    one.source.send(JSON.stringify({ registry: true }))
    expect(one.looks()).toBe(1)
    expect(one.woke).toEqual([])
    one.stop()
  })

  test('the stream carries what this page has open, so a reconnect re-asserts it', () => {
    const one = listening()
    expect(one.source.url).toContain('kehikko=7')
    expect(one.source.url).toContain('page=')
    one.stop()
    expect(one.source.closed).toBe(true)
  })

  test('news this page does not understand does nothing', () => {
    /* Both directions of "does nothing": no callback, and no throw. This end
       has to survive a server newer than itself, because a module left running
       across an upgrade and a bundle cached in a tab are both ordinary here. */
    const one = listening()
    one.source.send('not json at all')
    one.source.send(JSON.stringify({ registry: 'yes' }))
    one.source.send(JSON.stringify({ kehikko: 'seven' }))
    one.source.send(JSON.stringify({ somethingElse: true }))
    expect(one.looks()).toBe(0)
    expect(one.woke).toEqual([])
    one.stop()
  })

  test('changed content is handed over with its project, and a list it cannot read is not', () => {
    const heard: unknown[] = []
    const stop = watchCanvases(7, { woke: () => {}, rewritten: (project, changes) => heard.push([project, changes]) })
    const source = FakeSource.last
    const changes = [{ source: 'kehikot.journeys', epic: 'x', at: '2026-10-06T10:00:00.000Z' }]
    source?.send(JSON.stringify({ content: 3, changes }))
    /* Held to the protocol's shape: a server newer than this page, or a
       malformed one, is news that does not happen rather than half a list. */
    source?.send(JSON.stringify({ content: 3, changes: [{ source: 'Not An Id', at: 'yesterday' }] }))
    source?.send(JSON.stringify({ content: 'three', changes }))
    expect(heard).toEqual([[3, changes]])
    stop()
  })

  test('a caller that wants only kehikot may pass no sweep, and nothing breaks', () => {
    /* The argument is optional, and a `registry` arriving at a listener that
       did not ask for it must not be a thrown error inside an event handler. */
    const woke: number[] = []
    const stop = watchCanvases(7, { woke: (id) => woke.push(id) })
    const source = FakeSource.last
    source?.send(JSON.stringify({ registry: true }))
    source?.send(JSON.stringify({ kehikko: 7 }))
    expect(woke).toEqual([7])
    stop()
  })
})

/**
 * A stream that the host closed for good is opened again.
 *
 * `EventSource` reconnects by itself only after a connection that dropped. A
 * reconnection answered with anything but a stream — the dev proxy's 500
 * while the API was still starting — leaves it CLOSED, and a page with a
 * closed stream never told a restarted host which kehikko it had open again:
 * the MCP door said no page had, until somebody reloaded.
 */
describe('after the host went away', () => {
  const opened = (source: FakeSource | null) => {
    if (!source) throw new Error('no stream was opened')
    source.readyState = 1
    source.onopen?.()
  }
  const closedForGood = (source: FakeSource | null) => {
    if (!source) throw new Error('no stream was opened')
    source.readyState = 2
    source.onerror?.()
  }
  const after = (ms: number) => new Promise((done) => setTimeout(done, ms))

  test('a closed stream is opened again, on the same url, and says it is a reopening', async () => {
    const { REOPEN_FIRST_MS } = await import('../src/host/canvasesClient.ts')
    const said: boolean[] = []
    let looked = 0
    const stop = watchCanvases(7, { woke: () => {}, looked: () => (looked += 1), opened: (again) => said.push(again) })
    const first = FakeSource.last
    opened(first)
    expect(said).toEqual([false])

    closedForGood(first)
    expect(FakeSource.last).toBe(first)
    await after(REOPEN_FIRST_MS + 100)
    const second = FakeSource.last
    expect(second).not.toBe(first)
    /* The url is what tells the restarted host which kehikko is open. */
    expect(second?.url).toBe(first?.url ?? '')
    expect(second?.url).toContain('kehikko=7')

    opened(second)
    /* A reopening is when the page says again what it has open, and looks
       again for whatever it missed while the host was away. */
    expect(said).toEqual([false, true])
    expect(looked).toBe(1)
    stop()
    expect(second?.closed).toBe(true)
  })

  test('a stream that is only reconnecting by itself is left to do so', async () => {
    const { REOPEN_FIRST_MS } = await import('../src/host/canvasesClient.ts')
    const stop = watchCanvases(7, { woke: () => {} })
    const first = FakeSource.last
    if (!first) throw new Error('no stream was opened')
    first.readyState = 0
    first.onerror?.()
    await after(REOPEN_FIRST_MS + 100)
    expect(FakeSource.last).toBe(first)
    stop()
  })

  test('a page that stopped listening does not open another stream', async () => {
    const { REOPEN_FIRST_MS } = await import('../src/host/canvasesClient.ts')
    const stop = watchCanvases(7, { woke: () => {} })
    const first = FakeSource.last
    closedForGood(first)
    stop()
    await after(REOPEN_FIRST_MS + 100)
    expect(FakeSource.last).toBe(first)
  })
})

/**
 * A page nobody looks at lets go of its stream (`restWhileAway`), and on the
 * way back opens it as a REOPENING: what changed while it rested is read again,
 * since nothing is replayed.
 */
describe('a page away from the screen', () => {
  const opened = (source: FakeSource | null) => {
    if (!source) throw new Error('no stream was opened')
    source.readyState = 1
    source.onopen?.()
  }

  test('hidden for AWAY_MS: says it rests, lets go; shown mid-change: reopens on the same url and reads again', async () => {
    const { AWAY_MS } = await import('../src/host/awayRest.ts')
    const listeners = new Map<string, () => void>()
    let visible = true
    const page = globalThis as { document?: unknown; setTimeout: typeof setTimeout; fetch: typeof fetch }
    const had = { document: page.document, setTimeout: page.setTimeout, fetch: page.fetch }
    const held: (() => void)[] = []
    const posted: unknown[] = []
    page.document = {
      addEventListener: (kind: string, on: () => void) => listeners.set(kind, on),
      removeEventListener: (kind: string) => listeners.delete(kind),
      get visibilityState() {
        return visible ? 'visible' : 'hidden'
      },
    }
    page.setTimeout = ((run: () => void, ms?: number) => (ms === AWAY_MS ? held.push(run) : had.setTimeout(run, ms))) as typeof setTimeout
    page.fetch = (async (url: string, init?: RequestInit) => {
      posted.push([url, JSON.parse(String(init?.body))])
      return new Response('{"ok":true}')
    }) as typeof fetch
    try {
      const said: boolean[] = []
      let looked = 0
      const woke: number[] = []
      const stop = watchCanvases(7, { woke: (id) => woke.push(id), looked: () => (looked += 1), opened: (again) => said.push(again) })
      const first = FakeSource.last
      opened(first)
      /* Only visibility is heard: a window that merely lost focus stays live. */
      expect([...listeners.keys()]).toEqual(['visibilitychange'])

      visible = false
      listeners.get('visibilitychange')?.()
      expect(first?.closed).toBe(false)
      held.splice(0).forEach((run) => run())
      expect(first?.closed).toBe(true)
      /* Said before letting go, so the host keeps orders for it rather than answering "not listening". */
      expect(posted).toEqual([['/host/open', { page: expect.any(String), kehikko: 7, resting: true }]])

      /* A kehikko changes while it rests: the host says it to streams, and this page holds none.
         What catches it up is the reopening below — `looked`, and `opened(true)` re-reading. */
      expect(woke).toEqual([])

      visible = true
      listeners.get('visibilitychange')?.()
      const second = FakeSource.last
      expect(second).not.toBe(first)
      expect(second?.url).toBe(first?.url ?? '')
      opened(second)
      expect(said).toEqual([false, true])
      expect(looked).toBe(1)
      stop()
      expect(listeners.size).toBe(0)
    } finally {
      page.document = had.document
      page.setTimeout = had.setTimeout
      page.fetch = had.fetch
    }
  })
})
