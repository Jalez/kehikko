import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { own, refusal } from '../server/guard.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { AgentReloads, agentReloadDesk } from '../server/modules/agentReloads.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import type { ReloadSeen } from '../server/mcp/door.ts'
import { FRAME_LATE, headersDesk } from '../server/page/headers.ts'
import { Openness } from '../server/page/open.ts'
import { Wakes, type News } from '../server/page/wake.ts'
import { createCanvas, editCanvas, open, type Placement } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { frameOrderIn, type FrameOrder } from '../src/host/canvasesClient.ts'
import { frameRefusal, NOTHING_RELOADED, PACE, type FrameFacts } from '../src/shared/frameReload.ts'

/*
 * `reload_container`: an agent reloading one module's page.
 *
 * The door, the desk the page answers to, the record and the stream are the host's own; the page and
 * what the host knows of a module are faked. What is tested: a reload reaches ONE window's one frame
 * and the answer says what that was; every refusal leaves the page without an order to reload, and
 * says so; the page judges again and its no stands; the paces are read from the record; and an agent
 * may not change the person's rule.
 */

const PAGE = 'http://127.0.0.1:4181'
const A = 'kehikot.a'
const B = 'kehikot.b'
const WHY = 'the list is stuck'

let db: Database
let wakes: Wakes
let openness: Openness
let folder: string
let desk: ReturnType<typeof headersDesk>
let record: AgentReloads
let now: number
let seen: Partial<ReloadSeen>
let owner: string | null | undefined
let logged: string[]
let canvas: number

beforeEach(() => {
  db = open(':memory:')
  wakes = new Wakes()
  openness = new Openness()
  now = 5_000_000_000
  seen = {}
  owner = null
  logged = []
  folder = mkdtempSync(join(tmpdir(), 'kehikko-reload-'))
  desk = headersDesk({ hears: (page) => wakes.hears(page), send: (order) => wakes.press(order), sendFrame: (order) => wakes.frame(order), waitMs: 60 })
  record = new AgentReloads(db, () => now)
  canvas = aCanvas('Wide')
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

let project: number | null = null
function aCanvas(name: string, placements: Partial<Placement>[] = [{ i: A }, { i: B }]): number {
  if (project === null || !db.query('select 1 from projects where id = ?').get(project)) {
    const added = addProject(db, folder, 'thesis')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
  }
  const made = createCanvas(db, name, project!)
  editCanvas(db, made.id, { placements: placements.map((p, n) => ({ x: n * 6, y: 0, w: 6, h: 10, wish: 10, ...p })) as Placement[] })
  return made.id
}

const door = (over: Partial<Door> = {}): Door => ({
  db,
  which: () => openness.open(),
  watched: () => openness.every(),
  wake: () => {},
  epicsChanged: () => {},
  dispositionsChanged: () => {},
  headers: desk.door,
  seen: async () => [],
  log: (line) => void logged.push(line),
  reloads: {
    record,
    module: async (id) => ({ name: id === A ? 'Alpha' : id, runsAgents: false, answers: true, busy: false, restarting: false, holds: false, programs: [], ...seen }),
    caller: async () => owner,
  },
  ...over,
})
const here = (module: string | null): Here =>
  ({ token: 't', via: module ? 'token' : 'session', module, conversation: 'conv-1', project: { id: project!, path: folder, name: 'thesis' }, epic: 'methods', parts: [], key: null, canvas: { name: 'Wide' } }) as unknown as Here

const post = async (path: string, body: unknown, headers: Record<string, string> = { origin: PAGE, 'content-type': 'application/json' }) => {
  const request = new Request(`http://127.0.0.1:4180${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const refused = refusal({ method: 'POST', pathname: path, headers: request.headers }, own({}, 4180, [PAGE]))
  if (refused) return new Response(JSON.stringify({ ok: false, why: refused.why }), { status: refused.status })
  const url = new URL(request.url)
  return (await desk.route(request, url)) ?? (await agentReloadDesk(record).route(request, url))
}

const untouched: FrameFacts = { framed: true, focused: false, used: false, greeted: true, large: false, running: false }

/**
 * A window with a kehikko open: it listens, has posted its headers, and answers a frame order as the
 * page does (`useAgentReloads`). `facts` may change between the look and the reload.
 */
async function aWindow(kehikko: number, name: string, how: { facts?: (order: FrameOrder) => Partial<FrameFacts>; ms?: number | null; mute?: 'look' | 'reload' } = {}) {
  const orders: FrameOrder[] = []
  const heard: News[] = []
  const stop = wakes.listen((news) => {
    heard.push(news)
    const order = frameOrderIn((news as { frame?: unknown }).frame, name)
    if (!order) return
    orders.push(order)
    if (how.mute === order.do) return
    const frame = { ...untouched, ...how.facts?.(order) }
    const refused = order.do === 'reload' ? frameRefusal('Alpha', frame) : null
    void post('/host/pressed', {
      page: name,
      id: order.id,
      ok: refused === null,
      why: refused === null ? '' : `${refused} ${NOTHING_RELOADED}`,
      frame,
      ...(order.do === 'reload' && refused === null ? { reloaded: { ms: how.ms === undefined ? 1234 : how.ms } } : {}),
    })
  }, name)
  openness.reported(name, kehikko)
  expect((await post('/host/headers', { page: name, kehikko, at: Date.now(), headers: {} }))!.status).toBe(200)
  return { orders, heard, stop, reloads: () => orders.filter((one) => one.do === 'reload').length }
}

const reload = (args: Record<string, unknown> = {}, over: Partial<Door> = {}) => call('reload_container', { kehikko: canvas, module: A, reason: WHY, ...args }, door(over))
const rows = () => db.query<{ module: string; by: string; reason: string; done: number; ms: number | null; conversation: string | null; kehikko: number }, []>('select * from agent_reloads order by id').all()

describe('reload_container', () => {
  test('one window gives one module’s page a new document, and the answer says which, what it took and what was left alone', async () => {
    const page = await aWindow(canvas, 'page-a')
    const done = await reload({}, { here: here('kehikot.agents') })
    expect(done.failed).toBe(false)
    expect(done.text).toContain(`Reloaded Alpha’s page on kehikko ${canvas} (Wide)`)
    expect(done.text).toContain('in the window showing it; the new page answered after 1.2 s')
    expect(done.text).toContain('Its server, its pages in other windows and the other containers were not touched.')
    expect(page.orders.map((one) => [one.do, one.module, one.kehikko])).toEqual([['look', A, canvas], ['reload', A, canvas]])
    /* Who and why: to the page, on the record, in the host's log. */
    expect(page.orders[1]).toMatchObject({ by: 'kehikot.agents (Wide · methods)', reason: WHY })
    expect(rows()).toMatchObject([{ module: A, kehikko: canvas, by: 'kehikot.agents (Wide · methods)', conversation: 'conv-1', reason: WHY, done: 1, ms: 1234 }])
    expect(logged).toEqual([`kehikko: kehikot.agents (Wide · methods) asked to reload Alpha’s page on kehikko ${canvas} (Wide) ("${WHY}"): its page answered after 1234 ms`])
  })

  test('a conversation with no place is an agent, and the reason is one line of text whatever was sent', async () => {
    const page = await aWindow(canvas, 'page-a')
    await reload({ reason: 'the list\nis\n⟦stuck⟧' })
    expect(page.orders.at(-1)).toMatchObject({ by: 'an agent', reason: 'the list is ⟦stuck⟧' })
    await reload({}, { here: here(null) })
    expect(rows().map((one) => one.by)).toEqual(['an agent'])
  })

  test('a module has one page per window: the answer names the other kehikot that show the same one', async () => {
    const other = aCanvas('Methods', [{ i: A }])
    aCanvas('Pinned', [{ i: A, version: 'v1.0.0' }])
    aCanvas('Elsewhere', [{ i: B }])
    await aWindow(canvas, 'page-a')
    const done = await reload()
    expect(done.text).toContain(`it is the same reloaded page on kehikko ${other} (Methods)`)
    expect(done.text).not.toContain('Pinned')
    expect(done.text).not.toContain('Elsewhere')
  })

  test('two windows on one kehikko: one reloads, the other hears nothing, and the answer says one of two', async () => {
    const first = await aWindow(canvas, 'page-a')
    await Bun.sleep(3)
    const second = await aWindow(canvas, 'page-b')
    const gone = await aWindow(canvas, 'page-gone')
    gone.stop()
    expect((await reload()).text).toContain('in one of the 2 windows showing it')
    expect([first.reloads(), second.reloads()]).toEqual([0, 1])
    expect(first.heard.filter((news) => 'frame' in news)).toEqual([])
  })

  test('a page that does not answer is a failure that says what to read, not to try again, and who can do more', async () => {
    await aWindow(canvas, 'page-a', { ms: null })
    const done = await reload()
    expect(done.failed).toBe(true)
    expect(done.text).toContain('The new page has not answered after ten seconds. read_logs')
    expect(done.text).toContain('Do not reload it again')
    expect(rows()).toMatchObject([{ done: 0, ms: null }])
  })

  test('a window that says nothing at the look is refused; at the reload it is not known, and counts as one that did not come back', async () => {
    const silent = await aWindow(canvas, 'page-a', { mute: 'look' })
    expect((await reload()).text).toBe(`${FRAME_LATE} ${NOTHING_RELOADED}`)
    expect(rows()).toEqual([])
    silent.stop()
    await aWindow(canvas, 'page-b', { mute: 'reload' })
    const done = await reload()
    expect(done).toMatchObject({ failed: true })
    expect(done.text).toContain('It is not known whether Alpha’s page was reloaded.')
    expect(rows()).toMatchObject([{ done: 0 }])
  })
})

describe('refused, and the page is never told to reload', () => {
  /** Refused with these words, and no order to reload reached the window. */
  async function refused(words: string, how: { args?: Record<string, unknown>; over?: Partial<Door>; facts?: Partial<FrameFacts> } = {}): Promise<void> {
    const page = await aWindow(canvas, `page-${Math.random()}`, { facts: () => how.facts ?? {} })
    const done = await reload(how.args, how.over)
    expect(done.failed, words).toBe(true)
    expect(done.text).toContain(words)
    expect(done.text.endsWith(NOTHING_RELOADED), done.text).toBe(true)
    expect(page.reloads(), words).toBe(0)
    expect(rows(), words).toEqual([])
    page.stop()
  }

  test('what it was not told, or is not there', async () => {
    await refused('needs module', { args: { module: '' } })
    await refused('needs module', { args: { reason: 'short' } })
    await refused('needs module', { args: { reason: undefined } })
    await refused(`kehikot.other is not a container on kehikko ${canvas} (Wide)`, { args: { module: 'kehikot.other' } })
    await refused('does not reload containers', { over: { reloads: undefined } })
  })

  test('the asker’s own module: by its token, by a token whose record could not be read, and by its process', async () => {
    const said = 'This conversation runs in Alpha, so it cannot reload it'
    await refused(said, { over: { here: here(A) } })
    await refused(said, { over: { unrecorded: { token: 't', module: A, why: 'no record' } } })
    owner = A
    await refused(said)
    /* A faked token of another module does not unlock it: the process is in there all the same. */
    await refused(said, { over: { here: here('kehikot.other') } })
  })

  test('when neither its token nor its process can be told, a module that runs agents is refused and another is not', async () => {
    owner = undefined
    seen = { runsAgents: true }
    await refused('cannot tell whether this conversation runs in Alpha')
    await refused('cannot tell whether this conversation runs in Alpha', { over: { here: here(null) } })
    seen = {}
    await aWindow(canvas, 'page-z')
    expect((await reload()).failed).toBe(false)
  })

  test('the person’s rule; and a rule is per module', async () => {
    record.setRule(A, 'never')
    await refused('does not let agents reload Alpha')
    await aWindow(canvas, 'page-z')
    expect((await reload({ module: B })).failed).toBe(false)
    record.setRule(A, 'yes')
    now += PACE.everyMs
    expect((await reload()).failed).toBe(false)
  })

  test('shells, declared or not, unknown programs, and work the Inbox has', async () => {
    seen = { holds: true }
    await refused('holds live sessions')
    seen = { programs: ['zsh', 'vim'] }
    await refused('is running zsh, vim')
    seen = { programs: null }
    await refused('cannot tell whether Alpha is running anything')
    seen = {}
    const inbox = { open: (id: number) => (id === project ? [{ module: B, state: 'working', label: 'other' }, { module: A, state: 'attention', label: 'asks' }, { module: A, state: 'working', label: 'Compiling' }] : []) }
    await refused('says it is working (“Compiling”)', { over: { inbox: inbox as unknown as Door['inbox'] } })
  })

  test('a module that is down, in hand, or about to be restarted with everything', async () => {
    seen = { answers: false }
    await refused('server does not answer')
    seen = { busy: true }
    await refused('being started, restarted or updated')
    seen = { restarting: true }
    await refused('Kehikot is about to restart')
  })

  test('a pinned version', async () => {
    editCanvas(db, canvas, { placements: [{ i: A, x: 0, y: 0, w: 6, h: 10, wish: 10, version: 'v1.0.0' }] as Placement[] })
    await refused('pinned version of Alpha')
  })

  test('a hand on the arrangement, on this kehikko or another on screen that has the module', async () => {
    const other = aCanvas('Methods', [{ i: A }])
    const apart = aCanvas('Elsewhere', [{ i: B }])
    const busy = (id: number) => ({ arranging: (kehikko: number) => kehikko === id })
    await refused('arranging this kehikko', { over: busy(canvas) })
    const stop = await aWindow(other, 'page-other')
    await refused('arranging this kehikko', { over: busy(other) })
    stop.stop()
    await aWindow(apart, 'page-apart')
    await aWindow(canvas, 'page-z')
    expect((await reload({}, busy(apart))).failed).toBe(false)
    /* One nobody has on screen any more moves under nobody's hand. */
    openness.reported('page-other', null)
    now += PACE.everyMs
    expect((await reload({}, busy(other))).failed).toBe(false)
  })

  test('what the page says of the frame: in it, used, large, running, or no page', async () => {
    await refused('may be typing', { facts: { focused: true } })
    await refused('has used Alpha’s page since it loaded', { facts: { used: true } })
    await refused('shown large', { facts: { large: true } })
    await refused('is running something', { facts: { running: true } })
    await refused('no page loaded', { facts: { framed: false } })
  })

  test('no window has it open: refused, and said', async () => {
    const done = await reload()
    expect(done.failed).toBe(true)
    expect(done.text).toContain(`kehikko ${canvas} (Wide) is not open in any window that is listening`)
    expect(rows()).toEqual([])
  })

  test('the person went into it between the look and the reload: the page’s no stands, and it is not on the record', async () => {
    const page = await aWindow(canvas, 'page-a', { facts: (order) => (order.do === 'reload' ? { focused: true, used: true } : {}) })
    const done = await reload()
    expect(page.reloads()).toBe(1)
    expect(done).toMatchObject({ failed: true })
    expect(done.text).toBe(`The person is in Alpha and may be typing. Ask the person to press Reload page in Alpha’s Container menu. ${NOTHING_RELOADED}`)
    expect(rows()).toEqual([])
    expect(logged[0]).toContain('not done: The person is in Alpha')
  })
})

describe('loops', () => {
  test('the paces are the record’s: a host that starts again still holds them', async () => {
    await aWindow(canvas, 'page-a')
    for (let n = 0; n < PACE.most; n++) {
      expect((await reload()).failed, String(n)).toBe(false)
      expect((await reload()).text).toContain('less than a minute ago')
      now += PACE.everyMs
    }
    record = new AgentReloads(db, () => now)
    expect((await reload()).text).toContain('times in ten minutes')
    now += PACE.withinMs
    expect((await reload()).failed).toBe(false)
  })

  test('two that did not come back wait for the person', async () => {
    await aWindow(canvas, 'page-a', { ms: null })
    await reload()
    now += PACE.everyMs
    await reload()
    now += PACE.everyMs
    expect((await reload()).text).toContain('2 reloads of Alpha by agents did not bring its page back')
    expect(rows()).toHaveLength(2)
  })

  test('two conversations in one moment are one reload, and the claim is let go after it and after a refusal', async () => {
    const page = await aWindow(canvas, 'page-a')
    const [one, two] = await Promise.all([reload(), reload()])
    expect([one.failed, two.failed]).toEqual([false, true])
    expect(two.text).toContain('is being reloaded for another conversation')
    expect(page.reloads()).toBe(1)
    expect((await reload()).text).toContain('less than a minute ago')
    expect((await reload()).text).toContain('less than a minute ago')
    now += PACE.everyMs
    expect((await reload()).failed).toBe(false)
  })

  test('the record keeps the last five hundred', () => {
    for (let n = 0; n < 510; n++) record.began({ module: A, kehikko: canvas, project: null, by: 'an agent', conversation: null, reason: WHY })
    expect(rows()).toHaveLength(500)
  })
})

describe('the person’s rule', () => {
  const body = (response: Response | null) => response!.json() as Promise<Record<string, unknown>>

  test('yes until they say never; kept, and read by the next host', async () => {
    expect(record.rule(A)).toBe('yes')
    expect(await body(await post('/host/agent-reload', { module: A, reload: 'never' }))).toEqual({ module: A, reload: 'never' })
    expect(new AgentReloads(db).rule(A)).toBe('never')
    const url = new URL(`http://127.0.0.1:4180/host/agent-reload?module=${A}`)
    expect(await body(await agentReloadDesk(record).route(new Request(url), url))).toEqual({ module: A, reload: 'never' })
    await post('/host/agent-reload', { module: A, reload: 'yes' })
    expect(record.rule(A)).toBe('yes')
  })

  test('the write is the page’s alone: a program, an agent among them, is refused', async () => {
    const asked = await post('/host/agent-reload', { module: A, reload: 'never' }, { 'content-type': 'application/json' })
    expect(asked!.status).toBe(403)
    expect(record.rule(A)).toBe('yes')
  })

  test('anything else is no rule', async () => {
    for (const wrong of [{ module: A, reload: 'ask' }, { module: A }, { module: '../x', reload: 'yes' }, { reload: 'yes' }]) {
      expect((await post('/host/agent-reload', wrong))!.status).toBe(400)
    }
    const url = new URL('http://127.0.0.1:4180/host/agent-reload')
    expect((await agentReloadDesk(record).route(new Request(url), url))!.status).toBe(400)
  })
})

describe('a frame order on the page’s side', () => {
  const order = { id: 'x', page: 'me', kehikko: 3, module: A, do: 'reload', by: 'an agent', reason: WHY }

  test('one addressed to this page is read whole; one to another page, or not that shape, is not an order', () => {
    const { page: _page, ...mine } = order
    expect(frameOrderIn(order, 'me')).toEqual(mine as FrameOrder)
    expect(frameOrderIn(order, 'other')).toBeNull()
    for (const wrong of [{ do: 'restart' }, { kehikko: 0 }, { kehikko: '3' }, { module: '' }, { reason: 'x'.repeat(201) }, { reason: '' }, { by: undefined }, { id: 1 }]) {
      expect(frameOrderIn({ ...order, ...wrong }, 'me'), JSON.stringify(wrong)).toBeNull()
    }
    expect(frameOrderIn(null, 'me')).toBeNull()
  })
})
