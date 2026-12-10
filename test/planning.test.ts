import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { Plannings, aliveIn, type AskDone, type Conversation } from '../server/agents/orchestrator/planning.ts'
import { orchestratorDesk } from '../server/agents/orchestrator/routes.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { ORCHESTRATION_FROM } from '../server/messages/messageRoutes.ts'
import { retractUnshown } from '../server/messages/retract.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { PLANNING_WORDS, planningIn } from '../src/shared/planning.ts'
import type { Entry } from '../src/shared/inbox.ts'

/*
 * A Plan sub-spaces or Organize request in hand (`server/agents/orchestrator/planning.ts`): recorded from the press until
 * the space's conversation has proposed (its turn after reading the request ended), the person cancels it (taken back
 * while unread, its conversation told once read), or it fails. The same at Root and at every depth, for both kinds.
 */

let db: Database
let folder: string
let project: Project
let store: AgentMessages

beforeEach(() => {
  db = open(':memory:')
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'planning-')))
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = projectById(db, added.project.id)!
  store = new AgentMessages(db, () => Date.parse('2026-12-10T12:00:00Z'))
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const ONE: Conversation = { module: 'stand.one', session: 'c-one' }

/** The host's word to one session, as `hostSay` sends it. */
const hostLine = (to: Conversation, body: string): number => {
  const sent = store.send(project.id, { ...ORCHESTRATION_FROM, session: '', epic: null, parts: [], kehikko: null }, body, { session: to }, null, { kind: 'report', notice: true })
  if (!sent.ok) throw new Error(sent.why)
  return sent.id
}
const handOut = (to: Conversation) => store.deliver(project.id, { ...to, epic: null, kehikko: null }).messages

describe('taking back a host line nobody was handed', () => {
  test('unread: taken back, and the session is never handed it', () => {
    const id = hostLine(ONE, 'Plan the sub-spaces.')
    expect(store.shown(project.id, ONE, id)).toBe(false)
    expect(retractUnshown(db, project.id, id, ONE)).toBe(true)
    expect(store.one(project.id, id)).toBeNull()
    expect(handOut(ONE)).toEqual([])
  })

  test('handed already: kept as it was, and nothing is taken back', () => {
    const id = hostLine(ONE, 'Plan the sub-spaces.')
    expect(handOut(ONE).map((one) => one.id)).toEqual([id])
    expect(retractUnshown(db, project.id, id, ONE)).toBe(false)
    expect(store.one(project.id, id)).not.toBeNull()
  })

  test('only that line, only for that session: another session’s cursor does not count', () => {
    const id = hostLine(ONE, 'Plan the sub-spaces.')
    const other = hostLine({ module: 'stand.one', session: 'c-two' }, 'Something else.')
    handOut({ module: 'stand.one', session: 'c-two' })
    expect(retractUnshown(db, project.id, id, ONE)).toBe(true)
    expect(store.one(project.id, other)).not.toBeNull()
  })
})

/** Plannings over the real record of requests (`parent_events`) and stand-ins for the rest: what was said, taken back and changed. */
function rig(answer: AskDone) {
  const said: { to: Conversation; body: string }[] = []
  const retracted: number[] = []
  const changes: number[] = []
  const state = { shown: false, retract: true, live: [] as Conversation[], alive: true, sayFails: false }
  const planning = new Plannings({
    ask: async () => answer,
    store: new ParentStore(db, () => 1000),
    retract: (_p, id) => (retracted.push(id), state.retract),
    shown: () => state.shown,
    say: (_p, to, body) => (state.sayFails ? { ok: false, why: 'its module is not running.' } : (said.push({ to, body }), { ok: true, id: 99 })),
    liveIn: () => state.live,
    alive: () => state.alive,
    changed: (id) => void changes.push(id),
  })
  return { planning, said, retracted, changes, state }
}

const asked = (ids: string[], name: string): AskDone => ({ ok: true, said: 'Asked.', ids, name, to: ONE, message: 7 })

describe('a request in hand, the same at Root and at every depth', () => {
  for (const at of [
    { ids: [] as string[], name: 'Root' },
    { ids: ['auth'], name: 'Auth' },
    { ids: ['auth', 'login', 'errors'], name: 'Auth › Login › Errors' },
  ]) {
    const where = at.ids.join('/') || 'Root'

    test(`${where}: asked, it is in every view until the conversation’s turn after reading it ends`, async () => {
      const { planning, changes, state } = rig(asked(at.ids, at.name))
      expect((await planning.ask(project, at.ids, 'plan', null)).ok).toBe(true)
      expect(planning.of(project.id)).toEqual([{ space: at.ids, kind: 'plan', at: 1000 }])
      expect(planningIn(planning.of(project.id), at.ids)?.kind).toBe('plan')
      expect(changes).toEqual([project.id])
      /* A turn that ended before it was handed the line proposed nothing. */
      planning.turnEnded(project.id, ONE.module, ONE.session)
      expect(planning.of(project.id)).toHaveLength(1)
      /* Another conversation's turn is not its. */
      state.shown = true
      planning.turnEnded(project.id, ONE.module, 'c-other')
      expect(planning.of(project.id)).toHaveLength(1)
      planning.turnEnded(project.id, ONE.module, ONE.session)
      expect(planning.of(project.id)).toEqual([])
      expect(changes).toEqual([project.id, project.id])
    })

    test(`${where}: cancelled while unread, the line is taken back and nothing is said to it`, async () => {
      const { planning, said, retracted } = rig(asked(at.ids, at.name))
      await planning.ask(project, at.ids, 'organize', null)
      expect(planning.cancel(project.id, at.ids)).toEqual({ ok: true, said: PLANNING_WORDS.withdrawn(at.name) })
      expect(retracted).toEqual([7])
      expect(said).toEqual([])
      expect(planning.of(project.id)).toEqual([])
    })

    test(`${where}: cancelled once read, its conversation is told the person cancelled, in one host line`, async () => {
      const { planning, said, state } = rig(asked(at.ids, at.name))
      state.retract = false
      await planning.ask(project, at.ids, 'plan', null)
      expect(planning.cancel(project.id, at.ids)).toEqual({ ok: true, said: PLANNING_WORDS.toldCancelled(at.name) })
      expect(said).toEqual([{ to: ONE, body: PLANNING_WORDS.cancelledTold('plan', at.name) }])
      expect(said[0]!.body.startsWith('⟦Sub-spaces · cancelled⟧')).toBe(true)
    })
  }

  test('a conversation started for it: told on cancel when it is live in the space; proposed when its turn there ends', async () => {
    const started: AskDone = { ok: true, said: 'Started.', ids: ['ci'], name: 'CI', started: 'stand.one' }
    const { planning, said, state } = rig(started)
    await planning.ask(project, ['ci'], 'plan', 'wide')
    /* Not in the space yet: said so, honestly. */
    expect(planning.cancel(project.id, ['ci'])).toEqual({ ok: true, said: PLANNING_WORDS.notLive('CI') })
    await planning.ask(project, ['ci'], 'plan', 'wide')
    state.live = [ONE, { module: 'stand.two', session: 'c-x' }]
    expect(planning.cancel(project.id, ['ci'])).toEqual({ ok: true, said: PLANNING_WORDS.toldCancelled('CI') })
    expect(said).toEqual([{ to: ONE, body: PLANNING_WORDS.cancelledTold('plan', 'CI') }])
    await planning.ask(project, ['ci'], 'plan', 'wide')
    planning.turnEnded(project.id, 'stand.two', 'c-x')
    expect(planning.of(project.id)).toHaveLength(1)
    planning.turnEnded(project.id, ONE.module, ONE.session)
    expect(planning.of(project.id)).toEqual([])
  })

  test('fails: an ask that did not go keeps nothing; a request whose conversation left the Inbox is dropped', async () => {
    const refused = rig({ ok: false, why: 'No agent that can start work is on this kehikko.' })
    expect(await refused.planning.ask(project, ['ci'], 'plan', null)).toEqual({ ok: false, why: 'No agent that can start work is on this kehikko.' })
    expect(refused.planning.of(project.id)).toEqual([])
    expect(refused.changes).toEqual([])
    const { planning, state } = rig(asked(['auth'], 'Auth'))
    await planning.ask(project, ['auth'], 'plan', null)
    state.alive = false
    expect(planning.of(project.id)).toEqual([])
  })

  test('Cancel with nothing in hand, or for another space, is refused in words; a conversation that cannot be told is said', async () => {
    const { planning, state } = rig(asked(['auth'], 'Auth'))
    expect(planning.cancel(project.id, ['auth'])).toEqual({ ok: false, why: PLANNING_WORDS.nothing })
    await planning.ask(project, ['auth'], 'plan', null)
    expect(planning.cancel(project.id, ['ci'])).toEqual({ ok: false, why: PLANNING_WORDS.nothing })
    expect(planning.cancel(project.id, 'auth')).toEqual({ ok: false, why: PLANNING_WORDS.nothing })
    expect(planning.cancel(project.id + 1, ['auth'])).toEqual({ ok: false, why: PLANNING_WORDS.nothing })
    state.retract = false
    state.sayFails = true
    expect(planning.cancel(project.id, ['auth'])).toEqual({ ok: true, said: PLANNING_WORDS.notToldCancelled('its module is not running.') })
  })
})

describe('a restarted host: the request is in the record, not in memory', () => {
  /** A host over the same database: a new store and a new Plannings, the real message store and its taking back. */
  const host = (answer: () => AskDone) =>
    new Plannings({
      ask: async () => answer(),
      store: new ParentStore(db, () => 1000),
      retract: (p, id, to) => retractUnshown(db, p, id, to),
      shown: (p, to, id) => store.shown(p, to, id),
      say: (p, to, body) => {
        const id = hostLine(to, body)
        return { ok: true, id }
      },
      liveIn: () => [ONE],
      alive: () => true,
      changed: () => {},
    })
  const ask = (ids: string[], name: string) => (): AskDone => ({ ok: true, said: 'Asked.', ids, name, to: ONE, message: hostLine(ONE, `Plan the sub-spaces of ${name}.`) })

  for (const at of [
    { ids: [] as string[], name: 'Root' },
    { ids: ['auth', 'login'], name: 'Login' },
  ]) {
    test(`${at.name}: still in hand after a restart; cancelled there, the unread line is taken back`, async () => {
      await host(ask(at.ids, at.name)).ask(project, at.ids, 'plan', null)
      const after = host(() => ({ ok: false, why: 'unused' }))
      expect(after.of(project.id)).toEqual([{ space: at.ids, kind: 'plan', at: 1000 }])
      expect(after.cancel(project.id, at.ids)).toEqual({ ok: true, said: PLANNING_WORDS.withdrawn(at.name) })
      expect(handOut(ONE)).toEqual([])
      expect(host(() => ({ ok: false, why: 'unused' })).of(project.id)).toEqual([])
    })

    test(`${at.name}: read before the restart, its turn ending after it is the proposal`, async () => {
      await host(ask(at.ids, at.name)).ask(project, at.ids, 'organize', null)
      expect(handOut(ONE)).toHaveLength(1)
      const after = host(() => ({ ok: false, why: 'unused' }))
      expect(after.of(project.id)).toEqual([{ space: at.ids, kind: 'organize', at: 1000 }])
      after.turnEnded(project.id, ONE.module, ONE.session)
      expect(host(() => ({ ok: false, why: 'unused' })).of(project.id)).toEqual([])
    })
  }
})

test('the desk: Plan sub-spaces goes through it, every view carries what is in hand, and Cancel ends it', async () => {
  const { planning } = rig(asked(['auth'], 'Auth'))
  const empty = { settings: { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false }, never: false, parents: [] }
  const desk = orchestratorDesk({ db, orchestration: { view: () => empty } as unknown as Orchestration, planning })
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`http://127.0.0.1${path}`)
    const response = await desk.route(new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) }), url)
    return (await response!.json()) as { ok?: boolean; said?: string; why?: string; parents?: { planning?: unknown } }
  }
  const askedNow = await call('POST', '/host/orchestrator/ask', { project: project.id, space: ['auth'], kind: 'plan', kehikko: null })
  expect(askedNow).toMatchObject({ ok: true, said: 'Asked.', parents: { planning: [{ space: ['auth'], kind: 'plan', at: 1000 }] } })
  /* Another page, or this one after a reload, reads the same. */
  expect((await call('GET', `/host/orchestrator?project=${project.id}`)).parents?.planning).toEqual([{ space: ['auth'], kind: 'plan', at: 1000 }])
  expect(await call('POST', '/host/orchestrator/cancel', { project: project.id, space: ['auth'] })).toMatchObject({ ok: true, said: PLANNING_WORDS.withdrawn('Auth'), parents: { planning: [] } })
  expect(await call('POST', '/host/orchestrator/cancel', { project: project.id, space: ['auth'] })).toEqual({ ok: false, why: PLANNING_WORDS.nothing })
})

test('alive: an open entry of that module and session, even one the person has seen; a closed one is not', () => {
  const entry = (over: Partial<Entry>) => ({ id: 'e', module: 'stand.one', session: 'c-one', state: 'working', closed: null, ...over }) as unknown as Entry
  expect(aliveIn([entry({})], ONE)).toBe(true)
  expect(aliveIn([entry({ state: 'done', entered: 5, seen: 5 } as Partial<Entry>)], ONE)).toBe(true)
  expect(aliveIn([entry({ closed: 9 } as Partial<Entry>)], ONE)).toBe(false)
  expect(aliveIn([entry({ session: 'c-two' })], ONE)).toBe(false)
  expect(aliveIn([entry({ module: 'stand.two' })], ONE)).toBe(false)
  expect(aliveIn([], ONE)).toBe(false)
})
