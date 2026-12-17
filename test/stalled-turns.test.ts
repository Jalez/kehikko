import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActivityItem, SpaceNode } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { budgetOf } from '../server/agents/orchestrator/budget.ts'
import { parentConversationOf } from '../server/agents/orchestrator/orchestration.ts'
import { QUIET_SAYS, RUN_IN_CALL_MS, RUN_QUIET_MS } from '../server/agents/orchestrator/quietRuns.ts'
import { stalledNow } from '../server/agents/orchestrator/restartRefusal.ts'
import { ParentStore, type ParentRow } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, type Looked } from '../server/agents/orchestrator/watch.ts'
import { runsOf } from '../server/agents/orchestrator/wiring.ts'
import { AgentMessages, type Sender } from '../server/messages/agentMessages.ts'
import { tellUnshown, unshownSaid, UNSHOWN_TELL_MS } from '../server/messages/decisionAnswers.ts'
import { ensureDoorPlaces, issue, touchToken } from '../server/messages/doorPlaces.ts'
import { toolsAnswer } from '../server/messages/toolReports.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import type { Entry } from '../src/shared/inbox.ts'

/**
 * #965: a turn that hangs. A stand-in session reports `working` and then nothing — no call with its place token, no
 * change of its Inbox entry — as a conversation idle at its prompt whose module kept its last label did. After
 * `RUN_QUIET_MS` on an injected clock it is called stalled: its parent space's conversation is told once, its person
 * has one Inbox item, its slot is free (the parents' budget and the start guard's rule), and anything heard of it makes
 * it working again. A message to it still unshown after `UNSHOWN_TELL_MS` gets its sender one line, once. Scratch
 * database, a fake clock and timers, the real `runsOf` over a stand-in module's facts.
 */

const AGENT = 'stand.one'
const TREE: SpaceNode[] = [{ id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }] }]
const TOKEN = 'token-hung-000000000000000000'

let folder: string
let db: Database
let project: Project
let now: number
let starts: AgentStarts
let store: ParentStore
let parent: ParentRow
let said: { to: { module: string; session: string }; body: string }[]
let inboxed: ActivityItem[][]
let entries: Entry[]
let watcher: OrchestratorWatcher

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'stalled-turns-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-16T12:00:00Z')
  starts = new AgentStarts(db, () => now)
  store = new ParentStore(db, () => now)
  said = []
  inboxed = []
  entries = []
  parent = store.of(project.id, ['auth'])
  store.seen(parent.id, AGENT, 'c-auth', 'tok')
  watcher = new OrchestratorWatcher({
    store,
    starts,
    orchestration: {
      drain: async () => 0,
      liveIn: (_p, space) => (space.join('/') === 'auth' ? [{ module: AGENT, session: 'c-auth' }] : []),
      conversationOf: (row) => parentConversationOf(row, row.space.join('/') === 'auth' ? [{ module: AGENT, session: 'c-auth' }] : []),
      of: (id) => ({ on: true, atWork: 1, startsAnHour: 8, depth: 2, top: store.get(id)!.space, space: store.get(id)!.space }),
    },
    projectById: (id) => (id === project.id ? project : null),
    tree: () => TREE,
    entries: () => entries,
    nameOf: () => 'One',
    /* The real reading of a run: its module's facts by its token, its token's last use and its own entry. The stand-in says it works, always. */
    runs: (p, rows) => runsOf({ db, entries: () => entries, status: async () => null, facts: async () => ({ running: true, working: true }) }, p, rows),
    spaces: async () => ({ state: new Map(), blockers: new Map() }),
    step: async () => null,
    links: () => [],
    quietMs: 0,
    reported: () => null,
    say: (_p, to, body) => {
      said.push({ to, body })
      return { ok: true, id: said.length }
    },
    moduleUp: () => true,
    wakeModule: async () => true,
    inbox: (_p, items) => void inboxed.push(items),
    rule: () => 'limits',
    changed: () => {},
    now: () => now,
    timers: { set: () => 0, clear: () => {} },
  })
})

afterEach(() => {
  watcher.close()
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** Auth's conversation starts a run in Login; its module answers, and its place token is issued now. */
function hungRun(): number {
  const got = starts.byConversation(
    { project: project.id, module: AGENT, asker: { module: AGENT, session: 'c-auth' }, agent: { module: AGENT, name: 'One' }, title: 'Fix the login form', brief: 'b', place: { epic: 'auth', parts: ['login'], kehikko: null, space: ['auth', 'login'] }, folder: project.path, step: null, parent: { id: parent.id, depth: 1 } },
    new Map(),
    { running: 100, hour: 100, top: ['auth'] },
  )
  if (!got.ok) throw new Error(got.why)
  starts.answered(got.row.id, 'c-hung', false)
  expect(issue(db, TOKEN, AGENT, project.uid!, now)).toBe(true)
  starts.bound(got.row.id, TOKEN)
  return got.row.id
}

const look = async (): Promise<Looked> => (await watcher.look(project.id)).find((one) => one.parent === parent.id)!
const stalledTold = () => said.filter((one) => one.to.session === 'c-auth' && /stalled/.test(one.body))
const items = () => (inboxed.at(-1) ?? []).filter((one) => one.id.endsWith(':stalled'))
const counted = () => budgetOf(starts, { project: project.id, parent: parent.id, top: ['auth'], now }, (start) => watcher.runState(project.id, start), (start) => watcher.stalled(project.id, start)).counted.length

describe('a run said to work that goes quiet (#965)', () => {
  test('reports working, then nothing: stalled after RUN_QUIET_MS, its slot freed, its parent and its person told once', async () => {
    const start = hungRun()
    await look()
    expect(watcher.runState(project.id, start)).toBe('working')
    expect(counted()).toBe(1)

    /* Just short of the quiet: still at work, nobody told. */
    now += RUN_QUIET_MS - 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(false)
    expect(counted()).toBe(1)
    expect(stalledTold()).toHaveLength(0)
    expect(items()).toHaveLength(0)

    /* Past it: stalled. */
    now += 2 * 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(true)
    expect(counted()).toBe(0)
    expect(stalledTold()).toHaveLength(1)
    expect(stalledTold()[0]!.body).toContain(`the run ${start} in Auth › Login stalled.`)
    expect(stalledTold()[0]!.body).toContain("At work 0 of")
    expect(items()).toHaveLength(1)
    expect(items()[0]!.label).toBe(QUIET_SAYS.label('Fix the login form'))
    expect(items()[0]!.state).toBe('attention')
    expect(items()[0]!.place?.space).toEqual(['auth', 'login'])
    expect(stalledNow(store, entries, parent.id, starts.get(start)!)).toBe(true)

    /* Looked at again and again: told once, one item. */
    for (let i = 0; i < 3; i += 1) {
      now += 5 * 60_000
      await look()
    }
    expect(stalledTold()).toHaveLength(1)
    expect(items()).toHaveLength(1)
  })

  test('its own entry still says working: that stale word is not news', async () => {
    const start = hungRun()
    entries = [{ module: AGENT, name: 'One', id: 'e-hung', label: 'working', state: 'working', priority: 'normal', refs: [], session: 'c-hung', entered: now, opened: now, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry]
    await look()
    now += RUN_QUIET_MS + 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(true)
    expect(stalledNow(store, entries, parent.id, starts.get(start)!)).toBe(true)
  })

  test('a later tool call makes it working again: it counts, its item goes, and a later quiet is told again', async () => {
    const start = hungRun()
    await look()
    now += RUN_QUIET_MS + 60_000
    await look()
    expect(stalledTold()).toHaveLength(1)

    /* A tool call that reached Kehikot with its token. */
    now += 60_000
    touchToken(db, TOKEN, now)
    await look()
    expect(watcher.stalled(project.id, start)).toBe(false)
    expect(counted()).toBe(1)
    expect(items()).toHaveLength(0)
    expect(stalledNow(store, entries, parent.id, starts.get(start)!)).toBe(false)

    /* Quiet again: told again, once. */
    now += RUN_QUIET_MS + 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(true)
    expect(stalledTold()).toHaveLength(2)
  })

  test('a change of its own entry is heard of it too', async () => {
    const start = hungRun()
    await look()
    now += RUN_QUIET_MS - 60_000
    entries = [{ module: AGENT, name: 'One', id: 'e-hung', label: 'working', state: 'working', priority: 'normal', refs: [], session: 'c-hung', entered: now, opened: now, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry]
    now += 2 * 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(false)
  })
})

/** The run's module says when it last made a tool call, as `sessions.tools` hands it on. */
const reported = (phase: 'pre' | 'post', at = now, module = AGENT) => toolsAnswer(db, module, { reports: [{ token: TOKEN, at, phase }] }, now)

describe('a run whose module says when it last made a tool call (protocol 2.192.0)', () => {
  test('inside one long call it is at work past RUN_QUIET_MS, and stalled only after RUN_IN_CALL_MS', async () => {
    const start = hungRun()
    expect(reported('pre')).toEqual({ ok: true, data: { unknown: [] } })
    now += RUN_IN_CALL_MS - 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(false)
    expect(counted()).toBe(1)
    expect(stalledTold()).toHaveLength(0)
    now += 2 * 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(true)
    expect(stalledTold()).toHaveLength(1)
    expect(items()[0]!.label).toBe(QUIET_SAYS.label('Fix the login form', true))

    /* The call ended after all: working again. */
    reported('post')
    await look()
    expect(watcher.stalled(project.id, start)).toBe(false)
    expect(items()).toHaveLength(0)
  })

  test('between calls, a use of its token that is no tool call does not hide that it stopped', async () => {
    const start = hungRun()
    now += 60_000
    reported('post')
    now += RUN_QUIET_MS
    touchToken(db, TOKEN, now)
    await look()
    expect(watcher.stalled(project.id, start)).toBe(true)
  })

  test('a report from a module that did not issue the token is not kept, and one from a clock ahead is held to ours', async () => {
    const start = hungRun()
    expect(reported('pre', now, 'stand.other')).toEqual({ ok: true, data: { unknown: [TOKEN] } })
    reported('post', now + 24 * 60 * 60_000)
    now += RUN_QUIET_MS + 60_000
    await look()
    expect(watcher.stalled(project.id, start)).toBe(true)
  })
})

describe('a message to a quiet session (#965)', () => {
  const sender: Sender = { module: 'stand.root', session: 'c-root', name: 'Root', epic: null, parts: [], kehikko: null }
  const hung = { module: AGENT, session: 'c-hung' }
  let messages: AgentMessages
  let lines: { project: number; to: { module: string; session: string }; body: string }[]

  const sweep = () =>
    tellUnshown({
      db,
      messages,
      heard: () => Date.parse('2026-12-16T11:40:00Z'),
      nameOf: (module) => (module === AGENT ? 'One' : module),
      say: (p, to, body) => {
        lines.push({ project: p, to, body })
        return { ok: true }
      },
      now: () => now,
    })

  beforeEach(() => {
    messages = new AgentMessages(db, () => now)
    lines = []
  })

  test('still unshown after UNSHOWN_TELL_MS: its sender is told once, with the time it was last heard of', () => {
    const sent = messages.send(project.id, sender, 'Please rebase on main.', { session: hung }, null)
    if (!sent.ok) throw new Error(sent.why)
    now += UNSHOWN_TELL_MS - 60_000
    expect(sweep()).toBe(0)
    now += 2 * 60_000
    expect(sweep()).toBe(1)
    expect(lines[0]!.to).toEqual({ module: 'stand.root', session: 'c-root' })
    expect(lines[0]!.body).toContain(`your message #${sent.id} to One session c-hung`)
    expect(lines[0]!.body).toContain('not shown yet: One session c-hung has made no tool call since 11:40Z')
    /* Said once per message, however often it is looked for. */
    now += 30 * 60_000
    expect(sweep()).toBe(0)
    expect(lines).toHaveLength(1)
  })

  test('one shown in time, the person’s own, a notice and one to many are never told', () => {
    const shown = messages.send(project.id, sender, 'Shown.', { session: hung }, null)
    if (!shown.ok) throw new Error(shown.why)
    messages.deliver(project.id, { ...hung, epic: null, parts: [], kehikko: null })
    messages.send(project.id, { ...sender, person: true }, 'From the person.', { session: hung }, null)
    messages.send(project.id, { ...sender, module: 'stand.queue', session: '', name: 'Queue' }, 'Run passed.', { session: hung }, null, { notice: true })
    messages.send(project.id, sender, 'To everyone.', { project: true }, null)
    now += UNSHOWN_TELL_MS + 60_000
    expect(sweep()).toBe(0)
  })

  test('read_messages and send_message say it too, past UNSHOWN_TELL_MS', () => {
    const sentAt = now
    now += UNSHOWN_TELL_MS + 60_000
    expect(unshownSaid({ shown: false, heard: sentAt - 5 * 60_000 }, now - sentAt, now)).toContain('has made no tool call since 11:55Z')
    expect(unshownSaid({ shown: false }, UNSHOWN_TELL_MS - 1, now)).toBeNull()
    expect(unshownSaid({ shown: true }, UNSHOWN_TELL_MS * 2, now)).toBeNull()
    /* Where its module says when it last made a tool call, that is what is said. */
    const said = (phase: 'pre' | 'post', at: number) => unshownSaid({ shown: false, heard: now, tool: { phase, at } }, now - sentAt, now)
    expect(said('post', sentAt - 10 * 60_000)).toContain('has made no tool call since 11:50Z')
    expect(said('pre', sentAt - 10 * 60_000)).toContain('was running a tool call when last heard of, at 11:50Z')
    expect(said('post', sentAt + 10 * 60_000)).toContain('has made a tool call since, the last at 12:10Z')
  })
})
