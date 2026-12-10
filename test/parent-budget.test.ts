import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SpaceNode, StepRunState } from 'kehikot-module-protocol'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { budgetLines, budgetOf } from '../server/agents/orchestrator/budget.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { AgentMessages, sessionIdOf } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces, type Here } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { OUTSIDE } from '../src/shared/outside.ts'

/**
 * A parent's budget (#689) and the reports it lists (#688), as `read_orchestration` says them. The limit governs runs
 * spaces started under the topmost running parent that may still be at work; the line counts exactly those, from the
 * watcher's last look (held state, no module asked), says how many are this space's, and what a start over it does.
 * The start guard refuses a start over the limit, so it waits in the parent's queue. A scratch database, the real start
 * record, parent store and message store.
 */

const AGENT = 'stand.one'
const TREE: SpaceNode[] = [{ id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] }, { id: 'ci', name: 'CI', children: [] }]
const TOKEN = 'token-0000000000000000000000auth'
const CONVERSATION = 'c-auth-parent'

let folder: string
let db: Database
let project: Project
let now: number
let starts: AgentStarts
let store: ParentStore
let messages: AgentMessages
let states: Map<number, StepRunState>
let orchestration: Orchestration

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'parent-budget-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-10T09:00:00Z')
  starts = new AgentStarts(db, () => now)
  store = new ParentStore(db, () => now)
  messages = new AgentMessages(db, () => now)
  states = new Map()
  store.setSettings(project.id, { atWork: 3, startsAnHour: 20 })
  orchestration = new Orchestration({
    store,
    starts,
    calls: { parent: async () => ({ outcome: 'declined', why: 'not here' }), stopTree: async () => [], unstopTree: () => {} },
    projectById: (id) => (id === project.id ? project : null),
    rule: () => 'limits',
    tree: () => TREE,
    entries: () => [],
    nameOf: (module) => (module === AGENT ? 'One' : module),
    changed: () => {},
    held: { runState: (_project, start) => states.get(start), messages: (id) => messages.all(id) },
  })
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** The parent conversation of Auth, placed there by its token. */
const auth: Here = { token: TOKEN, via: 'token', module: AGENT, conversation: CONVERSATION, project: undefined as unknown as Project, epic: 'auth', parts: [], key: 'wide', canvas: null, space: ['auth'] }
const authHere = (): Here => ({ ...auth, project })

/** A start a parent made in `space`, held to the person's limits under Root; what the guard answered. */
function startBy(parent: number, space: string[], atWork: ReadonlyMap<number, boolean>, title: string) {
  now += 1000
  return starts.byConversation(
    {
      project: project.id,
      module: AGENT,
      asker: { module: AGENT, session: `c-asker-${parent}` },
      agent: { module: AGENT, name: 'One' },
      title,
      brief: `brief of ${title}`,
      place: { epic: space[0]!, parts: space.slice(1, 2), kehikko: null, space } as unknown as StartRow['place'],
      folder: project.path,
      step: null,
      making: false,
      parent: { id: parent, depth: 1 },
    },
    atWork,
    { running: 3, hour: 20, top: [] },
  )
}

const made = (got: ReturnType<typeof startBy>): StartRow => {
  if (!('row' in got)) throw new Error(got.why)
  return got.row
}

const readText = async (): Promise<string> => {
  const read = await orchestration.readOrchestration(authHere(), orchestration.who(authHere()))
  expect(read.failed).toBe(false)
  return read.text
}
const budgetText = async (): Promise<string> => (await readText()).split('\n').find((line) => line.startsWith('Budget'))!

describe('the budget counts what the limit governs (#689)', () => {
  test('runs whose turn ended are not counted: 8 started today, 2 at work, both this space’s — said as such', async () => {
    const root = store.of(project.id, []).id
    const authRow = store.of(project.id, ['auth']).id
    /* Six started by Root's conversation, finished or asleep by the time each next one started (the guard asked). */
    const rows: StartRow[] = []
    for (let i = 0; i < 6; i += 1) {
      const row = made(startBy(root, ['ci'], new Map(rows.map((one) => [one.id, false])), `root ${i}`))
      rows.push(row)
      states.set(row.id, i % 2 ? 'finished' : 'asleep')
    }
    for (let i = 0; i < 2; i += 1) {
      const row = made(startBy(authRow, ['auth', 'login'], new Map(rows.map((one) => [one.id, states.get(one.id) === 'working'])), `auth ${i}`))
      rows.push(row)
      states.set(row.id, 'working')
    }
    expect(rows).toHaveLength(8)
    const line = await budgetText()
    expect(line).toContain('Budget, counted under Root: 2 at work of a limit of 3 (2 started by this space).')
    expect(line).toContain('not conversations the person started, not runs whose turn ended, not runs waiting for the person')
    expect(line).not.toContain(' 8 ')
    /* The runs it counts are listed: their space, their conversation, since when (#697). */
    const text = await readText()
    expect(text).toContain('Counted against the limit (2):')
    expect(text).toContain(`- start ${rows[6]!.id} in Auth › Login (auth/login): One (not started yet), started 0 min ago`)
  })

  test('a run waiting for the person’s decision is no load: not counted, and listed as such (#697)', async () => {
    const root = store.of(project.id, []).id
    const authRow = store.of(project.id, ['auth']).id
    const waiting = made(startBy(root, ['ci'], new Map(), 'needs a decision'))
    const working = made(startBy(authRow, ['auth', 'login'], new Map(), 'working'))
    states.set(waiting.id, 'waits')
    states.set(working.id, 'working')
    const text = await readText()
    expect(text).toContain('1 at work of a limit of 3 (1 started by this space)')
    expect(text).toContain(`Waiting for the person, not counted (1):\n- start ${waiting.id} in CI (ci)`)
  })

  test('the hourly cap counts only starts that ran: one that failed with nothing started is none (#697)', async () => {
    const authRow = store.of(project.id, ['auth']).id
    const ran = made(startBy(authRow, ['auth', 'login'], new Map(), 'ran'))
    const never = made(startBy(authRow, ['auth', 'store'], new Map(), 'never ran'))
    starts.answered(ran.id, 'c-ran', false)
    starts.ended(never.id, 'failed', 'the module refused it')
    expect(starts.parentStartsSince(project.id, [], now - 3_600_000).map((one) => one.id)).toEqual([ran.id])
    expect(await budgetText()).toContain('19 of 20 starts left this hour (only starts that ran count)')
  })

  test('a run the watcher has not looked at yet counts, as the guard counts one it could not ask', async () => {
    const authRow = store.of(project.id, ['auth']).id
    made(startBy(authRow, ['auth', 'login'], new Map(), 'not looked at'))
    expect(await budgetText()).toContain('1 at work of a limit of 3 (1 started by this space)')
  })

  test('at the limit, the guard refuses the next start, so it waits in the queue — and the line says so', async () => {
    const authRow = store.of(project.id, ['auth']).id
    const rows: StartRow[] = []
    for (let i = 0; i < 3; i += 1) rows.push(made(startBy(authRow, ['auth', 'login'], new Map(rows.map((one) => [one.id, true])), `run ${i}`)))
    const over = startBy(authRow, ['auth', 'store'], new Map(rows.map((one) => [one.id, true])), 'one too many')
    expect(over).toMatchObject({ ok: false, limit: 'running' })
    for (const row of rows) states.set(row.id, 'working')
    expect(await budgetText()).toContain('3 at work of a limit of 3 (3 started by this space). The limit counts')
    expect(await budgetText()).toContain('The limit is reached: a new start waits in your queue until one finishes.')
  })

  test('above the limit only when the person lowered it while they ran: said, and none is stopped', () => {
    const rows = [1, 2, 3, 4].map((id) => ({ id, parent: id === 1 ? 9 : 8, outcome: 'started', at: now, space: ['ci'], place: null, agent: { module: AGENT, name: 'One' }, conversation: `c-${id}`, handle: null })) as unknown as StartRow[]
    const [line] = budgetLines({ counted: rows, waiting: [], mine: 1, hour: 4 }, { atWork: 3, startsAnHour: 20, depth: 2 }, 'Root', now, () => 'CI')
    expect(line).toContain('4 at work of a limit of 3 (1 started by this space)')
    expect(line).toContain('the person lowered it while these ran; none is stopped, and new starts wait in your queue')
  })

  test('the count is made from held state: the start rows and the last look, and nothing is asked', () => {
    const rows = [{ id: 1, parent: 9, outcome: 'started' }, { id: 2, parent: 8, outcome: 'failed' }, { id: 3, parent: 9, outcome: 'started' }, { id: 4, parent: 9, outcome: 'started' }] as StartRow[]
    const asked: number[] = []
    const budget = budgetOf({ underParents: () => rows, parentStartsSince: () => rows.slice(0, 2) }, { project: 1, parent: 9, top: [], now }, (id) => {
      asked.push(id)
      return id === 3 ? 'finished' : id === 4 ? 'waits' : undefined
    })
    expect({ counted: budget.counted.map((one) => one.id), waiting: budget.waiting.map((one) => one.id), mine: budget.mine, hour: budget.hour }).toEqual({ counted: [1], waiting: [4], mine: 1, hour: 2 })
    expect(asked).toEqual([1, 2, 3, 4])
  })
})

describe('read_orchestration lists its sub-spaces’ reports (#688)', () => {
  test('a run’s report from a conversation outside Kehikot in its sub-space is listed; one to somebody else is not', async () => {
    store.of(project.id, ['auth'])
    const outside = { module: OUTSIDE.module, session: 'o-abcdef0123456789', name: OUTSIDE.name, epic: 'auth', parts: ['login'], kehikko: null, space: ['auth', 'login'] }
    now += 1000
    const toMe = messages.send(project.id, outside, 'Done.', { session: { module: AGENT, session: sessionIdOf(CONVERSATION, TOKEN) } }, null, { kind: 'report' })
    now += 1000
    const elsewhere = messages.send(project.id, outside, 'Told the person.', { module: 'stand.notes' }, null, { kind: 'report' })
    if (!toMe.ok || !elsewhere.ok) throw new Error('not kept')
    const read = await orchestration.readOrchestration(authHere(), orchestration.who(authHere()))
    expect(read.text).toContain('Reports from your sub-spaces in the last day that read_messages lists for you (1):')
    expect(read.text).toContain(`- message #${toMe.id} from ${OUTSIDE.name} o-abcdef0123456789 in Auth › Login (auth/login)`)
    expect(read.text).not.toContain(`#${elsewhere.id}`)
  })
})
