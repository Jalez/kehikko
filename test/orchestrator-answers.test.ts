import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ActivityItem, type SpaceNode } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { OrchestratorQuestions } from '../server/agents/orchestrator/questions.ts'
import { OrchestratorStore } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher } from '../server/agents/orchestrator/watch.ts'
import { repliesOf } from '../server/agents/orchestrator/wiring.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces } from '../server/messages/doorPlaces.ts'
import { ORCHESTRATION_FROM } from '../server/messages/messageRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { askedOf, needsPerson, type Entry } from '../src/shared/inbox.ts'
import { QUESTION_SAYS, questionForOrchestrator, type QuestionWaits } from '../src/shared/orchestrator.ts'

/**
 * Questions meant for the person, answered by the project orchestrator (host slice H3): only while the person lets
 * it; never a program's permission request, never what a module cannot say it waits for; its answer goes as its own
 * message, never as the person's; the Inbox says "answered by the orchestrator"; the log says an answer cannot be
 * taken back. Scratch database, stand-in modules, a fake clock.
 */

const ORCH = 'stand.orch'
const ASKER = 'stand.asker'
const TREE: SpaceNode[] = [
  { id: 'orch', name: 'Project orchestrator', children: [] },
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] },
]

let folder: string
let db: Database
let project: Project
let now: number
let store: OrchestratorStore
let inbox: Inbox
let messages: AgentMessages
let waits: QuestionWaits
let asked: string[]
let held: boolean
let questions: OrchestratorQuestions
let said: { to: { module: string; session: string }; body: string; id: number }[]

const asking = (id: string, session = 'c-asker', text = 'Use Postgres or SQLite for the session store?'): ActivityItem =>
  ({ id, state: 'attention', label: `waiting: ${id}`, since: now, place: { epic: 'auth', parts: ['login'] }, session, question: { text, to: { module: ASKER, session } } }) as ActivityItem

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'orchestrator-answers-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  store = new OrchestratorStore(db, () => now)
  inbox = new Inbox(db, () => now)
  messages = new AgentMessages(db)
  waits = 'answer'
  asked = []
  held = false
  said = []
  store.choose(project.id, ['orch'])
  store.bind(project.id, ORCH, 'c-orch')
  store.settings(project.id, { answersForMe: true })
  questions = new OrchestratorQuestions(
    {
      entries: (id) => inbox.open(id),
      waits: async (_p, module, session) => {
        asked.push(`${module}/${session}`)
        return waits
      },
      held: () => held,
      replies: (id, self, to) => repliesOf(messages.all(id), self, to),
      answered: (id, module, item, entered, text) => inbox.answerByOrchestrator(id, module, item, entered, text) !== null,
    },
    store,
    (id, to, body) => {
      const sent = messages.send(id, { ...ORCHESTRATION_FROM, session: '', epic: null, parts: [], kehikko: null }, body, { session: to }, null, { kind: 'report', notice: true })
      if (sent.ok) said.push({ to, body, id: sent.id })
      return sent
    },
    () => 'Asker',
  )
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const entryOf = (more: Partial<Entry> = {}): Entry => ({
  module: ASKER, name: 'Asker', id: 'q', state: 'attention', label: 'q', priority: 'normal', refs: [], session: 'c-asker',
  question: { text: 'Which?', choices: [], to: { module: ASKER, session: 'c-asker' } },
  entered: 5, opened: 5, closed: null, how: null, seen: null, dismissed: null, origin: 'activity', ...more,
})

const at = (more: Partial<Parameters<typeof questionForOrchestrator>[1]> = {}) => ({ answersForMe: true, self: { module: ORCH, session: 'c-orch' }, waits: 'answer' as QuestionWaits, held: false, ...more })

/** The orchestrator answers as itself, through the same door every agent module has: send_message with replyTo. */
const reply = (to: number, body: string, from: { module: string; session: string; person?: boolean } = { module: ORCH, session: 'c-orch' }, target = { module: ASKER, session: 'c-asker' }) =>
  messages.send(project.id, { module: from.module, name: 'Orch', session: from.person ? '' : from.session, epic: 'orch', parts: [], kehikko: null, ...(from.person ? { person: true } : {}) }, body, { session: target }, null, { replyTo: to })

const look = async () => {
  const events: { key: string; kind: string; fact: unknown }[] = []
  const answered = questions.answers(project, store.get(project.id)!)
  await questions.look(project, store.get(project.id)!, TREE, (event, fact) => void events.push({ key: event.key, kind: event.kind, fact }))
  return { events, answered }
}

describe('the rule: which questions the orchestrator is handed', () => {
  test('an answer or a decision of a module’s own conversation, with the switch on', () => {
    expect(questionForOrchestrator(entryOf(), at())).toEqual({ ok: true })
    expect(questionForOrchestrator(entryOf(), at({ waits: 'decision' }))).toEqual({ ok: true })
  })

  test('never a program’s permission request, never what its module cannot say', () => {
    expect(questionForOrchestrator(entryOf(), at({ waits: 'permission' }))).toEqual({ ok: false, why: 'it waits for a permission, which only the person gives' })
    expect(questionForOrchestrator(entryOf(), at({ waits: null }))).toEqual({ ok: false, why: 'its module does not say it waits for an answer' })
  })

  test('never with the switch off, never the host’s own, never its own, never a held one, never one answered or gone', () => {
    expect(questionForOrchestrator(entryOf(), at({ answersForMe: false })).ok).toBe(false)
    expect(questionForOrchestrator(entryOf({ origin: 'host', module: 'kehikko.starts' }), at()).ok).toBe(false)
    expect(questionForOrchestrator(entryOf({ module: ORCH, session: 'c-orch' }), at()).ok).toBe(false)
    expect(questionForOrchestrator(entryOf(), at({ held: true })).ok).toBe(false)
    expect(questionForOrchestrator(entryOf({ answered: { entered: 5, at: 6, text: 'x' } }), at()).ok).toBe(false)
    expect(questionForOrchestrator(entryOf({ closed: 9 }), at()).ok).toBe(false)
    expect(questionForOrchestrator(entryOf({ session: undefined }), at()).ok).toBe(false)
    expect(questionForOrchestrator(entryOf({ state: 'working' }), at()).ok).toBe(false)
  })
})

describe('handed over, answered, resolved', () => {
  test('a question meant for the person is handed over once, answered as the orchestrator, and the Inbox says so', async () => {
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    const first = await look()
    expect(asked).toEqual([`${ASKER}/c-asker`])
    expect(said.length).toBe(1)
    expect(said[0]!.to).toEqual({ module: ORCH, session: 'c-orch' })
    expect(said[0]!.body).toContain('> Use Postgres or SQLite for the session store?')
    expect(said[0]!.body).toContain('in Auth › Login')
    expect(said[0]!.body).toContain('never as the person’s')
    expect(said[0]!.body).toContain('An answer cannot be taken back.')
    expect(first.events).toEqual([{ key: expect.stringMatching(/^question:stand\.asker:q1:/), kind: 'question-for-person', fact: { from: 'Asker', message: said[0]!.id } }])
    /* Looked at again: not handed over twice. */
    await look()
    expect(said.length).toBe(1)
    /* The orchestrator answers as itself. */
    expect(reply(said[0]!.id, 'SQLite: it is one process.').ok).toBe(true)
    const second = await look()
    expect(second.answered).toBe(1)
    const entry = inbox.open(project.id).find((one) => one.id === 'q1')!
    expect(entry.answered).toMatchObject({ text: 'SQLite: it is one process.', by: 'orchestrator' })
    expect(needsPerson(entry)).toBe(false)
    expect(askedOf(entry)!.answered).toBe('Answered by the orchestrator: SQLite: it is one process.')
    /* The message the asking conversation gets is the orchestrator's, never the person's. */
    const sent = messages.all(project.id).find((one) => one.body === 'SQLite: it is one process.')!
    expect(sent.from).toMatchObject({ module: ORCH, session: 'c-orch', person: false })
    /* Its log keeps the act, and it cannot be taken back. */
    const line = store.logged(project.id, 5).find((one) => one.act === 'answer')!
    expect(line.target).toBe(QUESTION_SAYS.logged('Asker', 'Auth › Login', 'SQLite: it is one process.'))
    expect(line.target).toContain('an answer cannot be taken back')
  })

  test('never a permission request: not handed over, nothing said, nothing to wake it', async () => {
    waits = 'permission'
    inbox.report(project.id, ASKER, 'Asker', [asking('perm', 'c-asker', 'Allow `rm -rf build`?')])
    const looked = await look()
    expect(said).toEqual([])
    expect(looked.events).toEqual([])
  })

  test('never what its module cannot say it waits for', async () => {
    waits = null
    inbox.report(project.id, ASKER, 'Asker', [asking('unknown')])
    expect((await look()).events).toEqual([])
    expect(said).toEqual([])
  })

  test('never with the switch off: nothing asked, nothing handed over, and a late reply resolves nothing', async () => {
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    await look()
    expect(said.length).toBe(1)
    store.settings(project.id, { answersForMe: false })
    inbox.report(project.id, ASKER, 'Asker', [asking('q1'), asking('q2', 'c-two')])
    const looked = await look()
    expect(asked).toEqual([`${ASKER}/c-asker`])
    expect(looked.events).toEqual([])
    reply(said[0]!.id, 'Too late.')
    await look()
    expect(inbox.open(project.id).find((one) => one.id === 'q1')!.answered).toBeUndefined()
    expect(store.logged(project.id, 5).some((one) => one.act === 'answer')).toBe(false)
  })

  test('a reply as the person, or to someone else, is not the orchestrator’s answer', async () => {
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    await look()
    const relay = said[0]!.id
    reply(relay, 'From the person.', { module: ORCH, session: 'c-orch', person: true })
    reply(relay, 'To another.', { module: ORCH, session: 'c-orch' }, { module: ASKER, session: 'c-other' })
    reply(relay, 'From another.', { module: ORCH, session: 'c-not-orch' })
    expect((await look()).answered).toBe(0)
    expect(inbox.open(project.id).find((one) => one.id === 'q1')!.answered).toBeUndefined()
    /* And were a reply ever marked the person's, it is still not taken for the orchestrator's answer. */
    const marked = new OrchestratorQuestions(
      { entries: (id) => inbox.open(id), waits: async () => 'answer', held: () => false, replies: () => [{ id: 1, body: 'As the person.', to: { module: ASKER, session: 'c-asker' }, person: true }], answered: () => true },
      store,
      () => ({ ok: true, id: 1 }),
      () => 'Asker',
    )
    expect(marked.answers(project, store.get(project.id)!)).toBe(0)
    expect(store.logged(project.id, 5).some((one) => one.act === 'answer')).toBe(false)
  })

  test('a question asked again is not marked by an answer to the earlier one', async () => {
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    await look()
    now += 1000
    inbox.report(project.id, ASKER, 'Asker', [{ ...asking('q1'), state: 'working' } as ActivityItem])
    now += 1000
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    reply(said[0]!.id, 'Old answer.')
    await look()
    const entry = inbox.open(project.id).find((one) => one.id === 'q1')!
    expect(entry.answered).toBeUndefined()
    /* The question asked again is handed over afresh. */
    expect(said.length).toBe(2)
  })

  test('never one of a conversation held with the stopped orchestrator, nor while it is stopped', async () => {
    held = true
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    expect((await look()).events).toEqual([])
    held = false
    store.stop(project.id)
    expect((await look()).events).toEqual([])
    expect(said).toEqual([])
  })

  test('the Inbox marks only a module’s question, open, as it was asked', () => {
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    const entry = inbox.open(project.id)[0]!
    expect(inbox.answerByOrchestrator(project.id, ASKER, 'q1', entry.entered + 1, 'x')).toBeNull()
    expect(inbox.answerByOrchestrator(project.id, ASKER, 'nope', entry.entered, 'x')).toBeNull()
    expect(inbox.answerByOrchestrator(project.id, ASKER, 'q1', entry.entered, 'Yes.')).not.toBeNull()
    expect(inbox.answerByOrchestrator(project.id, ASKER, 'q1', entry.entered, 'Again.')).toBeNull()
    /* Kept through a restart of the store. */
    expect(new Inbox(db, () => now).open(project.id)[0]!.answered).toMatchObject({ text: 'Yes.', by: 'orchestrator' })
  })
})

describe('the watcher wakes it for a question only through the protocol’s rule', () => {
  test('a question handed over is one fact of a wake; with the switch off there is none', async () => {
    const starts = new AgentStarts(db, () => now)
    const wakes: string[] = []
    const watcher = new OrchestratorWatcher({
      store,
      starts,
      orchestration: { drain: async () => 0, liveIn: () => [], bind: async () => ({ ok: true }) },
      projectById: (id) => (id === project.id ? project : null),
      tree: () => TREE,
      runs: async () => new Map(),
      spaces: async () => ({ state: new Map(), blockers: new Map() }),
      step: async () => null,
      links: () => [],
      threadNews: () => [],
      reports: () => [],
      say: (_p, to, body) => {
        if (body.startsWith('⟦Orchestration · wake')) wakes.push(body)
        return { ok: true, id: 1000 + wakes.length }
      },
      moduleUp: () => true,
      wakeModule: async () => true,
      present: async () => true,
      inbox: () => {},
      rule: () => 'limits',
      changed: () => {},
      now: () => now,
      timers: { set: () => 0, clear: () => {} },
      questions,
    })
    inbox.report(project.id, ASKER, 'Asker', [asking('q1')])
    const looked = await watcher.look(project.id)
    expect(looked?.events.find((one) => one.kind === 'question-for-person')).toMatchObject({ concerns: true })
    expect(wakes.length).toBe(1)
    expect(wakes[0]).toContain(`a question meant for the person from Asker (message #${said[0]!.id}); read_messages to read it.`)
    /* Told once: no second wake for it. */
    now += 120_000
    await watcher.look(project.id)
    expect(wakes.length).toBe(1)
    watcher.close()
  })
})

test('no tool answers a permission, and the door has no tool of its own for answering: the same send_message every agent module has', () => {
  const names = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'names.ts'), 'utf8')
  expect(names).not.toMatch(/'answer_[a-z_]*'/)
  expect(names).not.toMatch(/'[a-z_]*permission[a-z_]*'/)
})
