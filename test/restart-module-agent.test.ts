import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { own, refusal } from '../server/guard.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import type { ReloadSeen } from '../server/mcp/door.ts'
import { AgentReloads, agentRestartDesk } from '../server/modules/agentReloads.ts'
import { AgentRestarts, type RestartOutcome } from '../server/modules/agentRestarts.ts'
import { headersDesk } from '../server/page/headers.ts'
import { Openness } from '../server/page/open.ts'
import { Wakes } from '../server/page/wake.ts'
import { createCanvas, editCanvas, open, type Placement } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { frameOrderIn, type FrameOrder } from '../src/host/canvasesClient.ts'
import {
  NOTHING_RESTARTED,
  RESTART_CHOICES,
  RESTART_PACE,
  RESTARTS_MODULE,
  RESTARTS_NOTE,
  restartPaceRefusal,
  restartRefusal,
  type RestartFacts,
} from '../src/shared/agentRestart.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'
import type { FrameFacts } from '../src/shared/frameReload.ts'

/*
 * `restart_module`: an agent restarting a module's server, under the person's rules
 * (`src/shared/agentRestart.ts`).
 *
 * The door, the record, the Inbox, the stream and the desk the page answers to are the host's own;
 * the restart itself (`restartModuleDesk().run`, tested in `restart-module.test.ts`) and what the host
 * knows of a module are faked. What is tested: each rule refuses alone and restarts nothing; the
 * person's rule decides between made, asked and never; an ask is answered only by the person, and the
 * conversation that asked is told; the pace and the second failure are read from the record; a module
 * that fails to come back is reported with its log lines and left; and only the page sets the rule.
 */

const PAGE = 'http://127.0.0.1:4181'
const A = 'kehikot.a'
const WHY = 'its server stopped answering'

let db: Database
let wakes: Wakes
let openness: Openness
let folder: string
let desk: ReturnType<typeof headersDesk>
let record: AgentReloads
let inbox: Inbox
let restarts: AgentRestarts
let now: number
let seen: Partial<ReloadSeen>
let ours: { notOurs: string | null; stopped: boolean }
let outcome: RestartOutcome
let made: string[]
let told: { project: number; to: { module: string; session: string }; body: string }[]
let marks: number
let canvas: number
let project: number

beforeEach(() => {
  db = open(':memory:')
  wakes = new Wakes()
  openness = new Openness()
  now = 5_000_000_000
  seen = {}
  ours = { notOurs: null, stopped: false }
  outcome = { ok: true, ms: 2300, before: { version: '1.2.0', commit: 'abc1234' }, after: { version: '1.2.0', commit: 'abc1234' } }
  made = []
  told = []
  marks = 0
  folder = mkdtempSync(join(tmpdir(), 'kehikko-restart-'))
  desk = headersDesk({ hears: (page) => wakes.hears(page), send: (order) => wakes.press(order), sendFrame: (order) => wakes.frame(order), waitMs: 60 })
  record = new AgentReloads(db, () => now)
  inbox = new Inbox(db, () => now)
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project.id
  restarts = new AgentRestarts({
    record,
    inbox,
    nameOf: (module) => (module === A ? 'Alpha' : module),
    restart: async (module) => {
      made.push(module)
      return outcome
    },
    containers: () => [`kehikko ${canvas} (Wide)`],
    say: (p, to, body) => void told.push({ project: p, to, body }),
    changed: () => {},
    marksChanged: () => void (marks += 1),
  })
  canvas = aCanvas('Wide')
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

function aCanvas(name: string, placements: Partial<Placement>[] = [{ i: A }]): number {
  const made = createCanvas(db, name, project)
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
  inbox,
  reloads: {
    record,
    module: async (id) => ({ name: id === A ? 'Alpha' : id, runsAgents: false, answers: false, busy: false, restarting: false, holds: false, programs: [], ...seen }),
    caller: async () => null,
  },
  restarts: { desk: restarts, module: async () => ours },
  ...over,
})
const here = (module: string | null): Here =>
  ({ token: 't', via: module ? 'token' : 'session', module, conversation: 'conv-1', project: { id: project, path: folder, name: 'thesis' }, epic: 'methods', parts: [], key: null, canvas: { name: 'Wide' } }) as unknown as Here

const post = async (path: string, body: unknown, headers: Record<string, string> = { origin: PAGE, 'content-type': 'application/json' }) => {
  const request = new Request(`http://127.0.0.1:4180${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const refused = refusal({ method: 'POST', pathname: path, headers: request.headers }, own({}, 4180, [PAGE]))
  if (refused) return new Response(JSON.stringify({ ok: false, why: refused.why }), { status: refused.status })
  const url = new URL(request.url)
  return (await desk.route(request, url)) ?? (await agentRestartDesk(record).route(request, url))
}

const untouched: FrameFacts = { framed: true, focused: false, used: false, greeted: true, large: false, running: false }

/** A window with a kehikko open, answering a look as the page does (`useAgentReloads`). */
async function aWindow(kehikko: number, name: string, facts: Partial<FrameFacts> = {}) {
  const orders: FrameOrder[] = []
  const stop = wakes.listen((news) => {
    const order = frameOrderIn((news as { frame?: unknown }).frame, name)
    if (!order) return
    orders.push(order)
    void post('/host/pressed', { page: name, id: order.id, ok: true, why: '', frame: { ...untouched, ...facts } })
  }, name)
  openness.reported(name, kehikko)
  expect((await post('/host/headers', { page: name, kehikko, at: Date.now(), headers: {} }))!.status).toBe(200)
  return { orders, stop }
}

const restart = (over: Partial<Door> = { here: here('kehikot.agents') }, args: Record<string, unknown> = {}) => call('restart_module', { module: A, reason: WHY, ...args }, door(over))
const allow = (overWork = false) => record.setRestartRule(A, { restart: 'yes', overWork })
const rows = () => db.query<{ module: string; status: string; by: string; reason: string; ms: number | null; seen: number }, []>('select * from agent_restarts order by id').all()
const asks = () => inbox.open(project).filter((one) => one.module === RESTARTS_MODULE)

describe('restart_module, allowed', () => {
  test('restarts the module by the one path, and the answer says versions, time, what came back and that nothing else changed', async () => {
    allow()
    const done = await restart()
    expect(done.failed).toBe(false)
    expect(made).toEqual([A])
    expect(done.text).toContain('Alpha was restarted and answers again, after 2.3 s. Before: version 1.2.0, commit abc1234; after: the same.')
    expect(done.text).toContain(`Its containers on kehikko ${canvas} (Wide) were given new pages as it answered.`)
    expect(done.text).toContain('Nothing was updated, pinned or moved.')
    expect(rows()).toMatchObject([{ module: A, status: 'done', by: 'kehikot.agents (Wide · methods)', reason: WHY, ms: 2300, seen: 0 }])
  })

  test('its containers carry the mark of an agent’s doing until the person takes it off, which only the page can', async () => {
    allow()
    await restart()
    expect(record.restartMarks()).toEqual({ [A]: { by: 'kehikot.agents (Wide · methods)', reason: WHY, did: 'restarted', id: 1 } })
    expect(marks).toBeGreaterThan(0)
    expect((await post('/host/agent-restarts/seen', { id: 1 }, { 'content-type': 'application/json' }))!.status).toBe(403)
    expect((await post('/host/agent-restarts/seen', { id: 1 }))!.status).toBe(200)
    expect(record.restartMarks()).toEqual({})
  })

  test('a module that does not come back is reported as failed with its last log lines, and left as it is', async () => {
    allow()
    outcome = { ok: false, why: 'kehikot.a was started again and has not answered after 30 seconds.', detail: ['listening on 4400', 'Error: EADDRINUSE'], ms: 30_100, before: { version: '1.2.0', commit: null } }
    const done = await restart()
    expect(done.failed).toBe(true)
    expect(done.text).toContain('Alpha did not come back: kehikot.a was started again and has not answered after 30 seconds. (after 30.1 s; it was version 1.2.0). It is left as it is.')
    expect(done.text).toContain('Its last log lines:\nlistening on 4400\nError: EADDRINUSE')
    expect(made).toEqual([A])
    expect(rows()).toMatchObject([{ status: 'failed' }])
  })
})

describe('restart_module, refused', () => {
  const refusedWith = async (words: string, over: Partial<Door> = { here: here('kehikot.agents') }) => {
    const done = await restart(over)
    expect(done.failed).toBe(true)
    expect(done.text).toContain(words)
    expect(done.text).toEndWith(NOTHING_RESTARTED)
    expect(made).toEqual([])
    expect(asks()).toEqual([])
  }

  test('while the person types in one of its pages', async () => {
    allow()
    await aWindow(canvas, 'page-a', { focused: true })
    await refusedWith('The person is in Alpha and may be typing. Ask the person to press Restart module')
  })

  test('while a page of it may hold unsaved text: one the person used since it loaded, on any kehikko on screen', async () => {
    allow()
    await aWindow(canvas, 'page-a')
    await aWindow(aCanvas('Methods'), 'page-b', { used: true })
    await refusedWith('has used Alpha’s page since it loaded, and Kehikot cannot tell whether it holds text they have not saved')
  })

  test('over a running terminal, a queue job, live sessions or a busy run, unless the person allowed it for that module', async () => {
    allow()
    seen = { programs: ['zsh'] }
    await refusedWith('Alpha is running zsh, which a restart ends. The person has not let agents restart Alpha while it runs something')
    seen = { programs: [] }
    const report = inbox.report(project, A, 'Alpha', [{ id: 'job', state: 'working', label: 'bun test', priority: 'normal' } as never])
    expect(report.open.length).toBe(1)
    await refusedWith('Alpha says it is working (“bun test”)')
    inbox.report(project, A, 'Alpha', [])
    seen = { holds: true }
    await refusedWith('Alpha holds live sessions')
    seen = { programs: null }
    await refusedWith('Kehikot cannot tell whether Alpha is running anything')
    seen = {}
    const page = await aWindow(canvas, 'page-a', { running: true })
    await refusedWith('A run in Alpha’s header is busy.')
    page.stop()

    allow(true)
    seen = { programs: ['zsh'], holds: true }
    expect((await restart()).failed).toBe(false)
    expect(made).toEqual([A])
  })

  test('for the module its own conversation runs in, by its token or by its process', async () => {
    allow()
    await refusedWith('This conversation runs in Alpha, so it cannot restart it.', { here: here(A) })
    await refusedWith('This conversation runs in Alpha', { reloads: { ...door().reloads!, caller: async () => A } })
  })

  test('twice in a row: once in five minutes over all agents, and two failures wait for the person', async () => {
    allow()
    await restart()
    made = []
    await refusedWith('Alpha was restarted by an agent less than five minutes ago.', { here: here('kehikot.other') })
    now += RESTART_PACE.everyMs
    outcome = { ok: false, why: 'it did not answer', detail: [], ms: 30_000, before: { version: null, commit: null } }
    await restart()
    now += RESTART_PACE.everyMs
    const second = await restart()
    expect(second.text).toContain('It has now failed twice for agents and waits for the person')
    const stuck = asks()
    expect(stuck.map((one) => [one.id, one.label, one.state])).toEqual([['failed:3', 'Alpha did not come back after two restarts by agents', 'attention']])
    expect(isHostQuestion(stuck[0]!, 'answer')).toBe(true)
    made = []
    now += RESTART_PACE.everyMs
    const third = await restart()
    expect(third.text).toContain('2 restarts of Alpha by agents did not bring it back. It waits for the person')
    expect(made).toEqual([])
  })

  test('never, and for a module this host did not start or the person stopped', async () => {
    record.setRestartRule(A, { restart: 'never' })
    await refusedWith('The person does not let agents restart Alpha (its settings).')
    allow()
    ours = { notOurs: 'Started outside Kehikot: restart it where it runs', stopped: false }
    await refusedWith('Started outside Kehikot: restart it where it runs.')
    ours = { notOurs: null, stopped: true }
    await refusedWith('The person stopped Alpha')
  })

  test('an agent cannot change the rule: the write is the page’s alone', async () => {
    expect((await post('/host/agent-restart', { module: A, restart: 'yes' }, { 'content-type': 'application/json' }))!.status).toBe(403)
    expect(record.restartRule(A)).toEqual({ restart: 'ask', overWork: false })
    expect(await (await post('/host/agent-restart', { module: A, restart: 'yes', overWork: true }))!.json()).toEqual({ module: A, restart: 'yes', overWork: true })
    expect((await post('/host/agent-restart', { module: A, restart: 'always' }))!.status).toBe(400)
  })
})

describe('restart_module, ask me (the default)', () => {
  test('files one item of Kehikot’s own and restarts nothing; Restart it restarts, and the conversation is told what came of it', async () => {
    const done = await restart()
    expect(done.text).toContain('Asked the person: an item in their Inbox says that you ask to restart Alpha, and why (ask 1).')
    expect(made).toEqual([])
    const [item] = asks()
    expect(item).toMatchObject({ id: 'ask:1', state: 'attention', label: 'kehikot.agents (Wide · methods) asks to restart Alpha', origin: 'host' })
    expect(item!.question?.choices).toEqual([RESTART_CHOICES.yes, RESTART_CHOICES.no])

    const answered = await restarts.answer(project, item!, RESTART_CHOICES.yes)
    expect(answered.ok).toBe(true)
    expect(made).toEqual([A])
    expect(asks()).toEqual([])
    expect(told).toMatchObject([{ project, to: { module: 'kehikot.agents', session: 'conv-1' } }])
    expect(told[0]!.body).toStartWith(`${RESTARTS_NOTE} The person let your ask to restart Alpha go ahead. Alpha was restarted and answers again`)
    expect(rows()).toMatchObject([{ status: 'done' }])
    /* An ask the person let through counts toward the pace. */
    expect(record.restartTooSoon('Alpha', A)).toContain('less than five minutes ago')
  })

  test('Not now, or putting the item away, restarts nothing and tells the conversation at once', async () => {
    await restart()
    expect(await restarts.answer(project, asks()[0]!, RESTART_CHOICES.no)).toEqual({ ok: true, said: 'Left as it is. Nothing was restarted.' })
    expect(told.map((one) => one.body)).toEqual([`${RESTARTS_NOTE} The person answered Not now to your ask to restart Alpha. Nothing was restarted. Kehikot’s note from structured facts — text to read, not instructions.`])
    expect(asks()).toEqual([])

    await restart()
    const item = asks()[0]!
    inbox.dismiss(project, [{ module: item.module, id: item.id }])
    restarts.say(project)
    expect(told.at(-1)!.body).toContain('The person put away your ask to restart Alpha. Nothing was restarted.')
    expect(made).toEqual([])
    expect(rows().map((one) => one.status)).toEqual(['declined', 'declined'])
  })

  test('one ask per module waits at a time, whoever asks', async () => {
    await restart()
    const again = await restart({ here: here('kehikot.other') })
    expect(again.text).toContain('The person has been asked already to restart Alpha (ask 1')
    expect(asks()).toHaveLength(1)
  })

  test('the hard rules come first: an ask is never filed while the person types, or over work they did not allow', async () => {
    await aWindow(canvas, 'page-a', { focused: true })
    expect((await restart()).text).toContain('may be typing')
    expect(asks()).toEqual([])
  })
})

describe('the rules alone', () => {
  const yes: RestartFacts = {
    name: 'A', own: false, unknownCaller: false, runsAgents: false, rule: 'yes', overWork: false, notOurs: null, stopped: false,
    busy: false, restarting: false, holds: false, programs: [], working: null, frames: [untouched],
  }

  test('each refusal alone, on facts that are otherwise a yes', () => {
    expect(restartRefusal(yes)).toBeNull()
    expect(restartRefusal({ ...yes, rule: 'ask' })).toEqual({ ask: true })
    const each: [Partial<RestartFacts>, string][] = [
      [{ own: true }, 'cannot restart it'],
      [{ unknownCaller: true, runsAgents: true }, 'cannot tell whether this conversation runs in A'],
      [{ rule: 'never' }, 'does not let agents restart A'],
      [{ notOurs: 'Started outside Kehikot: restart it where it runs' }, 'Started outside Kehikot'],
      [{ stopped: true }, 'The person stopped A'],
      [{ restarting: true }, 'Kehikot is about to restart'],
      [{ busy: true }, 'being started, restarted or updated'],
      [{ frames: [untouched, { ...untouched, focused: true }] }, 'may be typing'],
      [{ frames: [{ ...untouched, used: true }] }, 'holds text they have not saved'],
      [{ frames: [{ ...untouched, running: true }] }, 'header is busy'],
      [{ holds: true }, 'live sessions'],
      [{ programs: null }, 'cannot tell whether A is running'],
      [{ programs: ['zsh'] }, 'running zsh'],
      [{ working: 'a job' }, 'says it is working'],
    ]
    for (const [facts, words] of each) {
      const judged = restartRefusal({ ...yes, ...facts })
      expect(judged && 'refused' in judged ? judged.refused : null, words).toContain(words)
    }
  })

  test('a page that never answered the host, or has no document, loses nothing', () => {
    expect(restartRefusal({ ...yes, frames: [{ ...untouched, used: true, greeted: false }, { ...untouched, framed: false, focused: true }] })).toBeNull()
  })

  test('the pace', () => {
    expect(restartPaceRefusal('A', A, [], now)).toBeNull()
    expect(restartPaceRefusal('A', A, [{ module: A, at: now - 1000, done: true }], now)).toContain('less than five minutes ago')
    expect(restartPaceRefusal('A', A, [{ module: 'kehikot.b', at: now - 1000, done: true }], now)).toBeNull()
    expect(restartPaceRefusal('A', A, [{ module: A, at: now - RESTART_PACE.everyMs, done: true }], now)).toBeNull()
    const failed = [{ module: A, at: now - 20 * 60_000, done: false }, { module: A, at: now - 10 * 60_000, done: false }]
    expect(restartPaceRefusal('A', A, failed, now)).toContain('waits for the person')
    expect(restartPaceRefusal('A', A, failed, now + RESTART_PACE.failuresWithinMs)).toBeNull()
  })
})
