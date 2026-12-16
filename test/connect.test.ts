import { Database } from 'bun:sqlite'
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { connectDesk } from '../server/connect/connectRoutes.ts'
import { ConnectStore } from '../server/connect/connectStore.ts'
import { agentBody, deliver, spaceNow, type DeliverDeps, type TreeNode } from '../server/connect/deliver.ts'
import { own, refusal } from '../server/guard.ts'
import { CONNECT_LIMITS, CONNECT_SAYS, parseTarget, type ConnectEvent } from '../src/shared/connect.ts'

/** Connected apps (`docs/app-connectors.md`): the contract, the store, delivery, the doors and the guard's rule. */

const scratch = mkdtempSync(join(tmpdir(), 'kehikot-connect-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A one-pixel PNG, as an app would send a screenshot. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const TREE: TreeNode[] = [
  {
    id: 'game',
    children: [
      { id: 'levels', children: [] },
      { id: 'bugs', children: [] },
    ],
  },
  { id: 'shop', children: [{ id: 'old', deleted: 1, children: [] }] },
]

interface Said {
  reports: { project: number; items: ActivityItem[] }[]
  tells: {
    project: number
    place: unknown
    body: string
    from: { module: string; name: string }
  }[]
}

function rig(now = { at: 1_000_000 }) {
  const db = new Database(':memory:')
  db.exec('create table projects (id integer primary key)')
  const store = new ConnectStore(db, () => now.at)
  const said: Said = { reports: [], tells: [] }
  const root = join(scratch, `p${Math.random().toString(36).slice(2)}`)
  mkdirSync(root)
  const deps: DeliverDeps = {
    store,
    projects: () => [
      { id: 1, name: 'Kollekti', path: root, uid: 'uid-kollekti' },
      { id: 2, name: 'Other', path: join(scratch, 'other'), uid: 'uid-other' },
    ],
    tree: () => TREE,
    attachments: (base, app) => join(base, '.kehikot', 'kehikko', 'arrivals', app),
    report: (project, items) => said.reports.push({ project, items }),
    tell: (project, place, body, from) => {
      said.tells.push({ project, place, body, from })
      return { ok: true }
    },
    clock: () => now.at,
  }
  const { app, token } = store.add('Kollekti', [1])
  return { db, store, deps, said, app: store.app(app.id)!, token, root, now }
}

const event = (over: Partial<ConnectEvent> = {}): ConnectEvent => ({
  id: 'e1',
  kind: 'bug.runtime',
  title: 'TypeError in level 3',
  ...over,
})

describe('a target, as an app writes it', () => {
  test('the project, a space path and the deliveries', () => {
    expect(parseTarget('kehikot:Kollekti/space/game/bugs?to=inbox,agents')).toEqual({
      ok: true,
      target: {
        project: 'Kollekti',
        space: ['game', 'bugs'],
        to: ['inbox', 'agents'],
      },
    })
    expect(parseTarget('kehikot:My%20Project')).toEqual({
      ok: true,
      target: { project: 'My Project', space: null, to: null },
    })
    expect(parseTarget('kehikot:k/space')).toEqual({
      ok: true,
      target: { project: 'k', space: [], to: null },
    })
  })

  test('what does not read says why', () => {
    for (const bad of ['kollekti', 'kehikot:', 'kehikot:k/spaces/x', 'kehikot:k/space/Bad_Id', 'kehikot:k?to=email', 'kehikot:k?where=x']) {
      const read = parseTarget(bad)
      expect(read.ok).toBe(false)
      if (!read.ok) expect(read.why.length).toBeGreaterThan(5)
    }
  })
})

describe('a space, found on the live tree', () => {
  test('a path that is there, a space that moved (by its id), and one that is gone', () => {
    expect(spaceNow(TREE, ['game', 'bugs'])).toEqual(['game', 'bugs'])
    expect(spaceNow(TREE, ['shop', 'bugs'])).toEqual(['game', 'bugs'])
    expect(spaceNow(TREE, ['shop', 'old'])).toBeNull()
    expect(spaceNow(TREE, ['nowhere'])).toBeNull()
    expect(spaceNow(TREE, [])).toEqual([])
  })
})

describe('the store', () => {
  test('a token is said once and kept only as its fingerprint', () => {
    const { db, store, token, app } = rig()
    expect(token).toStartWith('kc_')
    expect(store.byToken(token)?.id).toBe(app.id)
    const kept = db.query<{ token: string }, []>('select token from connect_apps').get()!.token
    expect(kept).not.toContain(token)
    expect(kept).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(store.apps())).not.toContain(token)
  })

  test('a new token stops the old one; revoking stops both', () => {
    const { store, token, app } = rig()
    const next = store.rotate(app.id)!
    expect(store.byToken(token)).toBeNull()
    expect(store.byToken(next)?.id).toBe(app.id)
    expect(store.revoke(app.id)).toBe(true)
    expect(store.byToken(next)).toBeNull()
  })

  test('two apps of one name get two ids', () => {
    const { store } = rig()
    expect(store.add('Kollekti', [1]).app.id).toBe('kollekti-2')
  })
})

describe('delivering an event', () => {
  let r: ReturnType<typeof rig>
  beforeEach(() => {
    r = rig()
  })

  test('no target: unplaced in the app’s home project, said in its Inbox list', () => {
    const out = deliver(r.deps, r.app, event())
    expect(out.status).toBe(202)
    const item = r.said.reports.at(-1)!
    expect(item.project).toBe(1)
    expect(item.items).toHaveLength(1)
    expect(item.items[0]).toMatchObject({
      state: 'attention',
      label: 'Kollekti: TypeError in level 3',
      group: CONNECT_SAYS.unplaced,
    })
    expect(item.items[0]!.place).toBeUndefined()
    expect(r.said.tells).toHaveLength(0)
  })

  test('the same id again is a duplicate: nothing is done twice', () => {
    deliver(r.deps, r.app, event())
    const again = deliver(r.deps, r.app, event())
    expect(again.status).toBe(200)
    expect(again.body).toMatchObject({ duplicate: true, count: 1 })
    expect(r.said.reports).toHaveLength(1)
  })

  test('a bug that repeats is one item counting up, and its agents are told once an hour', () => {
    const target = 'kehikot:Kollekti/space/game/bugs?to=inbox,agents'
    deliver(r.deps, r.app, event({ id: 'a', group: 'TypeError@level3', target }))
    r.now.at += 60_000
    const second = deliver(r.deps, r.app, event({ id: 'b', group: 'TypeError@level3', target }))
    expect(second.body).toMatchObject({ count: 2 })
    expect(r.said.reports.at(-1)!.items).toHaveLength(1)
    expect(r.said.reports.at(-1)!.items[0]!.label).toEndWith('×2')
    expect(r.said.tells).toHaveLength(1)
    r.now.at += CONNECT_LIMITS.RETELL_MS
    deliver(r.deps, r.app, event({ id: 'c', group: 'TypeError@level3', target }))
    expect(r.said.tells).toHaveLength(2)
    expect(r.said.tells[1]!.body).toContain('Happened 3 times so far.')
  })

  test('to a space’s agents: the place, the app as sender, its words as data, the image as a file', () => {
    const out = deliver(
      r.deps,
      r.app,
      event({
        kind: 'agent.request',
        title: 'The door here does not open',
        body: 'Click the door at the marked point.',
        data: { route: '/game/level/3', build: '1.4.2' },
        target: 'kehikot:uid-kollekti/space/game?to=agents',
        attachments: [
          {
            name: 'view.png',
            type: 'image/png',
            data: PNG,
            region: { x: 120, y: 80, of: { width: 1280, height: 720 } },
          },
        ],
      }),
    )
    expect(out.status).toBe(202)
    expect(out.body).toMatchObject({ space: ['game'], to: ['agents'] })
    const told = r.said.tells[0]!
    expect(told.place).toEqual({ epic: 'game', space: ['game'] })
    expect(told.from).toEqual({
      module: 'kehikot.connect',
      name: 'App · Kollekti',
    })
    expect(told.body).toStartWith(CONNECT_SAYS.marker('Kollekti', 'agent.request'))
    expect(told.body).toContain('route: /game/level/3')
    expect(told.body).toContain('the point x=120, y=80 (of 1280×720)')
    const path = /Image: (\S+)/.exec(told.body)![1]!
    expect(path.startsWith(join(r.root, '.kehikot', 'kehikko', 'arrivals', r.app.id))).toBe(true)
    expect(readFileSync(path).subarray(1, 4).toString()).toBe('PNG')
    expect(readFileSync(join(r.root, '.kehikot', 'kehikko', 'arrivals', '.gitignore'), 'utf8')).toBe('*\n')
    expect(told.body).not.toContain(PNG)
  })

  test('an attachment that is not what it says is refused, and nothing is kept', () => {
    const out = deliver(
      r.deps,
      r.app,
      event({
        attachments: [
          {
            name: 'x.png',
            type: 'image/png',
            data: Buffer.from('<script>').toString('base64'),
          },
        ],
      }),
    )
    expect(out.status).toBe(400)
    expect(r.said.reports).toHaveLength(0)
    expect(existsSync(join(r.root, '.kehikot'))).toBe(false)
  })

  test('a space that is gone: unplaced, and the item says what was asked', () => {
    const out = deliver(r.deps, r.app, event({ target: 'kehikot:Kollekti/space/shop/old?to=agents' }))
    expect(out.body).toMatchObject({ space: null, to: ['inbox'] })
    expect(r.said.reports.at(-1)!.items[0]!.detail).toBe(CONNECT_SAYS.gone('Kollekti', 'shop/old'))
    expect(r.said.tells).toHaveLength(0)
  })

  test('a space that moves takes its items with it: the list finds it again by id', () => {
    deliver(r.deps, r.app, event({ target: 'kehikot:Kollekti/space/game/bugs' }))
    expect(r.said.reports.at(-1)!.items[0]!.place).toEqual({ epic: 'game', space: ['game', 'bugs'] })
    r.deps.tree = () => [{ id: 'shop', children: [{ id: 'bugs', children: [] }] }]
    deliver(r.deps, r.app, event({ id: 'other' }))
    const moved = r.said.reports.at(-1)!.items.find((one) => one.place)!
    expect(moved.place).toEqual({ epic: 'shop', space: ['shop', 'bugs'] })
  })

  test('a project the app was not given is refused', () => {
    const out = deliver(r.deps, r.app, event({ target: 'kehikot:Other' }))
    expect(out.status).toBe(403)
    expect(r.said.reports).toHaveLength(0)
  })

  test('past the minute’s events: 429, and the event can be resent by its id', () => {
    for (let n = 0; n < CONNECT_LIMITS.PER_MINUTE; n += 1) deliver(r.deps, r.app, event({ id: `n${n}` }))
    expect(deliver(r.deps, r.app, event({ id: 'late' })).status).toBe(429)
    expect(r.store.items(1)).toHaveLength(CONNECT_LIMITS.OPEN_ITEMS)
    r.now.at += 60_000
    expect(deliver(r.deps, r.app, event({ id: 'late' })).status).toBe(202)
  })

  test('what the agents read says the link is the app’s and never opened', () => {
    const body = agentBody(r.app, event({ link: 'https://example.org/x' }), [], 1)
    expect(body).toContain("Link (the app's, not opened by Kehikot): https://example.org/x")
  })
})

describe('the doors', () => {
  const post = (path: string, body: unknown, token?: string) =>
    new Request(`http://127.0.0.1:4180${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
  const answer = async (r: ReturnType<typeof rig>, request: Request) => {
    const response = await connectDesk(r.deps).route(request, new URL(request.url))
    return {
      status: response!.status,
      body: (await response!.json()) as Record<string, unknown>,
    }
  }

  test('an app with its token says hello and sends; without it, nothing', async () => {
    const r = rig()
    expect((await answer(r, post('/connect/v1/events', event()))).status).toBe(401)
    expect((await answer(r, post('/connect/v1/events', event(), 'kc_wrong'))).status).toBe(401)
    const hello = await answer(
      r,
      post(
        '/connect/v1/hello',
        {
          name: 'kollekti',
          kinds: [
            {
              kind: 'agent.request',
              summary: 'Ask an agent about a view',
              severity: 'needs-you',
            },
          ],
        },
        r.token,
      ),
    )
    expect(hello).toEqual({ status: 200, body: { app: r.app.id, kinds: 1 } })
    expect(r.store.app(r.app.id)!.kinds[0]!.kind).toBe('agent.request')
    expect((await answer(r, post('/connect/v1/events', event(), r.token))).status).toBe(202)
  })

  test('an event that does not read says which field', async () => {
    const r = rig()
    const out = await answer(r, post('/connect/v1/events', { id: 'x', kind: 'Bad Kind', title: 't' }, r.token))
    expect(out.status).toBe(400)
    expect(String(out.body.refused)).toContain('kind')
  })

  test('the page adds an app (its token said once), tests it and revokes it', async () => {
    const r = rig()
    const added = await answer(r, post('/host/connect/apps', { act: 'add', name: 'Triage', projects: [1] }))
    expect(added.body.token).toBeString()
    const id = (added.body.app as { id: string }).id
    const listed = await connectDesk(r.deps).route(new Request('http://127.0.0.1:4180/host/connect/apps'), new URL('http://127.0.0.1:4180/host/connect/apps'))
    expect(await listed!.text()).not.toContain(String(added.body.token))
    const tested = await answer(r, post('/host/connect/apps', { act: 'test', id }))
    expect(tested.status).toBe(200)
    expect(r.said.reports.at(-1)!.items.some((one) => one.label.startsWith('Triage: '))).toBe(true)
    expect((await answer(r, post('/host/connect/apps', { act: 'revoke', id }))).status).toBe(200)
    expect(r.said.reports.at(-1)!.items.some((one) => one.label.startsWith('Triage: '))).toBe(false)
    expect((await answer(r, post('/host/connect/apps', { act: 'add', name: 'X', projects: [99] }))).status).toBe(400)
  })
})

describe('the guard', () => {
  const SELF = own({}, 4180, ['http://127.0.0.1:4181'])
  const LAUNCH = { secret: 'the-launch-secret', nonces: { has: () => false } }
  const ask = (method: string, headers: Record<string, string>) =>
    refusal(
      {
        method,
        pathname: '/connect/v1/events',
        headers: new Headers({ host: '127.0.0.1:4180', ...headers }),
      },
      SELF,
      LAUNCH,
    )

  test('an app’s POST is let through on its own token, without the launch secret', () => {
    expect(
      ask('POST', {
        'content-type': 'application/json',
        authorization: 'Bearer kc_x',
      }),
    ).toBeNull()
  })

  test('a page, a preflight, a GET or a body that is not JSON is refused', () => {
    expect(
      ask('POST', {
        'content-type': 'application/json',
        origin: 'http://127.0.0.1:4181',
      })?.status,
    ).toBe(403)
    expect(
      ask('POST', {
        'content-type': 'application/json',
        origin: 'https://evil.example',
      })?.status,
    ).toBe(403)
    expect(
      ask('POST', {
        'content-type': 'application/json',
        'sec-fetch-site': 'cross-site',
      })?.status,
    ).toBe(403)
    expect(ask('OPTIONS', { origin: 'https://evil.example' })?.status).toBe(403)
    expect(ask('GET', {})?.status).toBe(403)
    expect(ask('POST', { 'content-type': 'text/plain' })?.status).toBe(415)
  })

  test('the page’s own routes for apps are still held to the launch', () => {
    const page = refusal(
      {
        method: 'POST',
        pathname: '/host/connect/apps',
        headers: new Headers({
          host: '127.0.0.1:4180',
          'content-type': 'application/json',
        }),
      },
      SELF,
      LAUNCH,
    )
    expect(page?.status).toBe(403)
  })
})

describe('a conversation started when nobody is in the space', () => {
  const target = 'kehikot:Kollekti/space/game/bugs?to=agents'
  function starting(over: { live?: boolean; never?: boolean; limits?: { atWork: number; startsAnHour: number }; refuse?: string } = {}) {
    const r = rig()
    const starts: { space: readonly string[]; title: string; brief: string }[] = []
    r.deps.starter = {
      liveIn: () => (over.live ? [{ module: 'm', session: 's' }] : []),
      never: () => over.never ?? false,
      limits: () => over.limits ?? { atWork: 3, startsAnHour: 6 },
      start: async (ask) => {
        starts.push(ask)
        return over.refuse ? { ok: false, why: over.refuse } : { ok: true }
      },
    }
    r.store.setStarts(r.app.id, true)
    return { ...r, starts, app: r.store.app(r.app.id)! }
  }
  const lastDetail = (r: ReturnType<typeof rig>) => r.said.reports.at(-1)!.items[0]!.detail

  test('off by default: nothing is started', () => {
    const r = starting()
    r.store.setStarts(r.app.id, false)
    deliver(r.deps, r.store.app(r.app.id)!, event({ target }))
    expect(r.starts).toHaveLength(0)
  })

  test('on, and nobody there: one start in the space, the event as data after how to see and fix it', async () => {
    const r = starting()
    const out = deliver(r.deps, r.app, event({ target, data: { route: '/game/level/3' } }))
    expect(r.starts).toHaveLength(1)
    expect(r.starts[0]!.space).toEqual(['game', 'bugs'])
    expect(r.starts[0]!.title).toBe('Kollekti: TypeError in level 3')
    expect(r.starts[0]!.brief).toContain('Browser module')
    expect(r.starts[0]!.brief).toContain('never edit the copy the person runs')
    expect(r.starts[0]!.brief).toContain('route: /game/level/3')
    expect((out.body as { notes: string[] }).notes).toContain(CONNECT_SAYS.starting('Kollekti'))
    await Promise.resolve()
    expect(lastDetail(r)).toBe(CONNECT_SAYS.starting('Kollekti'))
  })

  test('somebody is there: they are told, nothing is started', () => {
    const r = starting({ live: true })
    deliver(r.deps, r.app, event({ target }))
    expect(r.starts).toHaveLength(0)
    expect(r.said.tells).toHaveLength(1)
  })

  test('at most one start per item an hour, and the item says why', () => {
    const r = starting()
    deliver(r.deps, r.app, event({ id: 'a', group: 'g', target }))
    r.now.at += CONNECT_LIMITS.RETELL_MS - 1
    deliver(r.deps, r.app, event({ id: 'b', group: 'g', target }))
    expect(r.starts).toHaveLength(1)
  })

  test('the person’s rule never, and the limits, refuse in words on the item', () => {
    const never = starting({ never: true })
    deliver(never.deps, never.app, event({ target }))
    expect(never.starts).toHaveLength(0)
    expect(lastDetail(never)).toBe(CONNECT_SAYS.notStarted(CONNECT_SAYS.never))
    const full = starting({ limits: { atWork: 1, startsAnHour: 6 } })
    deliver(full.deps, full.app, event({ id: 'x', group: 'one', target }))
    deliver(full.deps, full.app, event({ id: 'y', group: 'two', target }))
    expect(full.starts).toHaveLength(1)
    expect(full.said.reports.at(-1)!.items.some((one) => one.detail === CONNECT_SAYS.notStarted(CONNECT_SAYS.overHour(1, 6)) || one.detail === CONNECT_SAYS.notStarted(CONNECT_SAYS.overAtWork(1, 1)))).toBe(true)
  })

  test('a start the agent module refuses is said on the item', async () => {
    const r = starting({ refuse: 'no agent is picked for this kehikko' })
    deliver(r.deps, r.app, event({ target }))
    await Promise.resolve()
    await Promise.resolve()
    expect(lastDetail(r)).toBe(CONNECT_SAYS.notStarted('no agent is picked for this kehikko'))
  })

  test('the page turns the switch on and off', async () => {
    const r = rig()
    const post = (body: unknown) =>
      new Request('http://127.0.0.1:4180/host/connect/apps', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const on = await connectDesk(r.deps).route(post({ act: 'starts', id: r.app.id, on: true }), new URL('http://127.0.0.1:4180/host/connect/apps'))
    expect(on!.status).toBe(200)
    expect(r.store.app(r.app.id)!.starts).toBe(true)
  })
})
