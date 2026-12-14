import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, ORCHESTRATION, type AgentTasks, type SpaceNode } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { budgetOf } from '../server/agents/orchestrator/budget.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { cutOffByRestart, RunningSaid, survivedRestart, type RestartDeps } from '../server/agents/restartRuns.ts'
import { runsOf } from '../server/agents/orchestrator/wiring.ts'
import { ServiceCalls, taskAgentOn } from '../server/agents/serviceCalls.ts'
import { ensureDoorPlaces, issue, resolveHere, type Here, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import type { Entry } from '../src/shared/inbox.ts'

/*
 * Jalez/kehikko#790. After Kehikot restarted, Root read "at work 10 of 10" while nothing worked: runs whose sessions the
 * restart ended still counted — their module said nothing of them ("its state is unknown"), still said "a turn of it
 * runs" from its record, or had stalled — and the two queued starts never began. An agent module that declares
 * `live-sessions` runs its sessions in its own process, so a run started before the process the host started for it now
 * is not at work until the module reports it working again (`restartRuns.ts`). Every count reads that: the budget, the
 * start guard, and so the queue, which drains once the slots are free. Real HTTP to a stand-in agent module, a scratch
 * database, the real start record, parent store, start path and queue.
 */

const AGENT = 'stand.one'
const TASKS: AgentTasks = { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}', stop: '/api/tasks/stop' }
const TREE: SpaceNode[] = [{ id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }] }]
const token = (n: string) => `token-${n.padStart(26, '0')}`

let folder: string
let db: Database
let project: Project
let now: number
let records: Map<string, Omit<Recorded, 'projectUid'>>
let server: ReturnType<typeof Bun.serve>
let starts: AgentStarts
let runningSaid: RunningSaid
let calls: ServiceCalls
let store: ParentStore
let orchestration: Orchestration
let runs: number
let entries: Entry[]
/** What the stand-in module says of every run when asked: a record from before the restart says a turn runs. */
let says: 'yes' | 'no' | 'unknown'
/** When the host started the module's running process; null: it did not start what runs. */
let startedAt: number | null
let endsSessions: boolean

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'restart-runs-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'app-')), 'app')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  records = new Map()
  runs = 0
  entries = []
  says = 'yes'
  startedAt = null
  endsSessions = true
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      runs += 1
      return Response.json({ outcome: 'started', session: `c-run-${runs}`, pending: false })
    },
  })
  host()
})

/**
 * The host's start record, parent store, start path and queue over the database, as `agentsWiring.ts` makes them: made
 * again by a test that restarts the host, over the same `frame.sqlite`.
 */
function host(): void {
  starts = new AgentStarts(db, () => now)
  /* In memory, like what it is about: a restarted host has heard nothing yet. */
  runningSaid = new RunningSaid()
  const restarts: RestartDeps = { startedAt: () => startedAt, endsSessions: () => endsSessions, entries: () => entries, saidRunning: (id) => runningSaid.at(id) }
  starts.cutOff = (rows) => cutOffByRestart(restarts, rows)
  const providers = (service: string) => (service === AGENT_TASKS ? [{ module: AGENT, name: 'One', placed: null, descriptor: TASKS }] : [])
  calls = new ServiceCalls({
    tree: () => TREE,
    starts,
    known: () => false,
    may: () => true,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    pathOf: (id) => (id === project.id ? project.path : null),
    kehikkoAt: (id) => (id === project.id ? { id: 7, key: 'wide', name: 'Wide' } : null),
    taskAgent: (id, root, kehikko) => taskAgentOn({ providers, agentsOn: () => ({ agents: [AGENT], primary: null }) }, id, root, kehikko),
    providers,
    originOf: async (module) => (module === AGENT ? `http://127.0.0.1:${server.port}` : null),
    wake: async () => ({ ok: true }),
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
    uidOf: () => project.uid!,
    rule: () => 'limits',
    /* The module's word on each run, as the start guard asks it: stale after the restart, by design of this test. */
    atWork: async () => says,
    list: () => {},
    failed: () => {},
    news: () => {},
    makingAnswerMs: 2000,
    parentOf: (id) => orchestration.of(id),
  })
  store = new ParentStore(db, () => now)
  orchestration = new Orchestration({
    store,
    starts,
    calls,
    projectById: (id) => (id === project.id ? project : null),
    rule: () => 'limits',
    tree: () => TREE,
    entries: () => entries,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    changed: () => {},
    startIn: (ask) => calls.byHost(ask),
  })
}

afterEach(() => {
  server.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** Auth's conversation, placed there by its token: the parent. */
function authHere(): Here {
  const one = token('auth')
  if (!records.has(one)) {
    now += 5
    expect(issue(db, one, AGENT, project.uid!, now)).toBe(true)
    records.set(one, { epic: 'auth', parts: [], kehikko: 'wide', conversation: 'c-auth', space: ['auth'] })
  }
  return { token: one, via: 'token', module: AGENT, conversation: 'c-auth', project, epic: 'auth', parts: [], key: 'wide', canvas: null, space: ['auth'] } as Here
}

/** The run's own Inbox entry, as its module reported it. */
function entryOf(session: string, state: Entry['state'], entered: number): Entry {
  return { module: AGENT, name: 'One', id: `conv:${session}`, label: session, state, priority: 'normal', refs: [], session, entered, opened: entered, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry
}

const startIn = async (title: string) => {
  now += 1000
  return orchestration.startInSpace(authHere(), orchestration.who(authHere()), { space: ['auth', 'login'], title, brief: `Do ${title}.` })
}
const counted = (): string[] => starts.underParents(project.id, []).map((row) => row.title)

describe('runs a restart of their module ended are no load (#790)', () => {
  test('a restart with dead, unknown, stalled, stale and live runs leaves only the live one counted, and the queued starts begin', async () => {
    orchestration.configure(project, { atWork: 4 })
    for (const title of ['dead', 'unknown', 'stalled', 'resumed']) expect((await startIn(title)).failed).toBe(false)
    /* The limit is full: two more wait in Auth's queue. */
    for (const title of ['queued 1', 'queued 2']) expect((await startIn(title)).text).toContain('waits in your queue')
    const parent = store.of(project.id, ['auth']).id
    expect(store.queued(parent)).toHaveLength(2)
    const rows = Object.fromEntries(starts.treeRows(project.id, parent, 0).map((row) => [row.title, row])) as Record<string, StartRow>

    /* Kehikot restarts: the host starts the agent module's process again, after every run above began. */
    now += 60_000
    startedAt = now
    now += 1000
    entries = [
      /* Its record from before the restart still says a turn runs. */
      entryOf(rows.stalled!.conversation!, 'working', rows.stalled!.at),
      /* Said nothing since, and its entry waits on nobody: as dead as one with no entry. */
      entryOf(rows.unknown!.conversation!, 'attention', rows.unknown!.at),
      /* The person resumed it after the restart: its module reports a turn running now. */
      entryOf(rows.resumed!.conversation!, 'working', now),
    ]
    expect(counted()).toEqual(['resumed'])
    const budget = budgetOf(starts, { project: project.id, parent, top: [], now }, () => 'working')
    expect(budget.counted.map((row) => row.title)).toEqual(['resumed'])

    /* The slots are free, so the queue drains: the start guard counts by the same rule, whatever the module claims. */
    expect(await orchestration.drain(project, parent)).toBe(2)
    expect(store.queued(parent)).toHaveLength(0)
    expect(counted()).toEqual(['resumed', 'queued 1', 'queued 2'])
  })

  test('nothing changes where nothing says the module restarted, or its restart ends no sessions', async () => {
    orchestration.configure(project, { atWork: 4 })
    for (const title of ['one', 'two']) expect((await startIn(title)).failed).toBe(false)
    now += 60_000
    /* A module this host did not start: it holds no process for it, so nothing here says it restarted. */
    expect(counted()).toEqual(['one', 'two'])
    /* A module that declares no live sessions: its sessions outlive it. */
    startedAt = now
    endsSessions = false
    expect(counted()).toEqual(['one', 'two'])
    /* One that does: both ended with its old process. */
    endsSessions = true
    expect(counted()).toEqual([])
  })

  test('a run started after the module’s process did keeps today’s rules', async () => {
    startedAt = now
    expect((await startIn('after')).failed).toBe(false)
    expect(counted()).toEqual(['after'])
  })

  test('the Inbox is read once per count, and only when a run predates its module’s process', () => {
    let asked = 0
    const row = (at: number) => ({ id: at, at, project: project.id, agent: { module: AGENT }, conversation: 'c', handle: null }) as unknown as StartRow
    const deps: RestartDeps = { startedAt: () => 100, endsSessions: () => true, entries: () => ((asked += 1), []) }
    expect(survivedRestart(deps, [row(200), row(300)])).toHaveLength(2)
    expect(asked).toBe(0)
    expect(survivedRestart(deps, [row(10), row(20), row(200)])).toHaveLength(1)
    expect(asked).toBe(1)
  })
})

describe('a restart of the host and its module keeps the runs a parent started (#835)', () => {
  test('after both restart every run is still listed with its session; one its module says runs counts again; one nothing is said of is ended, not gone', async () => {
    orchestration.configure(project, { atWork: 3 })
    for (const title of ['bundles', 'identity', 'review']) expect((await startIn(title)).failed).toBe(false)
    expect((await startIn('waits')).text).toContain('waits in your queue')
    const parent = store.of(project.id, ['auth']).id
    const before = starts.treeRows(project.id, parent, 0)
    expect(before.map((row) => row.title)).toEqual(['bundles', 'identity', 'review'])
    const read = async () => (await orchestration.readOrchestration(authHere(), orchestration.who(authHere()))).text

    /* An update: the host and the agent module both start again. The background sessions go on. */
    now += 60_000
    startedAt = now
    host()
    const parentAfter = store.of(project.id, ['auth']).id
    expect(parentAfter).toBe(parent)

    let text = await read()
    expect(text).toContain('Runs you started (3, 3 of them not seen at work since their module restarted)')
    for (const row of before) {
      expect(text).toContain(`start ${row.id}: “${row.title}”`)
      expect(text).toContain(`session ${AGENT} ${row.conversation}`)
    }
    expect(text).toContain('not seen at work since its module restarted')
    expect(text).toContain(`Queued (1 of ${ORCHESTRATION.QUEUED})`)
    /* Not counted until something says they run: the limit does not hold a slot for a run that ended with the restart (#790). */
    expect(counted()).toEqual([])

    /* The watcher's look asks the module of each run: two run in their program's background, the third is gone. */
    const alive = new Set([before[0]!.conversation, before[1]!.conversation])
    const rows = starts.treeRows(project.id, parent, 0).map((row) => ({ ...row, token: row.token ?? `tok-${row.conversation}` }))
    await runsOf(
      { status: async () => null, facts: async (one) => (alive.has(one.token.slice('tok-'.length)) ? { running: true, working: true } : { running: false }), runningSaid: { saw: (id) => runningSaid.saw(id, now) } },
      project,
      rows,
    )
    expect(counted()).toEqual(['bundles', 'identity'])

    /* Long after the restart, the one nothing was said of reads as ended, still with its session, and still closable. */
    now += ORCHESTRATION.ENDED_MS
    text = await read()
    expect(text).toContain('Runs you started (3, 1 of them not seen at work since their module restarted)')
    expect(text).toMatch(new RegExp(`start ${before[2]!.id}: “review”.*session ${AGENT} ${before[2]!.conversation}; ended: its module restarted`))
    expect(text).not.toMatch(new RegExp(`start ${before[0]!.id}: .*ended`))

    /* A further restart of the module alone: what was said before it is no evidence after it. */
    now += 1000
    startedAt = now
    expect(counted()).toEqual([])
    expect((await read())).toContain('Runs you started (3, 3 of them')
  })

  test('the person’s Stop holds a run a restart cut off: its session may still work', async () => {
    orchestration.configure(project, { atWork: 3 })
    expect((await startIn('bundles')).failed).toBe(false)
    const parent = store.of(project.id, ['auth']).id
    now += 60_000
    startedAt = now
    host()
    expect(starts.maybeAtWork(project.id, parent)).toEqual([])
    const held = await calls.stopTree(project.id, parent, 'Stopped by the person')
    expect(held.map((one) => one.id)).toEqual(starts.treeRows(project.id, parent, 0).map((row) => row.id))
  })
})
