import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, editCanvas, open, type Placement } from '../server/projects/canvases.ts'
import { own, refusal } from '../server/guard.ts'
import { headersDesk } from '../server/page/headers.ts'
import { HELD_WHY, HOLD_MS, HeldOrders } from '../server/page/heldOrders.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { Openness, STALE_MS } from '../server/page/open.ts'
import { addProject } from '../server/projects/projects.ts'
import { Wakes, type News } from '../server/page/wake.ts'

describe('the orders kept for a resting page', () => {
  test('only for a page that said it rests; the latest of each kind; taken once, by its next stream', () => {
    let now = 1_000
    const held = new HeldOrders<string>(() => now)
    expect(held.hold('p', 'jump', 'first')).toBe(false)
    held.rest('p')
    expect(held.hold('p', 'jump', 'first')).toBe(true)
    expect(held.hold('p', 'jump', 'second')).toBe(true)
    expect(held.hold('p', 'press', 'a press')).toBe(true)
    expect(held.back('p').sort()).toEqual(['a press', 'second'])
    expect(held.back('p')).toEqual([])
    expect(held.resting('p')).toBe(false)
  })

  test('an order older than HOLD_MS is not handed over', () => {
    let now = 1_000
    const held = new HeldOrders<string>(() => now)
    held.rest('p')
    held.hold('p', 'jump', 'old')
    now += HOLD_MS + 1
    held.hold('p', 'press', 'fresh')
    expect(held.back('p')).toEqual(['fresh'])
  })

  test('a report that does not rest keeps no more orders, and leaves what was kept for the stream', () => {
    const held = new HeldOrders<string>()
    held.rest('p')
    held.hold('p', 'jump', 'kept')
    held.awake('p')
    expect(held.resting('p')).toBe(false)
    expect(held.hold('p', 'press', 'late')).toBe(false)
    expect(held.back('p')).toEqual(['kept'])
  })

  test('a resting mark is believed as long as a page report is, and no longer', () => {
    let now = 1_000
    const held = new HeldOrders<string>(() => now)
    held.rest('p')
    now += STALE_MS + 1
    expect(held.resting('p')).toBe(false)
    expect(held.hold('p', 'jump', 'x')).toBe(false)
  })
})

describe('Wakes, with a page that rests', () => {
  test('an order to a resting page is held, and goes down its next stream', () => {
    const wakes = new Wakes()
    const order = { id: 'o1', page: 'p', kehikko: 1, module: 'kehikot.notes', item: 'x' }
    expect(wakes.hears('p')).toBe(false)
    expect(wakes.press(order)).toBe(false)
    wakes.resting('p', true)
    expect(wakes.hears('p')).toBe(true)
    expect(wakes.press(order)).toBe('held')
    const heard: News[] = []
    const stop = wakes.listen((news) => heard.push(news), 'p')
    expect(heard).toEqual([{ press: order }])
    expect(wakes.press({ ...order, id: 'o2' })).toBe(true)
    stop()
  })
})

const URL_ = 'https://example.com/design'
const PAGE = 'http://127.0.0.1:4181'
const ORIGINS = [PAGE, 'http://localhost:4181']

let db: Database
let openness: Openness
let wakes: Wakes
let folder: string
let desk: ReturnType<typeof headersDesk>

const door = (): Door => ({
  db,
  which: () => openness.open(),
  watched: () => openness.every(),
  wake: () => {},
  epicsChanged: () => {},
  dispositionsChanged: () => {},
  headers: desk.door,
  seen: async () => [{ id: 'kehikot.browser', name: 'Browser', condition: 'ready' }],
})

beforeEach(() => {
  db = open(':memory:')
  openness = new Openness()
  wakes = new Wakes()
  folder = mkdtempSync(join(tmpdir(), 'kehikko-held-'))
  desk = headersDesk({ hears: (page) => wakes.hears(page), send: (order) => wakes.press(order), sendAddress: (order) => wakes.address(order), waitMs: 5_000 })
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const post = async (path: string, body: unknown) => {
  const headers = { origin: PAGE, 'content-type': 'application/json' }
  const request = new Request(`http://127.0.0.1:4180${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const refused = refusal({ method: 'POST', pathname: path, headers: request.headers }, own({}, 4180, ORIGINS))
  if (refused) return new Response(JSON.stringify({ ok: false, why: refused.why }), { status: refused.status })
  return desk.route(request, new URL(request.url))
}

describe('an agent’s order while the person’s window is hidden', () => {
  test('open_address is kept, said so at once, and shown when the window is back', async () => {
    const added = addProject(db, folder, 'a project')
    if (!added.ok) throw new Error(added.why)
    const made = createCanvas(db, 'the wire', added.project.id)
    editCanvas(db, made.id, { placements: [{ i: 'kehikot.browser', x: 0, y: 0, w: 6, h: 10, wish: 10 }] as Placement[] })

    /* The page had it open and posted its header, then was hidden and let go of its stream. */
    const before = wakes.listen(() => {}, 'page-a')
    openness.reported('page-a', made.id)
    expect((await post('/host/headers', { page: 'page-a', kehikko: made.id, at: Date.now(), headers: {} }))!.status).toBe(200)
    wakes.resting('page-a', true)
    before()

    const started = Date.now()
    const done = await call('open_address', { kehikko: made.id, url: URL_, title: 'Design' }, door())
    /* Not "not listening", and not a wait for an answer that cannot come. */
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(done.failed).toBe(false)
    expect(done.text).toBe(HELD_WHY)
    expect(desk.held.waiting).toBe(0)

    /* The window is back: its new stream gets the order. */
    const heard: News[] = []
    const stop = wakes.listen((news) => heard.push(news), 'page-a')
    const orders = heard.filter((news) => 'address' in news)
    expect(orders).toHaveLength(1)
    expect((orders[0] as { address: { url: string } }).address).toMatchObject({ url: URL_, title: 'Design', kehikko: made.id })
    stop()
  })
})

describe('the wiring', () => {
  const read = (path: string) => readFileSync(join(import.meta.dir, '..', path), 'utf8')

  test('the open route marks a resting page, and every tool says a held order as done', () => {
    const routes = read('server/page/hostRoutes.ts')
    expect(routes).toContain("const rests = body?.resting === true && kehikko !== null")
    expect(routes).toContain('wakes.resting(page, rests)')
    for (const tool of ['pressItem', 'openAddress', 'jump', 'jumpSettings', 'jumpInbox']) {
      expect(read(`server/mcp/tools/${tool}.ts`)).toMatch(/if \(came\.held\) return \{ text: /)
    }
    expect(read('server/mcp/tools/reloadContainer.ts')).toContain('if (looked.held) return')
  })
})
