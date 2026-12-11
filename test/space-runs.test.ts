import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORCHESTRATION, ORCHESTRATOR_SETTINGS, SPACE_EDIT_SAYS, SERVER_ASK_PATH, spacesRunsResult, spacesUnqueueResult, spacesParentResult, type SpaceNode, type StepRunState } from 'kehikot-module-protocol'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { budgetOf } from '../server/agents/orchestrator/budget.ts'
import { Orchestration, type OrchestrationDeps } from '../server/agents/orchestrator/orchestration.ts'
import { keptLooks, SPACE_RUNS_SAYS, SpaceRuns } from '../server/agents/orchestrator/spaceRuns.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import type { ParentStarted } from '../server/agents/serviceCalls.ts'
import { answerCall } from '../server/answers/answers.ts'
import { serverAskDesk } from '../server/answers/serverAsk.ts'
import { spaceMapDesk } from '../server/answers/spaceMapRoutes.ts'
import type { SpaceMap } from '../server/answers/spaceMap.ts'
import { ensureDoorPlaces, type Here } from '../server/messages/doorPlaces.ts'
import { open as openDb } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { relaySpaceEdit } from '../src/host/spaceEdits.ts'
import { ANSWERED_BY_THE_SERVER, ANSWERED_BY_THE_VIEW } from '../src/shared/division.ts'

/**
 * Space runs (protocol 2.161.0): `spaces.runs` answered from the orchestration's own store — the runs spaces started
 * that count as at work, the starts waiting in each parent's queue with their place and the limit they wait for, and the
 * person's limits — for one space and its whole subtree; `spaces.unqueue`, the person's cancel of one waiting start, on
 * their press only and never for a module's server, which is the same act as Take back on its "Queued …" Inbox item;
 * and news (`changed`, told as `CONTENT_SPACES`) on every change of a queue, a run or a limit.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-space-runs-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const AGENT = 'stand.one'
const ME = 'kehikot.map'
const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] },
  { id: 'ci', name: 'CI', children: [] },
]

let db: Database
let project: Project
let now: number
let starts: AgentStarts
let store: ParentStore
let orchestration: Orchestration
let runs: SpaceRuns
/** The watcher's last look of each run, by its start's id. */
let looks: Map<number, StepRunState>
let changed: number
let inbox: Map<number, { id: string; label: string }[]>
/** What the one start path answers next for a parent's start. */
let answers: ParentStarted[]

let made = 0
beforeEach(() => {
  db = openDb(':memory:')
  ensureDoorPlaces(db)
  const added = addProject(db, mkdtempSync(join(root, `p${(made += 1)}-`)), 'Thesis', true)
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-10T10:00:00.000Z')
  starts = new AgentStarts(db, () => now)
  store = new ParentStore(db, () => now)
  changed = 0
  inbox = new Map()
  answers = []
  const deps: OrchestrationDeps = {
    store,
    starts,
    calls: {
      parent: async () => answers.shift() ?? { outcome: 'limit', limit: 'running', why: 'Three are at work.' },
      stopTree: async () => [],
      unstopTree: () => {},
    } as unknown as OrchestrationDeps['calls'],
    projectById: (id) => (id === project.id ? project : null),
    rule: () => 'limits',
    tree: () => TREE,
    entries: () => [],
    nameOf: (module) => (module === AGENT ? 'One' : module),
    changed: () => void (changed += 1),
    inbox: (id, items) => void inbox.set(id, items.map((one) => ({ id: one.id, label: one.label }))),
    /* read_orchestration's budget reads the same last look `spaces.runs` does. */
    held: { runState: (_project, start) => looks.get(start), messages: () => [] },
  }
  orchestration = new Orchestration(deps)
  looks = new Map()
  runs = new SpaceRuns({ store, starts, orchestration, runState: (_project, start) => looks.get(start), projectAt: (at) => (at === project.path ? project : null), projects: () => [project], nameOf: deps.nameOf, changed: deps.changed })
})

/** The root's conversation, placed by its token: the parent of the top-level spaces. */
const rootHere = (): Here => ({ token: 't'.repeat(32), via: 'token', module: AGENT, conversation: 'c-root', project, epic: null, parts: [], key: null, canvas: null, space: [] })

/** A run a space started, at work in `space`, as the one start path records it. */
function run(space: string[], title: string, parent: number): StartRow {
  now += 1000
  const got = starts.byConversation(
    { project: project.id, module: AGENT, asker: { module: AGENT, session: 'c-root' }, agent: { module: AGENT, name: 'One' }, title, brief: `Do ${title}.`, place: { epic: space[0]!, parts: space.slice(1, 2), kehikko: null, space }, folder: project.path, step: null, making: false, parent: { id: parent, depth: 1 } },
    new Map(),
    { running: 9, hour: 9, top: [] },
  )
  if (!got.ok) throw new Error(got.why)
  starts.answered(got.row.id, `c-${title}`, false)
  return starts.get(got.row.id)!
}

async function queue(space: string[], title: string): Promise<void> {
  now += 1000
  const said = await orchestration.startInSpace(rootHere(), { role: 'none' }, { space, title, brief: `Do ${title}.` })
  expect(said.failed).toBe(false)
}

const read = (space?: string[]) => spacesRunsResult.parse(runs.read(project.path, space))

describe('spaces.runs', () => {
  test('the runs at work oldest first, the starts waiting by place with the limit they wait for, and the limits', async () => {
    const parent = store.of(project.id, []).id
    store.setSettings(project.id, { atWork: 2 })
    run(['auth', 'login'], 'Login form', parent)
    run(['ci'], 'Release', parent)
    await queue(['auth', 'store'], 'Store sessions')
    await queue(['ci'], 'Cache builds')

    const said = read()
    expect(said.runs.map((one) => [one.title, one.space, one.module, one.session])).toEqual([
      ['Login form', ['auth', 'login'], AGENT, 'c-Login form'],
      ['Release', ['ci'], AGENT, 'c-Release'],
    ])
    expect(said.runs[0]!.by).toEqual({ module: AGENT, session: 'c-root', space: [], name: 'One' })
    expect(said.waiting.map((one) => [one.title, one.queue, one.place, one.waits])).toEqual([
      ['Store sessions', [], 1, { limit: 'at-work', count: 2, of: 2 }],
      ['Cache builds', [], 2, { limit: 'at-work', count: 2, of: 2 }],
    ])
    expect(said.waiting[0]!.id).toMatch(/^q\d+$/)
    expect(said.waiting[0]!.by).toEqual({ module: AGENT, session: 'c-root', space: [], name: 'One' })
    expect(said.limits).toEqual({ atWork: 2, startsAnHour: store.settings(project.id).startsAnHour, depth: store.settings(project.id).depth, queued: ORCHESTRATION.QUEUED })
  })

  test('one space and its whole subtree, by the same rule at every depth; [] and absent are Root', async () => {
    const parent = store.of(project.id, []).id
    run(['auth', 'login'], 'Login form', parent)
    run(['ci'], 'Release', parent)
    await queue(['auth', 'store'], 'Store sessions')
    expect(read(['auth']).runs.map((one) => one.title)).toEqual(['Login form'])
    expect(read(['auth']).waiting.map((one) => one.title)).toEqual(['Store sessions'])
    expect(read(['auth', 'login']).waiting).toEqual([])
    expect(read(['ci']).runs.map((one) => one.title)).toEqual(['Release'])
    expect(read([])).toEqual(read())
    expect(runs.read('/no/such/project')).toBeNull()
  })

  test('counting is the parents’ budget’s (#712): failed, stopped, the person’s own, and runs that finished, sleep or wait are not at work', () => {
    const parent = store.of(project.id, []).id
    const failed = run(['auth'], 'Failed', parent)
    starts.ended(failed.id, 'failed', 'It could not start.')
    const stopped = run(['ci'], 'Stopped', parent)
    starts.stopped([stopped.id])
    starts.byPerson({ project: project.id, module: ME, asker: null, agent: { module: AGENT, name: 'One' }, title: 'Mine', brief: 'Mine.', place: null, folder: project.path })
    const finished = run(['auth'], 'Finished', parent)
    const waits = run(['ci'], 'Waits', parent)
    const working = run(['auth', 'login'], 'Working', parent)
    run(['auth', 'store'], 'Not looked at', parent)
    looks.set(finished.id, 'finished').set(waits.id, 'waits').set(working.id, 'working')
    expect(read().runs.map((one) => one.title)).toEqual(['Working', 'Not looked at'])
    /* read_orchestration's budget, by the same count. */
    const budget = budgetOf(starts, { project: project.id, parent, top: [], now }, (start) => looks.get(start))
    expect(budget.counted.map((one) => one.title)).toEqual(read().runs.map((one) => one.title))
  })

  test('spaces.runs and read_orchestration say the same number at work, and the same runs', async () => {
    const parent = store.of(project.id, []).id
    const finished = run(['auth'], 'Finished', parent)
    const waits = run(['ci'], 'Waits', parent)
    run(['auth', 'login'], 'Working', parent)
    run(['auth', 'store'], 'Not looked at', parent)
    looks.set(finished.id, 'finished').set(waits.id, 'waits')
    const said = (await orchestration.readOrchestration(rootHere(), { role: 'none' })).text
    const atWork = Number(/: (\d+) at work of a limit of/.exec(said)?.[1])
    const listed = read().runs
    expect(atWork).toBe(2)
    expect(listed).toHaveLength(atWork)
    for (const one of listed) expect(said).toContain(`- start ${one.id} in `)
    /* A run that finishes leaves both at once. */
    looks.set(Number(listed[0]!.id), 'finished')
    expect(Number(/: (\d+) at work of a limit of/.exec((await orchestration.readOrchestration(rootHere(), { role: 'none' })).text)?.[1])).toBe(read().runs.length)
  })

  test('a run that begins or stops counting at work is a change; a first look of one at work is not', () => {
    const seen = new Map<number, { looks: Map<number, { state: StepRunState }> }>()
    expect(keptLooks(seen, 1, { looks: new Map([[10, { state: 'working' as const }]]) })).toBe(false)
    expect(keptLooks(seen, 1, { looks: new Map([[10, { state: 'unknown' as const }]]) })).toBe(false)
    expect(keptLooks(seen, 1, { looks: new Map([[10, { state: 'finished' as const }]]) })).toBe(true)
    expect(keptLooks(seen, 1, { looks: new Map([[10, { state: 'finished' as const }]]) })).toBe(false)
    expect(keptLooks(seen, 1, { looks: new Map([[10, { state: 'working' as const }]]) })).toBe(true)
    expect(keptLooks(seen, 1, { looks: new Map() })).toBe(true)
    expect(keptLooks(seen, 2, { looks: new Map([[11, { state: 'waits' as const }]]) })).toBe(true)
  })

  test('a queue full by the hour says so', async () => {
    const parent = store.of(project.id, []).id
    store.setSettings(project.id, { atWork: 9, startsAnHour: 1 })
    run(['ci'], 'Release', parent)
    answers = [{ outcome: 'limit', limit: 'hour', why: 'One start an hour.' }]
    await queue(['auth'], 'Later')
    expect(read().waiting[0]!.waits).toEqual({ limit: 'starts-an-hour', count: 1, of: 1 })
  })

  test('answered through /host/call, held to spaces:read as every method is', async () => {
    await queue(['auth'], 'Later')
    const spaces = { tree: () => null, links: () => null, states: async () => null, runs: (at: string, space?: readonly string[]) => runs.read(at, space) }
    const asked = await answerCall(ME, 'spaces.runs', { space: ['auth'] }, { knownModule: (id) => id === ME, grants: { may: (_m, capability) => capability === 'spaces:read' }, root: project.path, spaces })
    expect(asked.ok).toBe(true)
    if (asked.ok) expect(spacesRunsResult.parse(asked.data).waiting.map((one) => one.title)).toEqual(['Later'])
    const held = await answerCall(ME, 'spaces.runs', {}, { knownModule: (id) => id === ME, grants: { may: () => false }, root: project.path, spaces })
    expect(held.ok).toBe(false)
    if (!held.ok) expect(held.error).toContain('spaces:read')
    expect(ANSWERED_BY_THE_SERVER).toContain('spaces.runs')
    expect(ANSWERED_BY_THE_VIEW).toContain('spaces.unqueue')
  })
})

describe('spaces.unqueue', () => {
  test('the same act as Take back on its Queued item: out of the queue, out of the Inbox, its conversation told once', async () => {
    store.of(project.id, [])
    await queue(['auth'], 'Later')
    expect(inbox.get(project.id)!.map((one) => one.label).join(' ')).toContain('Queued')
    const [waiting] = read().waiting
    expect(spacesUnqueueResult.parse(await runs.unqueue(project, { id: waiting!.id }))).toEqual({ outcome: 'changed', why: '' })
    expect(read().waiting).toEqual([])
    expect(inbox.get(project.id)!.some((one) => one.label.includes('Queued'))).toBe(false)
    const parent = store.find(project.id, [])!.id
    expect(store.logged(parent).find((one) => one.act === 'start')!.takenBack).not.toBeNull()
    expect(store.events(parent, 'taken-back')).toHaveLength(1)
    /* It no longer waits: unchanged. A run's id is no waiting start. A malformed id is declined. */
    expect(await runs.unqueue(project, { id: waiting!.id })).toEqual({ outcome: 'unchanged', why: '' })
    expect(await runs.unqueue(project, { id: '12' })).toEqual({ outcome: 'unchanged', why: '' })
    expect(await runs.unqueue(project, { id: 'not an id!' })).toEqual({ outcome: 'declined', why: SPACE_RUNS_SAYS.params })
  })

  test('the press rule: the route takes the person’s fresh press; the page relays only on it; a module’s server is declined', async () => {
    store.of(project.id, [])
    await queue(['auth'], 'Later')
    const id = read().waiting[0]!.id
    const desk = spaceMapDesk({ map: {} as SpaceMap, unqueue: (at, params) => runs.unqueue(at, params), known: (one) => one === ME, may: (module, capability) => module === ME && capability === 'spaces:links', projectOf: (one) => (one === project.id ? project : null) })
    const post = async (body: Record<string, unknown>) => {
      const response = await desk.route(new Request('http://x/host/spaces/edit', { method: 'POST', body: JSON.stringify(body) }), new URL('http://x/host/spaces/edit'))
      return spacesUnqueueResult.parse(((await response!.json()) as { data: unknown }).data)
    }
    expect(await post({ module: ME, project: project.id, pressed: false, method: 'spaces.unqueue', params: { id } })).toEqual({ outcome: 'declined', why: SPACE_EDIT_SAYS.noPress })
    expect(read().waiting).toHaveLength(1)
    expect((await post({ module: ME, project: project.id, pressed: true, method: 'spaces.unqueue', params: { id, token: 't'.repeat(32) } })).why).toBe(SPACE_EDIT_SAYS.pageToken)
    const unasked = spaceMapDesk({ map: {} as SpaceMap, unqueue: (at, params) => runs.unqueue(at, params), known: () => true, may: () => false, projectOf: () => project })
    const refused = await unasked.route(new Request('http://x/host/spaces/edit', { method: 'POST', body: JSON.stringify({ module: ME, project: project.id, pressed: true, method: 'spaces.unqueue', params: { id } }) }), new URL('http://x/host/spaces/edit'))
    expect(spacesUnqueueResult.parse(((await refused!.json()) as { data: unknown }).data).why).toContain('spaces:links')
    expect(await post({ module: ME, project: project.id, pressed: true, method: 'spaces.unqueue', params: { id } })).toEqual({ outcome: 'changed', why: '' })

    /* The page: nothing is sent without the press. */
    const sent: unknown[] = []
    const relay = (async (_url: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), new Response(JSON.stringify({ ok: true, data: { outcome: 'changed', why: '' } })))) as unknown as typeof fetch
    const unpressed = await relaySpaceEdit(ME, 'spaces.unqueue', { id }, false, project.id, relay)
    expect(unpressed.ok && spacesUnqueueResult.parse(unpressed.data)).toEqual({ outcome: 'declined', why: SPACE_EDIT_SAYS.noPress })
    expect(sent).toEqual([])
    await relaySpaceEdit(ME, 'spaces.unqueue', { id }, true, project.id, relay)
    expect(sent).toEqual([{ module: ME, project: project.id, pressed: true, method: 'spaces.unqueue', params: { id } }])

    /* A module's server: declined in the method's own words, for spaces.parent too — the one rule of SPACE_PRESSED_METHODS. */
    const server = serverAskDesk({ known: () => true, originOf: async () => null, may: () => true, projectAt: () => project.path, answer: () => ({ ok: true, data: {} }) as never })
    const ask = async (method: string, params: Record<string, unknown>) => {
      const response = await server.route(new Request(`http://x${SERVER_ASK_PATH}`, { method: 'POST', body: JSON.stringify({ module: ME, pass: 'p'.repeat(43), project: project.path, method, params }) }), new URL(`http://x${SERVER_ASK_PATH}`))
      return (await response!.json()) as { ok: boolean; data?: unknown }
    }
    expect(spacesUnqueueResult.parse((await ask('spaces.unqueue', { id: 'q1' })).data)).toEqual({ outcome: 'declined', why: SPACE_EDIT_SAYS.serverUnqueue })
    expect(spacesParentResult.parse((await ask('spaces.parent', { space: [], runs: false })).data).why).toBe(SPACE_EDIT_SAYS.serverParent)
  })
})

describe('news', () => {
  test('told when a start is queued, started, refused or cancelled, and when a limit changes', async () => {
    store.of(project.id, [])
    const told = () => {
      const was = changed
      changed = 0
      return was
    }
    await queue(['auth'], 'Later')
    expect(told()).toBeGreaterThan(0)
    await queue(['ci'], 'Release')
    told()
    /* Refused at the door (a run that failed early has a row). */
    answers = [{ outcome: 'declined', why: 'Not here.' }]
    expect((await orchestration.startInSpace(rootHere(), { role: 'none' }, { space: ['auth'], title: 'Nope', brief: 'No.' })).failed).toBe(true)
    expect(told()).toBe(1)
    /* The queue drains: one starts, the next is refused and leaves it. */
    const parent = store.find(project.id, [])!
    store.seen(parent.id, AGENT, 'c-root', 't'.repeat(32))
    const started = run(['auth'], 'Later', parent.id)
    answers = [{ outcome: 'started', row: started, why: '' }, { outcome: 'declined', why: 'Gone.' }]
    expect(await orchestration.drain(project, parent.id)).toBe(1)
    expect(told()).toBe(2)
    expect(read().waiting).toEqual([])
    /* Cancelled. */
    await queue(['ci'], 'Again')
    told()
    await runs.unqueue(project, { id: read().waiting[0]!.id })
    expect(told()).toBeGreaterThan(0)
    /* A limit changed. */
    orchestration.configure(project, { atWork: 4 })
    expect(told()).toBe(1)
  })
})

describe('spaces.runs everywhere (protocol 2.168.0)', () => {
  /** A second project this host holds, with nothing running: left out of `projects`. */
  const another = (): Project => {
    const added = addProject(db, mkdtempSync(join(root, 'other-')), 'Other', true)
    if (!added.ok) throw new Error(added.why)
    return added.project
  }
  const machineWide = (open: Project | null, held: Project[]) => {
    const wide = new SpaceRuns({ store, starts, orchestration, runState: (_project, start) => looks.get(start), projectAt: (at) => held.find((one) => one.path === at) ?? null, projects: () => held, nameOf: (module) => module, changed: () => {} })
    return { wide, said: () => spacesRunsResult.parse(wide.everywhere(open?.path ?? null)) }
  }

  test('every project’s runs and waiting starts, each marked with its project; projects by name with their own limits; none of a project with nothing', async () => {
    const parent = store.of(project.id, []).id
    store.setSettings(project.id, { atWork: 2 })
    run(['auth', 'login'], 'Login form', parent)
    await queue(['auth'], 'Later')
    const other = another()
    const { said } = machineWide(other, [project, other])
    const got = said()
    expect(project.uid).toBeTruthy()
    expect(got.runs.map((one) => [one.title, one.project])).toEqual([['Login form', project.uid!]])
    expect(got.waiting.map((one) => [one.title, one.project])).toEqual([['Later', project.uid!]])
    expect(got.projects).toEqual([{ id: project.uid!, name: project.name, limits: expect.objectContaining({ atWork: 2 }) }])
    /* `limits` is the open project's own. */
    expect(got.limits.atWork).toBe(store.settings(other.id).atWork)
  })

  test('with no project open, the defaults stand as `limits`; the answer goes through the answers table', async () => {
    const { said, wide } = machineWide(null, [project])
    expect(said().limits).toEqual({ atWork: ORCHESTRATOR_SETTINGS.atWork.default, startsAnHour: ORCHESTRATOR_SETTINGS.startsAnHour.default, depth: ORCHESTRATOR_SETTINGS.depth.default, queued: ORCHESTRATION.QUEUED })
    const spaces = { tree: () => null, links: () => null, states: async () => null, runsEverywhere: (root: string | null) => wide.everywhere(root) }
    const answered = await answerCall(ME, 'spaces.runs', { everywhere: true }, { knownModule: (id) => id === ME, grants: { may: (_m, capability) => capability === 'spaces:read' }, root: null, spaces })
    expect(answered.ok).toBe(true)
    if (answered.ok) expect(spacesRunsResult.parse(answered.data).projects).toEqual([])
  })

  test('a cancel from a machine-wide list finds its start in whichever project holds it', async () => {
    store.of(project.id, [])
    await queue(['auth'], 'Later')
    const other = another()
    const { wide, said } = machineWide(other, [project, other])
    const [waiting] = said().waiting
    /* Asked while another project is open: still the start of the project that holds it. */
    expect(await wide.unqueue(other, { id: waiting!.id })).toEqual({ outcome: 'changed', why: '' })
    expect(said().waiting).toEqual([])
  })
})
