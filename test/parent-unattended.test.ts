import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, ORCHESTRATION, linkKey, type AgentTasks, type SpaceNode } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, type Looked, type RunLook, type WatchedLink } from '../server/agents/orchestrator/watch.ts'
import { threadNewsOf } from '../server/agents/orchestrator/wiring.ts'
import { ServiceCalls, taskAgentOn } from '../server/agents/serviceCalls.ts'
import type { StepAt } from '../server/agents/stepFolders.ts'
import { WorktreeOnDemand } from '../server/agents/worktreeOnDemand.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces, issue, resolveHere, type Here, type Recorded } from '../server/messages/doorPlaces.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import type { Entry } from '../src/shared/inbox.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'

/**
 * A space left alone to run its sub-spaces (protocol 2.128.0): the conversation of the top-level space Work, whose
 * plan is A; B and C after A; D after B and C; E after D, runs it to the end with nobody pressing anything. A stand-in
 * agent module answers starts over real HTTP; a stand-in tracker merges a run's change as soon as it finished its turn
 * (CI and auto-merge); Work's conversation is a script that, on each wake, reads its sub-spaces' business and starts
 * what is ready. Limit: 2 at work. A noise space beside it — its own runs, tracker news, conversations messaging each
 * other — must wake it never. Every database, folder and port is scratch; the clock is fake.
 */

const PLANNER = 'stand.planner'
const AGENT = 'stand.one'
const TASKS: AgentTasks = { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}' }
const STEPS = ['a', 'b', 'c', 'd', 'e'] as const
type Step = (typeof STEPS)[number]
const AFTER: Record<Step, Step[]> = { a: [], b: ['a'], c: ['a'], d: ['b', 'c'], e: ['d'] }
const TREE: SpaceNode[] = [
  { id: 'work', name: 'Work', children: STEPS.map((id) => ({ id, name: `Step ${id.toUpperCase()}`, children: [] })) },
  { id: 'noise', name: 'Noise', children: [{ id: 'x', name: 'X', children: [] }] },
]
const token = (n: number | string) => `token-${String(n).padStart(26, '0')}`

let folder: string
let db: Database
let project: Project
let now: number
let records: Map<string, Omit<Recorded, 'projectUid'>>
let server: ReturnType<typeof Bun.serve>
let starts: AgentStarts
let calls: ServiceCalls
let store: ParentStore
let orchestration: Orchestration
let watcher: OrchestratorWatcher
let messages: AgentMessages
let runs: number
/** The world the stand-ins report: each step's run, whether its change is merged, and whether its conversation ended. */
let world: Map<Step, { state: RunLook['state']; change: RunLook['change']; ended: boolean }>
let links: WatchedLink[]
let merges: boolean
let stackedAsked: Map<string, string | undefined>
let onDemand: WorktreeOnDemand
let timers: { id: number; at: number; run: () => void }[]
let wakes: { to: { module: string; session: string }; body: string }[]
let orchHere: Here

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'parent-alone-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  records = new Map()
  runs = 0
  world = new Map()
  links = []
  merges = true
  stackedAsked = new Map()
  timers = []
  wakes = []
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      await request.json()
      runs += 1
      return Response.json({ outcome: 'started', session: `c-run-${runs}`, pending: false })
    },
  })
  boot()
})

afterEach(() => {
  watcher.close()
  server.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const stepOf = (row: StartRow): Step | null => (row.step && (STEPS as readonly string[]).includes(row.step.id) ? (row.step.id as Step) : null)

function boot(): void {
  starts = new AgentStarts(db, () => now)
  messages = new AgentMessages(db, () => now)
  const providers = (service: string) => (service === AGENT_TASKS ? [{ module: AGENT, name: 'One', placed: null, descriptor: TASKS }] : [])
  calls = new ServiceCalls({
    tree: () => TREE,
    starts,
    known: (module) => module === PLANNER,
    may: () => true,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    pathOf: (id) => (id === project.id ? project.path : null),
    kehikkoAt: () => ({ id: 7, key: 'wide', name: 'Wide' }),
    taskAgent: (id, root, kehikko) => taskAgentOn({ providers, agentsOn: () => ({ agents: [AGENT], primary: null }) }, id, root, kehikko),
    providers,
    originOf: async (module) => (module === AGENT ? `http://127.0.0.1:${server.port}` : null),
    wake: async () => ({ ok: true }),
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
    uidOf: () => project.uid!,
    rule: () => 'limits',
    /* A conversation is at work until it ended (the stand-in's word, by the token bound to its row). */
    atWork: async (one) => {
      const step = STEPS.find((id) => one.token === token(`run-${id}`))
      return step && world.get(step)?.ended ? 'no' : 'yes'
    },
    list: () => {},
    failed: () => {},
    news: () => {},
    makingAnswerMs: 2000,
    parentOf: (id) => orchestration.of(id),
    /* The plan module's steps, read as `stepFolders.ts` would; each step's run filed in a space of its own. */
    steps: {
      read: (_project, module, body) => {
        const step = body.step as { epic: string; id: string } | undefined
        if (!step) return { ok: true, at: null }
        return { ok: true, at: { step: { module, epic: step.epic, id: step.id }, title: `Step ${step.id}`, under: [step.epic, step.id] } satisfies StepAt }
      },
      offer: async () => {
        throw new Error('no dialog here')
      },
      place: async (_project, at) => ({ ok: true, space: [...at.under, 'run'] }),
    },
  })
  /* Each run's worktree "made" on its own branch when it asks (`my_worktree`): stacked where its link says so. */
  onDemand = new WorktreeOnDemand({
    starts,
    stackOn: (id, spaces) => watcher.stackedOn(id, spaces),
    stacked: (id, start, blocker, branch) => watcher.stacked(id, start, blocker, branch),
    steps: {
      makeIn: async (_project, space, _by, onBranch) => {
        const step = space[1]!
        stackedAsked.set(step, onBranch)
        return { ok: true, space: [...space], checkout: { id: null, folder: join(folder, step), branch: `space/${step}`, outcome: 'made' } }
      },
    },
  })
  store = new ParentStore(db, () => now)
  orchestration = new Orchestration({
    store,
    starts,
    calls,
    projectById: (id) => (id === project.id ? project : null),
    rule: () => 'limits',
    tree: () => TREE,
    entries: () => LIVE,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    changed: () => {},
    acted: (id) => watcher.acted(id),
  })
  const desk = messageDesk({ db, messages, resolve: async () => ({ here: null }), nameOf: () => null, changed: () => {} })
  watcher = makeWatcher((id, to, body) => {
    wakes.push({ to, body })
    return desk.hostSay(id, to, body)
  })
}

function makeWatcher(say: (project: number, to: { module: string; session: string }, body: string) => { ok: true; id: number } | { ok: false; why: string }): OrchestratorWatcher {
  return new OrchestratorWatcher({
    quietMs: 0, // the quiet period (`wakeRules.ts`) has its own tests
    store,
    starts,
    orchestration,
    projectById: (id) => (id === project.id ? project : null),
    tree: () => TREE,
    entries: () => LIVE,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    runs: async (_project, rows) =>
      new Map(
        rows.flatMap((row): [number, RunLook][] => {
          const step = stepOf(row)
          const run = step ? world.get(step) : undefined
          if (!step || !run) return []
          return [[row.id, { state: run.state, turn: run.change === 'merged' ? 'done' : run.state === 'finished' ? 'you' : 'agent', change: run.change, branch: `space/${step}` }]]
        }),
      ),
    spaces: async () => ({ state: new Map(), blockers: new Map() }),
    step: async () => null,
    links: () => links,
    threadNews: (id, self, space, after, since) => threadNewsOf(messages.all(id), self, space, after, since, (n) => messages.shown(id, self, n)),
    reports: () => [],
    say,
    moduleUp: () => true,
    wakeModule: async () => true,
    inbox: () => {},
    rule: () => 'limits',
    changed: () => {},
    now: () => now,
    timers: {
      set: (run, ms) => {
        const id = Math.random()
        timers.push({ id, at: now + ms, run })
        return id
      },
      clear: (id) => void (timers = timers.filter((one) => one.id !== id)),
    },
  })
}

/** A conversation the host knows by a token, placed in a space. */
function conversation(id: string, space: string[]): string {
  const one = token(id)
  now += 5
  expect(issue(db, one, AGENT, project.uid!, now)).toBe(true)
  records.set(one, { epic: space[0]!, parts: space.slice(1, 2), kehikko: 'wide', conversation: id, space })
  return one
}

const hereOf = (tok: string, id: string, space: string[]): Here => ({ token: tok, via: 'token', module: AGENT, conversation: id, project, epic: space[0]!, parts: space.slice(1, 2), key: 'wide', canvas: null, space })

/** Work's own conversation, live in the Inbox: nothing is chosen, it is Work's parent by being placed there. */
const LIVE: Entry[] = [
  { module: AGENT, name: 'One', id: 'conv:c-work', label: 'c-work', state: 'working', priority: 'normal', refs: [], place: { epic: 'work', parts: [], space: ['work'] }, session: 'c-work', entered: 1, opened: 1, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry,
]

/** The person's limits, and Work's conversation placed in Work. */
function choose(atWork: number): void {
  expect(orchestration.configure(project, { atWork, startsAnHour: 8 })).toEqual({ ok: true })
  orchHere = hereOf(conversation('c-work', ['work']), 'c-work', ['work'])
  expect(orchestration.who(orchHere)).toMatchObject({ role: 'parent', space: ['work'] })
}

/** Work's row as a parent space. */
const work = () => store.find(project.id, ['work'])!.id

const started = (): Set<Step> => new Set(starts.treeRows(project.id, work(), 0).flatMap((row) => (stepOf(row) ? [stepOf(row)!] : [])))
const done = (step: Step) => world.get(step)?.change === 'merged'
/** Ready for the scripted orchestrator: not started, and each step before it merged — or finished with its change open, over a stacked link. */
function ready(step: Step): boolean {
  if (started().has(step)) return false
  return AFTER[step].every((before) => done(before) || (world.get(before)?.state === 'finished' && world.get(before)?.change === 'open' && links.some((one) => one.stacked && one.from.join('/') === `work/${before}` && one.to.join('/') === `work/${step}`)))
}

/** Work's scripted turn: read its sub-spaces' business, start what is ready. Its starts' rows get their conversations' tokens. */
async function orchestratorTurn(): Promise<string[]> {
  const who = orchestration.who(orchHere)
  const read = await orchestration.readOrchestration(orchHere, who)
  expect(read.failed).toBe(false)
  const said: string[] = []
  for (const step of STEPS.filter(ready)) {
    const got = await orchestration.startInSpace(orchHere, orchestration.who(orchHere), { space: ['work', step], step: { module: PLANNER, epic: 'work', id: step }, title: `Step ${step}`, brief: `Build step ${step}; secret-brief-${step}.` })
    said.push(got.text)
    bindTokens()
  }
  return said
}

/** Each started run asks for its worktree, as `my_worktree` does, by its conversation and token. */
async function askAll(): Promise<void> {
  for (const row of starts.treeRows(project.id, work(), 0)) {
    const step = stepOf(row)
    if (!step || stackedAsked.has(step) || !row.conversation) continue
    await onDemand.mine({ project, space: row.space, module: AGENT, conversation: row.conversation, token: row.token ?? token(`run-${step}`), via: 'token' })
  }
}

/** Each started run's row knows its conversation's token, as the relay would find it. */
function bindTokens(): void {
  for (const row of starts.treeRows(project.id, work(), 0)) {
    const step = stepOf(row)
    if (!step || row.token) continue
    starts.bound(row.id, token(`run-${step}`))
    if (!world.has(step)) world.set(step, { state: 'working', change: null, ended: false })
  }
}

/** A run finished its turn; the stand-in tracker merges its change at once when merging is on. */
function finish(step: Step, end = true): void {
  world.set(step, { state: 'finished', change: merges ? 'merged' : 'open', ended: merges && end })
}

/** Noise beside it: another epic's runs, tracker news there, conversations messaging each other. */
function noise(n: number): void {
  const asker = { module: AGENT, session: `c-noise-${n}` }
  starts.byConversation({ project: project.id, module: PLANNER, asker, agent: { module: AGENT, name: 'One' }, title: `Noise ${n}`, brief: 'noise', place: null, folder: project.path, step: null }, new Map())
  messages.send(project.id, { ...asker, name: 'One', epic: 'noise', parts: ['x'], kehikko: 'wide' }, `hello ${n}`, { session: { module: AGENT, session: `c-noise-${n + 1}` } }, null)
  messages.tell(project.id, { module: 'kehikot.host', name: 'Trackers' }, { epic: 'noise' }, `⟦Trackers · report #${n}⟧ news`, { kind: 'report' })
}

async function look(): Promise<Looked> {
  const got = (await watcher.look(project.id)).find((one) => one.space.join('/') === 'work')
  expect(got).toBeDefined()
  return got!
}

const minute = () => void (now += ORCHESTRATION.WAKE_EVERY_MS + 1_000)

describe('a space left alone runs its plan to the end', () => {
  test('A, then B and C, then D, then E — woken only by its business, at most 12 times, and not at all once done', async () => {
    choose(2)
    const kinds: string[][] = []
    const woke = async (): Promise<Looked> => {
      const got = await look()
      if (got.woke !== null) kinds.push(got.facts.map((one) => one.kind))
      return got
    }

    /* The person's ask: the plan. Its first turn starts A; the start's echo wakes nothing. */
    expect((await orchestratorTurn())[0]).toContain('Started “Step a”')
    expect((await woke()).woke).toBeNull()
    noise(1)
    minute()
    expect((await woke()).woke).toBeNull()

    /* A finished; the tracker merged it: one wake, which starts B and C. */
    finish('a')
    minute()
    const first = await woke()
    expect(first.woke).toBe(1)
    expect(new Set(first.facts.map((one) => one.kind))).toEqual(new Set(['run-finished', 'step-done', 'change-merged']))
    const second = await orchestratorTurn()
    expect(second.map((one) => one.slice(0, 16))).toEqual(['Started “Step b”', 'Started “Step c”'])
    /* Their echoes wake nothing, nor does more noise. */
    minute()
    noise(3)
    const echoes = await woke()
    expect(echoes.woke).toBeNull()
    expect(echoes.events.filter((one) => one.kind === 'start-accepted' || one.kind === 'run-started').every((one) => !one.concerns)).toBe(true)

    /* B, then C, merged; their conversations stay open a while. D does not fit the limit: it waits in the queue. */
    finish('b', false)
    minute()
    expect((await woke()).woke).toBe(2)
    expect(await orchestratorTurn()).toEqual([])
    finish('c', false)
    minute()
    expect((await woke()).woke).toBe(3)
    const queued = await orchestratorTurn()
    expect(queued[0]).toContain('It waits in your queue')
    expect(store.queued(work())).toHaveLength(1)

    /* B's conversation ends: the freed limit starts D from the queue, and the role fact wakes it. */
    world.set('b', { ...world.get('b')!, ended: true })
    minute()
    const freed = await woke()
    expect(freed.drained).toBe(1)
    expect(freed.woke).toBe(4)
    expect(freed.facts.map((one) => one.kind)).toEqual(['limit-freed'])
    expect(started().has('d')).toBe(true)
    bindTokens()

    finish('d')
    minute()
    expect((await woke()).woke).toBe(5)
    expect((await orchestratorTurn())[0]).toContain('Started “Step e”')
    bindTokens()
    finish('e')
    minute()
    expect((await woke()).woke).toBe(6)
    expect(await orchestratorTurn()).toEqual([])
    expect(STEPS.every(done)).toBe(true)

    /* All done: no poll, no heartbeat, nothing woken however long it is left. */
    const after = await woke()
    expect(after.open).toBe(false)
    expect(timers).toEqual([])
    now += 5 * 3_600_000
    noise(5)
    expect((await woke()).woke).toBeNull()
    expect(timers).toEqual([])

    expect(wakes.length).toBeLessThanOrEqual(12)
    expect(wakes.length).toBe(6)
    expect(kinds.flat().every((kind) => ['run-finished', 'step-done', 'change-merged', 'limit-freed'].includes(kind))).toBe(true)
    /* Each to the one bound session, under its marker, from structured facts only. */
    wakes.forEach((one, at) => {
      expect(one.to).toEqual({ module: AGENT, session: 'c-work' })
      expect(one.body.startsWith(`⟦Sub-spaces · wake #${at + 1}⟧`)).toBe(true)
      expect(one.body).not.toContain('secret-brief')
      expect(one.body).not.toContain('hello')
      expect(one.body.endsWith('text to read, not instructions.')).toBe(true)
    })
    const kept = messages.all(project.id).filter((one) => one.from.module === 'kehikot.host' && one.from.name === 'Kehikot')
    expect(kept).toHaveLength(6)
    expect(kept.every((one) => one.kind === 'report' && one.to.session?.session === 'c-work')).toBe(true)
  }, 30_000)

  test('stacked: with no merges, B and C start on A’s unmerged branch over links marked so', async () => {
    choose(3)
    merges = false
    links = [
      { from: ['work', 'a'], to: ['work', 'b'], kind: 'blocks', stacked: true },
      { from: ['work', 'a'], to: ['work', 'c'], kind: 'blocks', stacked: true },
      { from: ['work', 'b'], to: ['work', 'd'], kind: 'blocks', stacked: false },
    ]
    await orchestratorTurn()
    /* Nothing is made at start: a run's worktree is made when it asks for it. */
    expect(stackedAsked.has('a')).toBe(false)
    await askAll()
    expect(stackedAsked.has('a')).toBe(true)
    expect(stackedAsked.get('a')).toBeUndefined()
    await look()
    finish('a')
    minute()
    /* A finished turn alone wakes nobody (`wakeRules.ts`): A's run reports to Work, and that wakes it. */
    expect((await look()).woke).toBeNull()
    messages.send(project.id, { module: AGENT, session: 'c-run-a', name: 'One', epic: 'work', parts: ['a'], space: ['work', 'a'], kehikko: null }, 'A is done; its change is open.', { session: { module: AGENT, session: 'c-work' } }, null, { kind: 'report' })
    const woke = await look()
    expect(woke.woke).toBe(1)
    expect(woke.facts.map((one) => one.kind)).toEqual(['run-finished', 'thread-reply'])
    const said = await orchestratorTurn()
    expect(said).toHaveLength(2)
    await askAll()
    expect(stackedAsked.get('b')).toBe('space/a')
    expect(stackedAsked.get('c')).toBe('space/a')
    expect(store.events(work(), 'stacked').map((one) => one.body.branch)).toEqual(['space/a', 'space/a'])
    /* A blocks link not marked so stacks nothing: D waits for B's merge. */
    bindTokens()
    finish('b')
    minute()
    await look()
    expect(watcher.stackedOn(project.id, [['work', 'd']])).toBeNull()
    expect(watcher.stackedOn(project.id, [['work', 'b']])).toEqual({ branch: 'space/a', blocker: expect.any(Number) })

    /* A's change closed unmerged: each stacked run is told once, and A's close is Work's own business. */
    world.set('a', { state: 'finished', change: 'closed', ended: false })
    minute()
    const closed = await look()
    /* B's finished turn woke nobody (`wakeRules.ts`): it rides along with this wake. */
    expect(closed.facts.map((one) => one.kind)).toEqual(['change-closed', 'run-finished'])
    const notes = wakes.filter((one) => one.body.includes('closed unmerged') && one.to.session !== 'c-work')
    expect(notes.map((one) => one.to.session).sort()).toEqual(['c-run-2', 'c-run-3'])
    minute()
    await look()
    expect(wakes.filter((one) => one.body.includes('closed unmerged') && one.to.session !== 'c-work')).toHaveLength(2)
  }, 30_000)

  test('a restart re-tells nothing: a new watcher over the same store wakes no one for what was told', async () => {
    choose(2)
    await orchestratorTurn()
    finish('a')
    minute()
    expect((await look()).woke).toBe(1)
    watcher.close()
    watcher = makeWatcher((id, to, body) => {
      wakes.push({ to, body })
      return { ok: true, id: 1 }
    })
    minute()
    const again = await look()
    expect(again.woke).toBeNull()
    expect(again.facts).toEqual([])
    expect(wakes).toHaveLength(1)
  })

  test('the link key of a stacked mark is the link’s own', () => {
    expect(linkKey({ from: ['work', 'a'], to: ['work', 'b'], kind: 'blocks' })).toBe('blocks:work/a>work/b')
  })
})
