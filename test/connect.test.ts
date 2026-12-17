import { Database } from 'bun:sqlite'
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import { connectDesk } from '../server/connect/connectRoutes.ts'
import { ConnectStore } from '../server/connect/connectStore.ts'
import { connectDoor } from '../server/connect/connectWiring.ts'
import { agentBody, clearTests, deliver, TEST_MS, type DeliverDeps } from '../server/connect/deliver.ts'
import { editRoutes, shown, type RouteEdit } from '../server/connect/routing.ts'
import { spaceNow, type TreeNode } from '../server/connect/spaceNow.ts'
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
    to: { module: string; session: string }
    space: string[]
    body: string
    from: { module: string; name: string }
  }[]
}

function rig(now = { at: 1_000_000 }, before?: (db: Database) => void) {
  const db = new Database(':memory:')
  db.exec('create table projects (id integer primary key)')
  let store = new ConnectStore(db, () => now.at)
  if (before) {
    before(db)
    store = new ConnectStore(db, () => now.at)
  }
  const said: Said = { reports: [], tells: [] }
  const root = join(scratch, `p${Math.random().toString(36).slice(2)}`)
  mkdirSync(root)
  const deps: DeliverDeps = {
    store,
    projects: () => [
      { id: 1, name: 'Storefront', path: root, uid: 'uid-storefront' },
      { id: 2, name: 'Other', path: join(scratch, 'other'), uid: 'uid-other' },
    ],
    tree: () => TREE,
    attachments: (base, app) => join(base, '.kehikot', 'kehikko', 'arrivals', app),
    report: (project, items) => said.reports.push({ project, items }),
    /* Somebody in every space: its own conversation, named after it. */
    conversation: (_project, space) => ({ module: 'agent', session: space.join('/') }),
    tell: (project, to, space, body, from) => {
      said.tells.push({ project, to, space, body, from })
      return { ok: true }
    },
    clock: () => now.at,
  }
  const { app, token } = store.add('Storefront', [1])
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
    expect(parseTarget('kehikot:Storefront/space/game/bugs?to=inbox,agents')).toEqual({
      ok: true,
      target: {
        project: 'Storefront',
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
    for (const bad of ['storefront', 'kehikot:', 'kehikot:k/spaces/x', 'kehikot:k/space/Bad_Id', 'kehikot:k?to=email', 'kehikot:k?where=x']) {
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
    expect(store.add('Storefront', [1]).app.id).toBe('storefront-2')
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
      state: 'done',
      label: 'Storefront: TypeError in level 3',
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
    const target = 'kehikot:Storefront/space/game/bugs?to=inbox,agents'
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
        target: 'kehikot:uid-storefront/space/game?to=agents',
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
    expect(told).toMatchObject({ to: { module: 'agent', session: 'game' }, space: ['game'] })
    expect(told.from).toEqual({
      module: 'kehikot.connect',
      name: 'App · Storefront',
    })
    expect(told.body).toStartWith(CONNECT_SAYS.marker('Storefront', 'agent.request'))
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
    const out = deliver(r.deps, r.app, event({ target: 'kehikot:Storefront/space/shop/old?to=agents' }))
    expect(out.body).toMatchObject({ space: null, to: ['inbox'] })
    expect(r.said.reports.at(-1)!.items[0]!.detail).toBe(CONNECT_SAYS.gone('Storefront', 'shop/old'))
    expect(r.said.tells).toHaveLength(0)
  })

  test('a space that moves takes its items with it: the list finds it again by id', () => {
    deliver(r.deps, r.app, event({ target: 'kehikot:Storefront/space/game/bugs' }))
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
          name: 'storefront',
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

describe('whether an event needs the person: the route says, never the app', () => {
  const KINDS = [
    { kind: 'bug.runtime', summary: 'An error', severity: 'needs-you' as const },
    { kind: 'deploy.done', summary: 'A deploy' },
  ]
  function asking(live: unknown[] = [], start: () => Promise<{ ok: true } | { ok: false; why: string }> = async () => ({ ok: true }), limits = { atWork: 9, startsAnHour: 9 }) {
    const r = rig()
    r.store.hello(r.app.id, { name: 'Storefront', kinds: KINDS })
    r.deps.conversation = () => (live.length ? { module: 'agent', session: 's' } : null)
    r.deps.starter = { never: () => false, limits: () => limits, start }
    const app = r.store.app(r.app.id)!
    const send = (over: Partial<ConnectEvent> = {}) => deliver(r.deps, app, event(over))
    const state = () => r.said.reports.at(-1)!.items[0]!.state
    return { ...r, app, send, state, set: (edit: RouteEdit) => expect(editRoutes(r.deps, { app: app.id, ...edit }).ok).toBe(true) }
  }

  test('no route: news, whatever the event, its kind or its target says', () => {
    const r = asking()
    r.send({ severity: 'needs-you' })
    expect(r.state()).toBe('done')
    r.now.at += 1
    r.send({ id: 'e2', severity: 'needs-you', target: 'kehikot:Storefront/space/game?to=inbox,agents' })
    expect(r.state()).toBe('done')
  })

  test('routed to the Inbox: needs you only for a kind that asks for an answer, and the event cannot raise it', () => {
    const r = asking()
    r.set({ kind: '*', spaces: ['game'] })
    r.send()
    expect(r.state()).toBe('attention')
    r.now.at += 1
    r.send({ id: 'e2', kind: 'deploy.done', severity: 'needs-you' })
    expect(r.state()).toBe('done')
  })

  test('routed to agents: needs you when nobody is there to take it, and stops when somebody is', () => {
    const live: unknown[] = []
    const r = asking(live)
    r.set({ kind: 'deploy.done', spaces: ['game'], to: ['agents'] })
    r.send({ kind: 'deploy.done', group: 'g' })
    expect(r.state()).toBe('attention')
    live.push({})
    r.send({ id: 'e2', kind: 'deploy.done', group: 'g' })
    expect(r.state()).toBe('done')
  })

  test('a conversation started for it takes it; one that could not be started leaves it to the person, repeats too', async () => {
    const route: RouteEdit = { kind: 'deploy.done', spaces: ['game'], to: ['agents'], start: true }
    const r = asking()
    r.set(route)
    r.send({ kind: 'deploy.done' })
    await Promise.resolve()
    expect(r.state()).toBe('done')
    const failed = asking([], async () => ({ ok: false, why: 'no agent is picked' }))
    failed.set(route)
    failed.send({ kind: 'deploy.done', group: 'g' })
    await Promise.resolve()
    await Promise.resolve()
    expect(failed.state()).toBe('attention')
    failed.send({ id: 'e2', kind: 'deploy.done', group: 'g' })
    expect(failed.state()).toBe('attention')
    const full = asking([], undefined, { atWork: 0, startsAnHour: 0 })
    full.set(route)
    full.send({ kind: 'deploy.done' })
    expect(full.state()).toBe('attention')
  })

  test('agents that could not be told, and a route whose space is gone, leave it to the person', () => {
    const r = asking([{}])
    r.set({ kind: 'deploy.done', spaces: ['game'], to: ['agents'] })
    r.deps.tell = () => ({ ok: false, why: 'too many a minute' })
    r.send({ kind: 'deploy.done' })
    expect(r.state()).toBe('attention')
    r.now.at += 1
    r.deps.tree = () => []
    r.send({ id: 'e2', kind: 'deploy.done' })
    expect(r.state()).toBe('attention')
  })
})

describe('a test event', () => {
  test('lands where its route says, quietly: no agents, no start, and it clears itself, real ones stay', () => {
    const r = rig()
    const starts: unknown[] = []
    const later: { ms: number; run: () => void }[] = []
    r.deps.starter = { never: () => false, limits: () => ({ atWork: 9, startsAnHour: 9 }), start: async (ask) => (starts.push(ask), { ok: true }) }
    r.deps.after = (ms, run) => void later.push({ ms, run })
    r.store.hello(r.app.id, { name: 'Storefront', kinds: [{ kind: 'bug.runtime', summary: 'An error', severity: 'needs-you' }] })
    const app = r.store.app(r.app.id)!
    editRoutes(r.deps, { app: app.id, kind: '*', spaces: ['game'], to: ['inbox', 'agents'], start: true })
    deliver(r.deps, app, event({ group: 'g', test: true }))
    deliver(r.deps, app, event({ id: 'e2', kind: 'kehikot.test' }))
    const said = r.said.reports.at(-1)!.items
    expect(said).toHaveLength(2)
    for (const one of said) expect(one).toMatchObject({ state: 'done', priority: 'low', place: { space: ['game'] } })
    expect(r.said.tells).toHaveLength(0)
    expect(starts).toHaveLength(0)
    deliver(r.deps, app, event({ id: 'e3', group: 'g' }))
    expect(r.said.reports.at(-1)!.items).toHaveLength(3)
    expect(r.said.tells).toHaveLength(1)
    expect(later.map((one) => one.ms)).toEqual([TEST_MS, TEST_MS])
    r.now.at += TEST_MS
    later.forEach((one) => one.run())
    expect(r.said.reports.at(-1)!.items.map((one) => one.label)).toEqual(['Storefront: TypeError in level 3'])
    const reports = r.said.reports.length
    clearTests(r.deps)
    expect(r.said.reports).toHaveLength(reports)
  })
})

describe('a conversation started when nobody is in the space', () => {
  const route: RouteEdit = { kind: 'bug.runtime', spaces: ['game/bugs'], to: ['agents'], start: true }
  function starting(over: { live?: boolean; never?: boolean; limits?: { atWork: number; startsAnHour: number }; refuse?: string } = {}) {
    const r = rig()
    const starts: { space: readonly string[]; title: string; brief: string }[] = []
    r.deps.conversation = () => (over.live ? { module: 'm', session: 's' } : null)
    r.deps.starter = {
      never: () => over.never ?? false,
      limits: () => over.limits ?? { atWork: 3, startsAnHour: 6 },
      start: async (ask) => {
        starts.push(ask)
        return over.refuse ? { ok: false, why: over.refuse } : { ok: true }
      },
    }
    expect(editRoutes(r.deps, { app: r.app.id, ...route }).ok).toBe(true)
    return { ...r, starts, app: r.store.app(r.app.id)! }
  }
  const lastDetail = (r: ReturnType<typeof rig>) => r.said.reports.at(-1)!.items[0]!.detail

  test('off by default: a route without start, and an app’s own target, start nothing', () => {
    const r = starting()
    editRoutes(r.deps, { app: r.app.id, kind: 'bug.runtime', start: false })
    deliver(r.deps, r.app, event())
    deliver(r.deps, r.app, event({ id: 'other', kind: 'agent.request', target: 'kehikot:Storefront/space/game/bugs?to=agents' }))
    expect(r.said.tells).toHaveLength(0)
    expect(r.starts).toHaveLength(0)
  })

  test('on, and nobody there: one start in the space, the event as data after how to see and fix it', async () => {
    const r = starting()
    const out = deliver(r.deps, r.app, event({ data: { route: '/game/level/3' } }))
    expect(r.starts).toHaveLength(1)
    expect(r.starts[0]!.space).toEqual(['game', 'bugs'])
    expect(r.starts[0]!.title).toBe('Storefront: TypeError in level 3')
    expect(r.starts[0]!.brief).toContain('open_address')
    expect(r.starts[0]!.brief).toContain('never edit the copy the person runs')
    expect(r.starts[0]!.brief).toContain('route: /game/level/3')
    expect((out.body as { notes: string[] }).notes).toContain(CONNECT_SAYS.starting('Storefront'))
    await Promise.resolve()
    expect(lastDetail(r)).toBe(CONNECT_SAYS.starting('Storefront'))
  })

  test('somebody is there: they are told, nothing is started', () => {
    const r = starting({ live: true })
    deliver(r.deps, r.app, event())
    expect(r.starts).toHaveLength(0)
    expect(r.said.tells).toHaveLength(1)
  })

  test('at most one start per item an hour, and the item says why', () => {
    const r = starting()
    deliver(r.deps, r.app, event({ id: 'a', group: 'g' }))
    r.now.at += CONNECT_LIMITS.RETELL_MS - 1
    deliver(r.deps, r.app, event({ id: 'b', group: 'g' }))
    expect(r.starts).toHaveLength(1)
  })

  test('the person’s rule never, and the limits, refuse in words on the item', () => {
    const never = starting({ never: true })
    deliver(never.deps, never.app, event())
    expect(never.starts).toHaveLength(0)
    expect(lastDetail(never)).toBe(CONNECT_SAYS.notStarted(CONNECT_SAYS.never))
    const full = starting({ limits: { atWork: 1, startsAnHour: 6 } })
    deliver(full.deps, full.app, event({ id: 'x', group: 'one' }))
    deliver(full.deps, full.app, event({ id: 'y', group: 'two' }))
    expect(full.starts).toHaveLength(1)
    expect(full.said.reports.at(-1)!.items.some((one) => one.detail === CONNECT_SAYS.notStarted(CONNECT_SAYS.overHour(1, 6)) || one.detail === CONNECT_SAYS.notStarted(CONNECT_SAYS.overAtWork(1, 1)))).toBe(true)
  })

  test('a start the agent module refuses is said on the item', async () => {
    const r = starting({ refuse: 'no agent is picked for this kehikko' })
    deliver(r.deps, r.app, event())
    await Promise.resolve()
    await Promise.resolve()
    expect(lastDetail(r)).toBe(CONNECT_SAYS.notStarted('no agent is picked for this kehikko'))
  })

  test('only the kind whose route says so starts one', () => {
    const r = starting()
    editRoutes(r.deps, { app: r.app.id, kind: '*', spaces: ['game'], to: ['agents'] })
    deliver(r.deps, r.app, event({ kind: 'deploy.done' }))
    expect(r.starts).toHaveLength(0)
    deliver(r.deps, r.app, event({ id: 'e2' }))
    expect(r.starts).toHaveLength(1)
  })
})

describe('an app whose start switch was on before routes', () => {
  /* A database as the host before routes left it: the switch, a column of its own. */
  const old = (and = '') =>
    rig(undefined, (db) => {
      db.exec('alter table connect_apps add column starts integer not null default 0')
      db.exec(`insert into connect_apps (id, name, token, projects, created, starts) values ('old', 'Old', 'x', '[1]', 1, 1), ('off', 'Off', 'y', '[1]', 1, 0); ${and}`)
    })

  test('is a * route that says only start, so each event still goes where it named, and starts one there', () => {
    const r = old()
    const starts: unknown[] = []
    r.deps.conversation = () => null
    r.deps.starter = {
      never: () => false,
      limits: () => ({ atWork: 9, startsAnHour: 9 }),
      start: async (ask) => {
        starts.push(ask.space)
        return { ok: true }
      },
    }
    expect(r.store.routes.of('old')).toEqual([{ kind: '*', project: 1, spaces: [], to: ['inbox'], start: true }])
    expect(r.store.routes.of('off')).toEqual([])
    const app = r.store.app('old')!
    const to = (id: string, space: string, deliveries: string) => (deliver(r.deps, app, event({ id, target: `kehikot:Storefront/space/${space}?to=${deliveries}` })).body as { space: string[] }).space
    expect(to('1', 'game/bugs', 'inbox,agents')).toEqual(['game', 'bugs'])
    expect(to('2', 'shop', 'agents')).toEqual(['shop'])
    expect(to('3', 'game', 'inbox')).toEqual(['game'])
    expect(starts).toEqual([['game', 'bugs'], ['shop']])
    expect((deliver(r.deps, app, event({ id: '4' })).body as { space: null }).space).toBeNull()
  })

  test('is carried once: a route the person takes away does not come back, and a * of theirs is kept', () => {
    const r = old()
    editRoutes(r.deps, { app: 'old', kind: '*', spaces: null })
    expect(new ConnectStore(r.db).routes.of('old')).toEqual([])
    editRoutes(r.deps, { app: 'old', kind: '*', spaces: ['shop'] })
    r.db.exec("update connect_apps set starts = 1 where id = 'old'")
    expect(new ConnectStore(r.db).routes.of('old')).toMatchObject([{ spaces: [['shop']], start: false }])
  })
})

describe('where a kind goes', () => {
  const placesOf = (r: ReturnType<typeof rig>) => r.said.reports.at(-1)!.items.map((one) => (one.place as { space?: string[] } | undefined)?.space ?? null)
  const set = (r: ReturnType<typeof rig>, edit: RouteEdit) => editRoutes(r.deps, { app: r.app.id, ...edit })

  test('the exact kind, then *, then the event’s own target, then Arrived', () => {
    const r = rig()
    const target = 'kehikot:Storefront/space/shop'
    const at = (id: string, kind: string, over = {}) => (deliver(r.deps, r.app, event({ id, kind, ...over })).body as { space: string[] | null }).space
    expect(at('1', 'bug.runtime')).toBeNull()
    expect(at('2', 'bug.runtime', { target })).toEqual(['shop'])
    set(r, { kind: '*', spaces: ['game'] })
    expect(at('3', 'bug.runtime', { target })).toEqual(['game'])
    set(r, { kind: 'bug.runtime', spaces: ['game/bugs'] })
    expect(at('4', 'bug.runtime', { target })).toEqual(['game', 'bugs'])
    expect(at('5', 'deploy.done')).toEqual(['game'])
    set(r, { kind: 'bug.runtime', spaces: null })
    expect(at('6', 'bug.runtime')).toEqual(['game'])
  })

  test('a route that names no space wins over *, and leaves the place to the event: its target, else Arrived', () => {
    const r = rig()
    set(r, { kind: '*', spaces: ['game'] })
    set(r, { kind: 'bug.runtime', spaces: [] })
    deliver(r.deps, r.app, event())
    expect(r.said.reports.at(-1)!.items[0]!.group).toBe(CONNECT_SAYS.unplaced)
    expect(deliver(r.deps, r.app, event({ id: 'e2', target: 'kehikot:Storefront/space/shop' })).body).toMatchObject({ space: ['shop'] })
  })

  test('several spaces: one item in each, counted and told apart, and the same id is still one event', () => {
    const r = rig()
    set(r, { kind: 'bug.runtime', spaces: ['game/bugs', 'shop'], to: ['inbox', 'agents'] })
    const out = deliver(r.deps, r.app, event({ group: 'g' }))
    expect(out.body).toMatchObject({ space: ['game', 'bugs'], spaces: [['game', 'bugs'], ['shop']], count: 1 })
    expect(deliver(r.deps, r.app, event({ group: 'g' })).body).toMatchObject({ duplicate: true })
    deliver(r.deps, r.app, event({ id: 'e2', group: 'g' }))
    expect(placesOf(r).map((one) => one!.join('/')).sort()).toEqual(['game/bugs', 'shop'])
    expect(r.said.reports.at(-1)!.items.every((one) => one.label.endsWith('×2'))).toBe(true)
    expect(r.said.tells).toHaveLength(2)
    expect(r.store.app(r.app.id)!.events).toBe(2)
  })

  test('a space that moves keeps its routes; one that is gone says so and the event arrives unplaced', () => {
    const r = rig()
    set(r, { kind: 'bug.runtime', spaces: ['game/bugs'] })
    r.deps.tree = () => [{ id: 'shop', children: [{ id: 'bugs', children: [] }] }]
    deliver(r.deps, r.app, event())
    expect(placesOf(r)).toEqual([['shop', 'bugs']])
    expect(shown(r.deps, r.app).rows.find((one) => one.kind === 'bug.runtime')!.route!.spaces).toEqual(['shop/bugs'])
    r.deps.tree = () => []
    deliver(r.deps, r.app, event({ id: 'e2' }))
    expect(r.said.reports.at(-1)!.items.some((one) => one.detail === CONNECT_SAYS.routeGone('bug.runtime', 'game/bugs'))).toBe(true)
  })

  test('a route changed within the hour: the same item moves, and the new space’s agents are told', () => {
    const r = rig()
    set(r, { kind: 'bug.runtime', spaces: ['game'], to: ['inbox', 'agents'] })
    deliver(r.deps, r.app, event({ group: 'g' }))
    set(r, { kind: 'bug.runtime', spaces: ['shop'] })
    deliver(r.deps, r.app, event({ id: 'e2', group: 'g' }))
    expect(placesOf(r)).toEqual([['shop']])
    expect(r.said.tells.map((one) => one.space)).toEqual([['game'], ['shop']])
    deliver(r.deps, r.app, event({ id: 'e3', group: 'g' }))
    expect(r.said.tells).toHaveLength(2)
  })

  test('an app given another home: a route’s spaces are not looked for in the wrong project', () => {
    const r = rig()
    set(r, { kind: 'bug.runtime', spaces: ['game/bugs'] })
    r.store.setProjects(r.app.id, [2])
    expect(deliver(r.deps, r.store.app(r.app.id)!, event()).body).toMatchObject({ project: 'Other', space: null })
  })

  test('agents only: a quiet line while somebody is there, one that needs the person when nobody is', () => {
    const r = rig()
    set(r, { kind: 'bug.runtime', spaces: ['game'], to: ['agents'] })
    let live: unknown[] = [{}]
    r.deps.conversation = () => (live.length ? { module: 'agent', session: 's' } : null)
    r.deps.starter = { never: () => false, limits: () => ({ atWork: 1, startsAnHour: 1 }), start: async () => ({ ok: true }) }
    deliver(r.deps, r.app, event())
    expect(r.said.reports.at(-1)!.items[0]!.state).toBe('done')
    live = []
    r.now.at += 1
    deliver(r.deps, r.app, event({ id: 'e2' }))
    expect(r.said.reports.at(-1)!.items[0]!.state).toBe('attention')
  })

  test('the one writer: no change writes nothing, what is left out stays, and what cannot be is refused in words', () => {
    const r = rig()
    expect(set(r, { kind: 'bug.runtime', spaces: ['game'], to: ['inbox', 'agents'], start: true })).toMatchObject({ ok: true, changed: true })
    expect(set(r, { kind: 'bug.runtime', spaces: ['game'] })).toMatchObject({ ok: true, changed: false })
    expect(set(r, { kind: 'bug.runtime', spaces: ['shop'] })).toMatchObject({ route: { spaces: [['shop']], to: ['inbox', 'agents'], start: true } })
    /* What no longer fits goes with what it needed. */
    expect(set(r, { kind: 'bug.runtime', to: ['inbox'] })).toMatchObject({ route: { start: false } })
    const before = r.store.routes.of(r.app.id)
    const bad: RouteEdit[] = [{ spaces: ['nowhere'] }, { spaces: ['shop/old'] }, { spaces: 'shop' }, { to: [] }, { to: ['email'] }, { start: true }, { start: 'yes' }, { spaces: ['/'], to: ['agents'] }, { kind: 'Bad Kind' }, { app: 'nobody' }]
    for (const edit of bad) {
      const done = set(r, { kind: 'bug.runtime', ...edit })
      expect([edit, done.ok]).toEqual([edit, false])
      if (!done.ok) expect(done.why).toEndWith('Nothing was changed.')
    }
    expect(r.store.routes.of(r.app.id)).toEqual(before)
  })

  test('the page’s rows: every kind said, sent or routed, then *; revoking takes the routes too', async () => {
    const r = rig()
    r.store.hello(r.app.id, { name: 'k', kinds: [{ kind: 'agent.request', summary: 'Ask an agent' }] })
    deliver(r.deps, r.app, event())
    const post = (body: unknown) => connectDesk(r.deps).route(new Request('http://127.0.0.1:4180/host/connect/routes', { method: 'POST', body: JSON.stringify(body) }), new URL('http://127.0.0.1:4180/host/connect/routes'))
    expect((await post({ app: r.app.id, kind: 'deploy.done', spaces: ['/'] }))!.status).toBe(200)
    expect((await post({ app: r.app.id, kind: 'deploy.done', spaces: ['x'] }))!.status).toBe(400)
    const page = shown(r.deps, r.store.app(r.app.id)!)
    expect(page.rows.map((one) => [one.kind, one.route?.spaces ?? null])).toEqual([['agent.request', null], ['bug.runtime', null], ['deploy.done', ['/']], ['*', null]])
    expect(page.rows[1]!.said).toStartWith('1 sent')
    expect(page.spaces.map((one) => one.path)).toEqual(['/', 'game', 'game/levels', 'game/bugs', 'shop'])
    r.store.revoke(r.app.id)
    expect(r.store.routes.of(r.app.id)).toEqual([])
  })

  test('agents: one conversation is told, the space’s own; nobody is told of a space nobody is in, and who comes is', () => {
    const r = rig()
    const live = new Map([['game', { module: 'agent', session: 'own' }]])
    r.deps.conversation = (_project, space) => live.get(space.join('/')) ?? null
    set(r, { kind: 'bug.runtime', spaces: ['game', 'shop'], to: ['agents'] })
    deliver(r.deps, r.app, event({ group: 'g' }))
    expect(r.said.tells.map((one) => one.to)).toEqual([{ module: 'agent', session: 'own' }])
    live.set('shop', { module: 'agent', session: 'came' })
    deliver(r.deps, r.app, event({ id: 'e2', group: 'g' }))
    expect(r.said.tells.map((one) => one.to.session)).toEqual(['own', 'came'])
  })

  test('an agent’s door: the same writer, never a key, and no start while the person’s rule is never', () => {
    const r = rig()
    let never = true
    r.deps.starter = { never: () => never, limits: () => ({ atWork: 1, startsAnHour: 1 }), start: async () => ({ ok: true }) }
    const door = connectDoor({ ...r.deps, address: () => '' })
    const ask = { app: r.app.id, kind: 'bug.runtime', spaces: ['game'], to: ['agents'], start: true }
    expect(door.route(ask)).toMatchObject({ ok: false })
    expect(r.store.routes.of(r.app.id)).toEqual([])
    never = false
    expect(door.route(ask)).toMatchObject({ ok: true, project: 'Storefront' })
    const said = JSON.stringify(door.list())
    const kept = r.db.query<{ token: string }, []>('select token from connect_apps').get()!.token
    expect(said).not.toContain(kept)
    expect(said).not.toContain(r.token)
  })
})
