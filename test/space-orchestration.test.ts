import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, type ActivityItem, type AgentTasks, type SpaceNode, type StepsStatusResult } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import { Adoption } from '../server/agents/adoption.ts'
import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { OrchestratorStore } from '../server/agents/orchestrator/store.ts'
import { FRESH_AFTER_MS, ORCHESTRATING_MODULE, PROPOSAL_CHOICES, PROPOSE_SAYS, SpaceOrchestrating, proposalId, type Swept } from '../server/agents/orchestrator/sweep.ts'
import { HOST_ASKER, ServiceCalls } from '../server/agents/serviceCalls.ts'
import type { StepAt } from '../server/agents/stepFolders.ts'
import { askBrief, BRIEF_SAYS, STEPS_BRIEF } from '../server/agents/stepsBrief.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { ensureDoorPlaces, type Here } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { writeStartsMost } from '../server/settings/startsRule.ts'
import { START_SAYS, type StartsRule } from '../src/shared/serviceCalls.ts'
import type { MapEdge, MapNode, MapRead } from '../src/shared/map.ts'

/**
 * A space's own orchestrating (host E): a top-level space turned on starts each ready step of its plan by itself,
 * left alone to the end — A; B and C after A; D after B and C; E after D — with a stand-in agent module answering
 * starts over real HTTP, a stand-in plan module saying each brief over real HTTP and asking whether the host vouched,
 * and a stand-in tracker merging each run's change once it finished its turn. And every "never": while off, under
 * Never, at boot before the facts are fresh, a space that is not a step, a step another start is for, twice; each
 * failure one Inbox line; stacked starts on a link marked so; proposals the person answers. Scratch everything, OS
 * ports, a fake clock.
 */

const PLANNER = 'stand.planner'
const AGENT = 'stand.one'
const TASKS: AgentTasks = { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}' }
const STEPS = ['a', 'b', 'c', 'd', 'e'] as const
type Step = (typeof STEPS)[number]
const AFTER: Record<Step, Step[]> = { a: [], b: ['a'], c: ['a'], d: ['b', 'c'], e: ['d'] }
const TREE: SpaceNode[] = [
  { id: 'work', name: 'Work', children: [] },
  { id: 'noise', name: 'Noise', children: [{ id: 'x', name: 'X', children: [] }] },
  { id: 'lib', name: 'Lib', children: [] },
]
const iso = (at: number) => new Date(at).toISOString()

let folder: string
let db: Database
let project: Project
let now: number
let rule: StartsRule
let agent: ReturnType<typeof Bun.serve>
let planner: ReturnType<typeof Bun.serve>
let briefs: { body: Record<string, unknown>; caller: string | null }[]
let briefsOff: boolean
let starts: AgentStarts
let calls: ServiceCalls
let store: OrchestratorStore
let orchestration: Orchestration
let inbox: Inbox
let sweep: SpaceOrchestrating
let runs: number
/** Each started step's run, as the stand-ins say it: finished or working, and its change. */
let world: Map<string, { state: 'working' | 'finished'; change: 'open' | 'merged' | 'closed' }>
let extraEdges: MapEdge[]
let lib: { row: number; branch: string; change: 'open' | 'closed' } | null
let made: Map<string, string | undefined>
let listed: ActivityItem[]
let said: { to: { module: string; session: string }; body: string }[]

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'space-orchestration-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const root = mkdtempSync(join(folder, 'thesis-'))
  /* The plan's steps as its publisher's answer on disk says them: what `propose_orchestration` reads for "has steps". */
  mkdirSync(join(root, '.kehikot', 'kehikko', 'epics'), { recursive: true })
  const added = addProject(db, root, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  rule = 'limits'
  runs = 0
  world = new Map()
  extraEdges = []
  lib = null
  made = new Map()
  listed = []
  said = []
  briefs = []
  briefsOff = false
  agent = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      await request.json()
      runs += 1
      return Response.json({ outcome: 'started', session: `c-run-${runs}`, pending: false })
    },
  })
  /* The plan module: its brief, only for the host's own ask (`vouchHost` asks the host about the pass; here, the same process minted it). */
  planner = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const caller = request.headers.get('x-kehikot-caller')
      if (caller !== 'kehikko' || !spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false, error: 'Only Kehikot itself may ask this.' }, { status: 403 })
      const body = (await request.json()) as Record<string, unknown>
      briefs.push({ body, caller })
      return Response.json({ title: `Step ${String(body.step).toUpperCase()}`, brief: `> Do step ${String(body.step)} of ${String(body.epic)}.` })
    },
  })
  writeStartsMost(db, { running: 2, hour: 30 })
  boot()
})

afterEach(() => {
  sweep.close()
  agent.stop(true)
  planner.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const stepOf = (row: StartRow): string | null => row.step?.id ?? null
const rowsFor = (id: string) => starts.since(project.id, 0).filter((row) => row.outcome !== 'failed' && stepOf(row) === id && row.step?.epic === 'work')
const merged = (id: string) => world.get(id)?.change === 'merged'

function boot(): void {
  starts = new AgentStarts(db, () => now)
  const providers = (service: string) =>
    service === AGENT_TASKS ? [{ module: AGENT, name: 'One', placed: null, descriptor: TASKS }] : service === STEPS_BRIEF && !briefsOff ? [{ module: PLANNER, name: 'Planner', placed: null, descriptor: { brief: '/api/brief' } }] : []
  const adoption = new Adoption({
    db,
    notices: { seen: () => null, track: () => null },
    entry: () => null,
    pathOf: () => null,
    epics: () => [],
    rows: () => [],
    editRef: () => ({ outcome: 'declined', why: '' }),
    providers,
    originOf: async () => null,
    agentsOn: () => ({ agents: [AGENT], primary: null }),
    changed: () => {},
  })
  calls = new ServiceCalls({
    starts,
    known: () => false,
    may: () => true,
    nameOf: (module) => (module === AGENT ? 'One' : module === PLANNER ? 'Planner' : module),
    pathOf: (id) => (id === project.id ? project.path : null),
    kehikkoAt: () => ({ id: 7, key: 'wide', name: 'Wide' }),
    taskAgent: (id, root, kehikko) => adoption.taskAgent(id, root, kehikko),
    providers,
    originOf: async (module) => (module === AGENT ? `http://127.0.0.1:${agent.port}` : null),
    wake: async () => ({ ok: true }),
    resolve: async () => ({ here: null }),
    uidOf: () => project.uid!,
    rule: () => rule,
    /* A run is at work until its change merged (the stand-in tracker's word). */
    atWork: async (one) => {
      const row = starts.since(project.id, 0).find((r) => r.token === one.token)
      return row && stepOf(row) && merged(stepOf(row)!) ? 'no' : 'unknown'
    },
    list: () => {},
    failed: () => {},
    news: () => {},
    makingAnswerMs: 2000,
    orchestrator: (id) => orchestration.of(id),
    steps: {
      read: (_project, module, body) => {
        const step = body.step as { epic: string; id: string } | undefined
        if (!step) return { ok: true, at: null }
        return { ok: true, at: { step: { module, epic: step.epic, id: step.id }, title: `Step ${step.id}`, under: [step.epic, step.id] } satisfies StepAt }
      },
      offer: async () => {
        throw new Error('no dialog here')
      },
      make: async (_project, at, _by, onBranch) => {
        made.set(at.step.id, onBranch)
        return { ok: true, space: [...at.under], checkout: { id: null, folder: join(folder, at.step.id), branch: `space/${at.step.id}`, outcome: 'made' } }
      },
    },
  })
  store = new OrchestratorStore(db, () => now)
  inbox = new Inbox(db, () => now)
  orchestration = new Orchestration({
    store,
    starts,
    calls,
    projectById: (id) => (id === project.id ? project : null),
    mapOn: () => true,
    rule: () => rule,
    tree: () => TREE,
    entries: () => [],
    nameOf: (module) => (module === AGENT ? 'One' : module),
    changed: () => {},
    orchestrating: () => sweep,
  })
  sweep = new SpaceOrchestrating({
    store,
    starts,
    start: (ask) => calls.sweep(ask),
    projectById: (id) => (id === project.id ? project : null),
    tree: () => TREE,
    map: async () => mapOf(),
    status: async (_root, epic) => statusOf(epic),
    brief: (at, epic, step) =>
      askBrief({ providers: (service) => providers(service), originOf: async (module) => (module === PLANNER ? `http://127.0.0.1:${planner.port}` : null) }, { root: at.path, epic, step, plan: 'Planner' }),
    orchestrator: (id) => orchestration.of(id),
    rule: () => rule,
    mapOn: () => true,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    inbox: (id, items) => {
      listed = items
      inbox.report(id, ORCHESTRATING_MODULE, 'Kehikot', items, { origin: 'host' })
    },
    entry: (id, item) => inbox.entry(id, ORCHESTRATING_MODULE, item),
    say: (_id, to, body) => {
      said.push({ to, body })
      return { ok: true, id: said.length }
    },
    changed: () => {},
    now: () => now,
    timers: { set: () => 0, clear: () => {} },
  })
}

/** The Map as `readMap` would work it out from the world: a step with no start is a ghost, ready when what it comes after is done. */
function mapOf(): MapRead {
  const ghosts: MapNode[] = STEPS.filter((id) => rowsFor(id).length === 0).map((id) => ({
    key: `work/~${PLANNER}~${id}`,
    path: ['work', `~${PLANNER}~${id}`],
    name: `Step ${id.toUpperCase()}`,
    state: extraEdges.some((edge) => edge.to === `work/~${PLANNER}~${id}`) ? 'blocked' : AFTER[id].every(merged) ? 'ready' : 'blocked',
    why: '',
    ghost: true,
    step: { module: PLANNER, id },
    children: [],
  }))
  const node = (key: string, name: string, children: MapNode[] = []): MapNode => ({ key, path: key.split('/'), name, state: 'idle', why: '', children })
  return { project: project.id, on: true, links: { ok: true }, nodes: [node('work', 'Work', ghosts), node('noise', 'Noise', [node('noise/x', 'X')]), node('lib', 'Lib')], edges: extraEdges, unfolded: ['work'] }
}

/** `steps.status` of the plan, as the stand-ins say it. */
function statusOf(epic: string): StepsStatusResult {
  if (epic === 'lib') {
    const row = lib ? starts.get(lib.row) : null
    return {
      epic,
      steps: row ? [{ module: PLANNER, id: 'z', turn: 'you', refs: [{ ref: 'gh#9', state: lib!.change }], runs: [{ agent: { module: AGENT, name: 'One' }, at: iso(row.at), state: 'finished', branch: lib!.branch }] }] : [],
    } as unknown as StepsStatusResult
  }
  return {
    epic,
    steps: STEPS.map((id) => {
      const rows = rowsFor(id)
      const run = world.get(id)
      const turn = merged(id) ? 'done' : run ? (run.state === 'finished' ? 'you' : 'agent') : rows.length ? 'agent' : AFTER[id].every(merged) ? 'idle' : 'blocked'
      return { module: PLANNER, id, turn, refs: run ? [{ ref: `gh#${id}`, state: run.change }] : [], runs: rows.map((row) => ({ agent: { module: AGENT, name: 'One' }, at: iso(row.at), state: run?.state ?? 'working', branch: `space/${id}` })) }
    }),
  } as unknown as StepsStatusResult
}

/** Past the boot's freshness, then one sweep. */
async function swept(): Promise<Swept> {
  now += FRESH_AFTER_MS + 1
  const got = await sweep.sweep(project.id)
  if (!got) throw new Error('nothing was swept')
  return got
}

/** The stand-in tracker: every run that started finishes its turn and its change is merged (CI and auto-merge). */
function finishAll(): void {
  for (const id of STEPS) if (rowsFor(id).length && !merged(id)) finish(id)
}

/** One run finished its turn and its change merged; its conversation has called Kehikot by now, so its token is bound. */
function finish(id: string, change: 'merged' | 'open' = 'merged'): void {
  world.set(id, { state: 'finished', change })
  for (const row of rowsFor(id)) if (!row.token) starts.bound(row.id, `token-${String(row.id).padStart(26, '0')}`)
}

const hereOf = (conversation: string): Here => ({ token: `token-${conversation.padStart(26, '0')}`, via: 'token', module: AGENT, conversation, project, epic: 'work', parts: [], key: 'wide', canvas: null, space: ['work'] })

describe('left alone, a space’s own orchestrating runs its plan to the end', () => {
  test('A, then B and C, then D, then E — each started once, by the host, with the plan’s brief', async () => {
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    const order: string[][] = []
    for (let round = 0; round < 8 && order.flat().length < STEPS.length; round++) {
      const got = await swept()
      order.push(got.started.map((one) => one.step).sort())
      finishAll()
    }
    expect(order.filter((one) => one.length)).toEqual([['a'], ['b', 'c'], ['d'], ['e']])
    for (const id of STEPS) expect(rowsFor(id).length).toBe(1)
    /* Asked by the host, never a conversation; within the person's limits for conversations; no tree. */
    expect(starts.since(project.id, 0).every((row) => row.asker?.module === HOST_ASKER && row.tree === null)).toBe(true)
    /* The brief is the plan module's own, asked as the host, of that module alone. */
    expect(briefs.map((one) => one.body.step)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(briefs.every((one) => one.caller === 'kehikko' && one.body.epic === 'work' && one.body.project === project.path)).toBe(true)
    /* Nothing more once all are done; the noise space started nothing. */
    expect((await swept()).started).toEqual([])
    expect(starts.since(project.id, 0).some((row) => row.step?.epic !== 'work')).toBe(false)
    expect(listed).toEqual([])
  })
})

describe('never', () => {
  test('never while off', async () => {
    expect(await sweep.sweep(project.id)).toBeNull()
    now += FRESH_AFTER_MS + 1
    expect(await sweep.sweep(project.id)).toBeNull()
    expect(runs).toBe(0)
  })

  test('nothing at boot until the facts are fresh', async () => {
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    expect(await sweep.sweep(project.id)).toBeNull()
    expect(runs).toBe(0)
    expect((await swept()).started.map((one) => one.step)).toEqual(['a'])
  })

  test('never under Never', async () => {
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    rule = 'never'
    expect((await swept()).started).toEqual([])
    expect(runs).toBe(0)
  })

  test('never a space that is not a step: a nested space turned on starts nothing', async () => {
    store.setSpaceOrchestration(project.id, ['noise', 'x'], true, 'person')
    expect((await swept()).started).toEqual([])
    expect(runs).toBe(0)
  })

  test('never a step another start is for within ten minutes, the orchestrator’s among them; never twice', async () => {
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    /* Someone started A a moment ago (here: by the person's press). */
    starts.byPerson({ project: project.id, module: PLANNER, asker: null, agent: { module: AGENT, name: 'One' }, title: 'A by hand', brief: 'b', place: null, folder: project.path, step: { module: PLANNER, epic: 'work', id: 'a' } })
    const first = await swept()
    expect(first.started).toEqual([])
    expect(runs).toBe(0)
    /* Even were the Map and the plan a moment behind (a ghost, turn idle), the one window over every start holds. */
    sweep.close()
    const behind = new SpaceOrchestrating({
      ...(sweep as unknown as { deps: ConstructorParameters<typeof SpaceOrchestrating>[0] }).deps,
      map: async () => {
        const map = mapOf()
        map.nodes[0]!.children.unshift({ key: `work/~${PLANNER}~a`, path: ['work', `~${PLANNER}~a`], name: 'Step A', state: 'ready', why: '', ghost: true, step: { module: PLANNER, id: 'a' }, children: [] })
        return map
      },
      status: async (_root, epic) => {
        const said = statusOf(epic)
        return { ...said, steps: said.steps.map((one) => (one.id === 'a' ? { ...one, turn: 'idle' } : one)) } as StepsStatusResult
      },
      now: () => now,
    })
    now += FRESH_AFTER_MS + 1
    const again = await behind.sweep(project.id)
    expect(again?.started).toEqual([])
    expect(again?.skipped).toContainEqual({ step: 'Step A', why: 'a start is for it already' })
    expect(runs).toBe(0)
    behind.close()
  })

  test('never a step whose turn is not known', async () => {
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    sweep.close()
    const blind = new SpaceOrchestrating({ ...(sweep as unknown as { deps: ConstructorParameters<typeof SpaceOrchestrating>[0] }).deps, status: async () => null, now: () => now })
    now += FRESH_AFTER_MS + 1
    const got = await blind.sweep(project.id)
    expect(got?.started).toEqual([])
    expect(got?.skipped[0]?.why).toBe('its turn is not known')
    blind.close()
  })
})

describe('each failure is one line in the Inbox', () => {
  test('a plan with no brief: one line, not asked again within the hour, gone when it is off', async () => {
    briefsOff = true
    boot()
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    await swept()
    expect(listed.map((one) => one.label)).toEqual(['Step A in Work is ready; start it yourself'])
    expect(listed[0]!.detail).toBe(BRIEF_SAYS.none('Planner'))
    const first = listed[0]!.id
    await swept()
    expect(listed.map((one) => one.id)).toEqual([first])
    expect(runs).toBe(0)
    sweep.setByPerson(project.id, ['work'], false)
    expect(listed).toEqual([])
  })

  test('a limit reached: one line, and the step starts when a run ends', async () => {
    writeStartsMost(db, { running: 1, hour: 30 })
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    await swept()
    finish('a')
    /* B starts, C waits for the limit. */
    const second = await swept()
    expect(second.started.map((one) => one.step)).toEqual(['b'])
    expect(listed.length).toBe(1)
    expect(listed[0]!.label).toStartWith('Work waits to start more of its steps:')
    finish('b')
    const third = await swept()
    expect(third.started.map((one) => one.step)).toEqual(['c'])
    expect(listed).toEqual([])
  })
})

describe('a space the orchestrator turned on', () => {
  test('its starts are the orchestrator’s tree, held to its limits; stopped, it starts nothing', async () => {
    orchestration.configure(project, { space: ['lib'] })
    store.bind(project.id, AGENT, 'c-orch')
    store.setSpaceOrchestration(project.id, ['work'], true, 'orchestrator')
    const got = await swept()
    expect(got.started.map((one) => one.step)).toEqual(['a'])
    expect(starts.get(got.started[0]!.start)?.tree).toBe(project.id)
    store.stop(project.id)
    finish('a')
    const after = await swept()
    expect(after.started).toEqual([])
    expect(listed.some((one) => one.label.includes('could not start'))).toBe(true)
  })
})

describe('stacked starts, on a link marked so', () => {
  test('a step blocked only by a stacked link starts on the blocker’s unmerged branch; told once when that change is closed', async () => {
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    /* Lib's run finished its turn, its change open on space/z. */
    const blocker = starts.byPerson({ project: project.id, module: PLANNER, asker: null, agent: { module: AGENT, name: 'One' }, title: 'Z', brief: 'z', place: { epic: 'lib', parts: [], kehikko: null, space: ['lib'] }, folder: project.path, step: { module: PLANNER, epic: 'lib', id: 'z' } })
    starts.made(blocker.row.id, { space: ['lib', 'z'], checkout: null, place: { epic: 'lib', parts: [], kehikko: null, space: ['lib', 'z'] }, works: '' })
    lib = { row: blocker.row.id, branch: 'space/z', change: 'open' }
    extraEdges = [{ key: 'lib>a', from: 'lib', to: `work/~${PLANNER}~a`, kind: 'blocks', source: 'link', stacked: true }]
    const got = await swept()
    expect(got.started).toEqual([{ space: 'work', step: 'a', start: expect.any(Number), stacked: true }])
    expect(made.get('a')).toBe('space/z')
    /* Not stacked: it would wait. */
    extraEdges = [{ key: 'lib>b', from: 'lib', to: `work/~${PLANNER}~b`, kind: 'blocks', source: 'link' }]
    finish('a')
    const plain = await swept()
    expect(plain.started.map((one) => one.step)).toEqual(['c'])
    /* The blocker's change closed unmerged: the stacked run is told once. */
    lib.change = 'closed'
    await swept()
    await swept()
    const notes = said.filter((one) => one.body.includes('closed unmerged'))
    expect(notes.length).toBe(1)
    expect(notes[0]!.to.module).toBe(AGENT)
  })
})

describe('proposals: only the person’s press turns it on', () => {
  /** The sweep, told that Work's plan has five steps and the others none. */
  function withSteps(): SpaceOrchestrating {
    sweep.close()
    sweep = new SpaceOrchestrating({ ...(sweep as unknown as { deps: ConstructorParameters<typeof SpaceOrchestrating>[0] }).deps, planSteps: (_root, epic) => (epic === 'work' ? 5 : 0) })
    return sweep
  }

  test('refused in words: no conversation, nested, no steps, Never, already on, twice a day, one open for the space', () => {
    withSteps()
    const here = hereOf('c-asker')
    expect(sweep.propose(null, { space: 'work', why: 'w' }).text).toBe(PROPOSE_SAYS.noConversation)
    expect(sweep.propose(here, { space: 'noise/x', why: 'w' }).text).toBe(PROPOSE_SAYS.nested('Noise › X'))
    expect(sweep.propose(here, { space: 'lib', why: 'w' }).text).toBe(PROPOSE_SAYS.noSteps('Lib'))
    expect(sweep.propose(here, { space: 'work', why: '' }).text).toBe(PROPOSE_SAYS.why)
    rule = 'never'
    expect(sweep.propose(here, { space: 'work', why: 'w' }).text).toBe(PROPOSE_SAYS.never)
    rule = 'limits'
    expect(sweep.propose(here, { space: 'work', why: 'The plan is clear and CI merges.' }).failed).toBe(false)
    expect(sweep.propose(here, { space: 'work', why: 'again' }).text).toBe(PROPOSE_SAYS.asked)
    expect(sweep.propose(hereOf('c-other'), { space: 'work', why: 'me too' }).text).toBe(PROPOSE_SAYS.open('Work'))
    /* Nothing was turned on by proposing. */
    expect(store.spaceOrchestration(project.id, ['work'])).toBeNull()
    store.setSpaceOrchestration(project.id, ['work'], true, 'person')
    expect(sweep.propose(hereOf('c-third'), { space: 'work', why: 'w' }).text).toBe(PROPOSE_SAYS.on('Work'))
  })

  test('one item of Kehikot’s own; Turn on turns it on as the person’s and tells the proposer at once', () => {
    withSteps()
    sweep.propose(hereOf('c-asker'), { space: 'work', why: 'The plan is clear and CI merges.' })
    expect(listed.length).toBe(1)
    expect(listed[0]!.question?.choices).toEqual([PROPOSAL_CHOICES.yes, PROPOSAL_CHOICES.no])
    expect(listed[0]!.question?.text).toContain('Its reason, in its words: “The plan is clear and CI merges.”')
    const entry = inbox.entry(project.id, ORCHESTRATING_MODULE, listed[0]!.id)!
    const got = sweep.answer(project.id, entry, PROPOSAL_CHOICES.yes)
    expect(got).toMatchObject({ ok: true })
    expect(store.spaceOrchestration(project.id, ['work'])).toEqual({ on: true, by: 'person' })
    expect(said.map((one) => one.to)).toEqual([{ module: AGENT, session: 'c-asker' }])
    expect(said[0]!.body).toContain('turned Work’s own orchestrating on')
    /* It leaves the view at once. */
    expect(listed).toEqual([])
  })

  test('Dismiss, or putting the item away, declines it and tells the proposer why', () => {
    withSteps()
    sweep.propose(hereOf('c-asker'), { space: 'work', why: 'w' })
    const entry = inbox.entry(project.id, ORCHESTRATING_MODULE, proposalId(Number(listed[0]!.id.split(':')[1])))!
    expect(sweep.answer(project.id, entry, PROPOSAL_CHOICES.no)).toMatchObject({ ok: true })
    expect(store.spaceOrchestration(project.id, ['work'])).toBeNull()
    expect(said[0]!.body).toContain('dismissed your proposal')
    expect(listed).toEqual([])
    /* Put away in the Inbox: the same. */
    now += 25 * 3_600_000
    sweep.propose(hereOf('c-asker'), { space: 'work', why: 'w' })
    inbox.dismiss(project.id, [{ module: ORCHESTRATING_MODULE, id: listed[0]!.id }])
    sweep.say(project.id)
    expect(said.length).toBe(2)
    expect(said[1]!.body).toContain('dismissed your proposal')
    expect(listed).toEqual([])
  })

  test('the person turning off what the orchestrator turned on takes that act back, and it is told once', () => {
    orchestration.configure(project, { space: ['lib'] })
    store.bind(project.id, AGENT, 'c-orch')
    store.setSpaceOrchestration(project.id, ['work'], true, 'orchestrator')
    const line = store.log(project.id, 'orchestration', 'Turned Work’s own orchestrating on', { space: ['work'], was: null, by: 'person' })
    expect(orchestration.setOrchestrating(project, 'work', false)).toEqual({ ok: true })
    expect(store.spaceOrchestration(project.id, ['work'])).toEqual({ on: false, by: 'person' })
    expect(store.logLine(project.id, line)?.takenBack).not.toBeNull()
    expect(store.events(project.id, 'taken-back').map((one) => one.body)).toEqual([{ act: String(line), kind: 'orchestration' }])
    expect(orchestration.view(project).orchestrating).toEqual([])
  })
})

test('Kehikot asks a plan module for a brief only as itself, and only of the module that keeps the plan', async () => {
  const providers = () => [{ module: 'stand.other', name: 'Other', placed: null, descriptor: { brief: '/api/brief' } }]
  const got = await askBrief({ providers, originOf: async () => `http://127.0.0.1:${planner.port}` }, { root: project.path, epic: 'work', step: { module: PLANNER, id: 'a' }, plan: 'Planner' })
  expect(got).toEqual({ ok: false, why: BRIEF_SAYS.none('Planner'), none: true })
  expect(briefs).toEqual([])
  /* A plain request with no pass is refused by the plan module. */
  const plain = await fetch(`http://127.0.0.1:${planner.port}/api/brief`, { method: 'POST', body: '{}' })
  expect(plain.status).toBe(403)
})

test('read_map says which spaces start their own steps, and who turned each on', async () => {
  const { mapText } = await import('../server/mcp/tools/map.ts')
  const map = mapOf()
  map.nodes[0]!.orchestrating = 'orchestrator'
  map.nodes[2]!.orchestrating = 'person'
  const text = mapText(map, null, 'thesis')
  expect(text).toContain('- Work (work): idle —  Its own orchestrating is on (the orchestrator turned it on): Kehikot starts its plan’s ready steps.')
  expect(text).toContain('Its own orchestrating is on (the person’s)')
})

test('never in a project this host does not hold', async () => {
  store.setSpaceOrchestration(project.id, ['work'], true, 'person')
  rule = 'limits'
  const got = await (async () => {
    const r = await calls.sweep({ project: project.id + 999, step: { module: PLANNER, epic: 'work', id: 'a' }, title: 't', brief: 'b', tree: false })
    return r
  })()
  expect(got).toEqual({ outcome: 'declined', why: START_SAYS.noProject })
})

