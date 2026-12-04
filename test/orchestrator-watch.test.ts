import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORCHESTRATION, deliveryFor, type ActivityItem, type SpaceNode, type SpaceState } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { SPACE_SAYS, SpaceConcerns } from '../server/agents/orchestrator/spaces.ts'
import { OrchestratorStore } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, WATCH_SAYS, type RunLook, type ThreadNews, type WatchedLink } from '../server/agents/orchestrator/watch.ts'
import { changeOf } from '../server/agents/orchestrator/wiring.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces, issue } from '../server/messages/doorPlaces.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { editSpaceLinks, readSpaceLinks, stackedOf } from '../server/projects/spaceLinks.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { baseSaid } from '../src/shared/spaceCheckout.ts'

/**
 * The orchestrator's watcher, part by part (host slice H2): pace and the hour's cap, the heartbeat and its backoff, a
 * module down, a conversation ended and started again within its limits, replies counted and never waking alone, a
 * watch fired once, an act taken back on the Map; `you.role` and the asleep resume; every space's own concerns; and
 * a blocks link's stacked mark. Scratch databases and folders, a fake clock, fake timers.
 */

const AGENT = 'stand.one'
const TREE: SpaceNode[] = [
  { id: 'orch', name: 'Project orchestrator', children: [] },
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [] }, { id: 'store', name: 'Session store', children: [] }, { id: 'docs', name: 'Docs', children: [] }] },
  { id: 'ci', name: 'CI', children: [] },
]

let folder: string
let db: Database
let project: Project
let now: number
let starts: AgentStarts
let store: OrchestratorStore
let looks: Map<number, RunLook>
let said: { to: { module: string; session: string }; body: string }[]
let inboxed: ActivityItem[][]
let timers: { id: number; at: number; run: () => void }[]
let up: boolean
let woken: string[]
let present: boolean | null
let live: { module: string; session: string }[]
let binds: number
let drained: number
let links: WatchedLink[]
let states: Map<string, SpaceState>
let threads: ThreadNews[]
let watcher: OrchestratorWatcher

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'orchestrator-watch-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  starts = new AgentStarts(db, () => now)
  store = new OrchestratorStore(db, () => now)
  looks = new Map()
  said = []
  inboxed = []
  timers = []
  up = true
  woken = []
  present = true
  live = []
  binds = 0
  drained = 0
  links = []
  states = new Map()
  threads = []
  store.choose(project.id, ['orch'])
  store.bind(project.id, AGENT, 'c-orch')
  watcher = make()
})

afterEach(() => {
  watcher.close()
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

function make(): OrchestratorWatcher {
  return new OrchestratorWatcher({
    store,
    starts,
    orchestration: {
      drain: async () => drained,
      liveIn: () => live,
      bind: async () => {
        binds += 1
        return { ok: true }
      },
    },
    projectById: (id) => (id === project.id ? project : null),
    tree: () => TREE,
    runs: async (_p, rows) => new Map(rows.flatMap((row): [number, RunLook][] => (looks.has(row.id) ? [[row.id, looks.get(row.id)!]] : []))),
    spaces: async () => ({ state: states, blockers: new Map([['auth/docs', ['auth/login']]]) }),
    step: async () => null,
    links: () => links,
    threadNews: (_p, _self, after) => threads.filter((one) => one.id > after),
    reports: () => [],
    say: (_p, to, body) => {
      said.push({ to, body })
      return { ok: true, id: said.length }
    },
    moduleUp: () => up,
    wakeModule: async (module) => {
      woken.push(module)
      up = true
      return true
    },
    present: async () => present,
    inbox: (_p, items) => void inboxed.push(items),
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

/** A run of its tree, started and answered. */
function run(title: string, look: RunLook, space = ['auth', 'login']): number {
  now += 10
  const got = starts.byConversation(
    { project: project.id, module: AGENT, asker: { module: AGENT, session: 'c-orch' }, agent: { module: AGENT, name: 'One' }, title, brief: 'b', place: { epic: space[0]!, parts: space.slice(1, 2), kehikko: null, space }, folder: project.path, step: null, tree: { id: project.id, depth: 1 } },
    new Map(),
    { running: 100, hour: 100 },
  )
  if (!got.ok) throw new Error(got.why)
  starts.answered(got.row.id, `c-${title}`, false)
  looks.set(got.row.id, look)
  return got.row.id
}

const look = async () => (await watcher.look(project.id))!
const later = (ms: number) => void (now += ms)

describe('pace: one wake a minute, twenty an hour', () => {
  test('news within the minute is merged into the next wake', async () => {
    const a = run('a', { state: 'working' })
    const b = run('b', { state: 'working' })
    await look()
    looks.set(a, { state: 'finished' })
    expect((await look()).woke).toBe(1)
    looks.set(b, { state: 'finished' })
    later(10_000)
    const merged = await look()
    expect(merged.woke).toBeNull()
    expect(timers.some((one) => one.at === now - 10_000 + ORCHESTRATION.WAKE_EVERY_MS)).toBe(true)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    const next = await look()
    expect(next.woke).toBe(2)
    expect(next.facts.map((one) => [one.kind, one.start])).toEqual([['run-finished', String(b)]])
  })

  test('past twenty in an hour: one Inbox line, and the rest waits for the next hour', async () => {
    const ids = Array.from({ length: 22 }, (_, n) => run(`r${n}`, { state: 'working' }))
    await look()
    for (const id of ids.slice(0, 20)) {
      looks.set(id, { state: 'finished' })
      later(ORCHESTRATION.WAKE_EVERY_MS)
      expect((await look()).woke).not.toBeNull()
    }
    looks.set(ids[20]!, { state: 'finished' })
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    looks.set(ids[21]!, { state: 'finished' })
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    expect(inboxed).toHaveLength(1)
    expect(inboxed[0]![0]!.label).toBe(WATCH_SAYS.capped.label)
    later(3_600_000)
    const resumed = await look()
    expect(resumed.woke).toBe(21)
    expect(resumed.facts.map((one) => one.kind)).toEqual(['run-finished', 'run-finished'])
  })
})

describe('the heartbeat: only while business is open, and backing off when it comes to nothing', () => {
  test('30 minutes after the last wake; after three idle wakes it doubles; an act resets it', async () => {
    run('long', { state: 'working' })
    const first = await look()
    expect(first.woke).toBeNull()
    expect(first.open).toBe(true)
    const gaps: number[] = []
    let last = store.get(project.id)!.at
    for (let n = 0; n < 6; n += 1) {
      const due = Math.min(...timers.filter((one) => one.at > now).map((one) => one.at))
      const heart = timers.find((one) => one.at === due)!
      expect(heart).toBeDefined()
      /* The poll runs every minute meanwhile and wakes nothing. */
      later(ORCHESTRATION.LOOK_EVERY_MS)
      expect((await look()).woke).toBeNull()
      now = Math.max(...timers.map((one) => one.at))
      const beat = await look()
      expect(beat.heart).toBe(true)
      gaps.push(now - last)
      last = now
    }
    const half = ORCHESTRATION.HEARTBEAT_MS
    expect(gaps.map((one) => Math.round(one / half))).toEqual([1, 1, 1, 1, 2, 4])
    /* Without an act the next would be eight half-hours away; an act brings it back to 30 minutes after the last wake. */
    watcher.acted(project.id)
    later(ORCHESTRATION.LOOK_EVERY_MS)
    expect((await look()).heart).toBe(false)
    expect(Math.max(...timers.map((one) => one.at)) - last).toBe(half)
  })

  test('no open business, no heartbeat and no poll', async () => {
    run('done', { state: 'finished', change: 'merged', turn: 'done' })
    const got = await look()
    expect(got.woke).toBe(1)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    const after = await look()
    expect(after.open).toBe(false)
    expect(timers).toEqual([])
  })
})

describe('when it is not there', () => {
  test('its module down: woken, then told', async () => {
    const id = run('a', { state: 'working' })
    await look()
    up = false
    looks.set(id, { state: 'finished' })
    expect((await look()).woke).toBe(1)
    expect(woken).toEqual([AGENT])
  })

  test('its conversation ended: a newer one in its space is bound first', async () => {
    present = false
    live = [{ module: AGENT, session: 'c-orch' }, { module: AGENT, session: 'c-new' }]
    await look()
    later(ORCHESTRATION.ENDED_MS)
    await look()
    expect(store.get(project.id)!.session).toBe('c-new')
    expect(binds).toBe(0)
  })

  test('ended, with none to bind: started again at most once in 30 minutes and three a day, then an Inbox line', async () => {
    present = false
    await look()
    later(ORCHESTRATION.ENDED_MS - 1)
    await look()
    expect(binds).toBe(0)
    later(1)
    await look()
    expect(binds).toBe(1)
    for (let n = 0; n < 2; n += 1) {
      later(ORCHESTRATION.ENDED_MS)
      await look()
      later(ORCHESTRATION.RESTART_EVERY_MS - ORCHESTRATION.ENDED_MS - 1000)
      await look()
      expect(binds).toBe(n + 1)
      later(ORCHESTRATION.ENDED_MS + 1000)
      await look()
      expect(binds).toBe(n + 2)
    }
    later(ORCHESTRATION.RESTART_EVERY_MS + ORCHESTRATION.ENDED_MS)
    await look()
    later(ORCHESTRATION.ENDED_MS)
    await look()
    expect(binds).toBe(3)
    expect(inboxed.flat().map((one) => one.label)).toEqual([WATCH_SAYS.restarts.label])
    expect(inboxed[0]![0]!.detail).toContain('Start again')
  })
})

describe('only its business, each told once', () => {
  test('a reply is counted in the next wake and never wakes it alone', async () => {
    const id = run('a', { state: 'working' })
    await look()
    threads = [{ id: 41, thread: 40, from: 'One' }]
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    looks.set(id, { state: 'finished' })
    const woke = await look()
    expect(woke.woke).toBe(1)
    expect(woke.facts.map((one) => one.kind).sort()).toEqual(['run-finished', 'thread-reply'])
    expect(said[0]!.body).toContain('thread #40 (message #41)')
  })

  test('a watch fires once, then ends', async () => {
    const about = { space: ['auth', 'docs'] }
    store.watch(project.id, 'w1', about, 'unblocked', 'docs after login', new Date(now + 3_600_000).toISOString(), 1)
    expect((await look()).woke).toBeNull()
    states.set('auth/login', 'done')
    const fired = await look()
    expect(fired.woke).toBe(1)
    expect(fired.facts).toEqual([expect.objectContaining({ kind: 'unblocked', watch: 'w1', when: 'unblocked' })])
    expect(store.openWatches(project.id)).toEqual([])
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
  })

  test('a link of its the person removed on the Map is told once, as taken back', async () => {
    const log = store.log(project.id, 'link', 'Linked Login blocks Docs', { key: 'blocks:auth/login>auth/docs' })
    links = [{ from: ['auth', 'login'], to: ['auth', 'docs'], kind: 'blocks', stacked: false }]
    expect((await look()).woke).toBeNull()
    links = []
    const told = await look()
    expect(told.facts).toEqual([expect.objectContaining({ kind: 'taken-back', act: String(log), actKind: 'link' })])
    expect(store.logLine(project.id, log)!.takenBack).not.toBeNull()
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
  })

  test('stopped, nothing is looked at for it', async () => {
    const id = run('a', { state: 'working' })
    store.stop(project.id)
    looks.set(id, { state: 'finished' })
    expect(await watcher.look(project.id)).toBeNull()
    expect(said).toEqual([])
  })

  test('a run that went back to work may finish another turn, told again', async () => {
    const id = run('a', { state: 'finished' })
    expect((await look()).woke).toBe(1)
    looks.set(id, { state: 'working' })
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    looks.set(id, { state: 'finished' })
    expect((await look()).woke).toBe(2)
  })

  test('a step’s change from its refs', () => {
    expect(changeOf([])).toBeNull()
    expect(changeOf([{ ref: 'a', state: 'open' }, { ref: 'b', state: 'merged' }])).toBe('open')
    expect(changeOf([{ ref: 'a', state: 'merged' }, { ref: 'b', state: 'closed' }])).toBe('merged')
    expect(changeOf([{ ref: 'a', state: 'closed' }])).toBe('closed')
    expect(changeOf([{ ref: 'a', state: 'unknown' }])).toBeNull()
  })
})

describe('its role reaches its module', () => {
  test('messages.read says you.role for the bound orchestrator alone', async () => {
    const messages = new AgentMessages(db, () => now)
    const tok = `token-${'1'.padStart(26, '0')}`
    const other = `token-${'2'.padStart(26, '0')}`
    expect(issue(db, tok, AGENT, project.uid!, now)).toBe(true)
    expect(issue(db, other, AGENT, project.uid!, now)).toBe(true)
    const here = (conversation: string) => ({ here: { token: tok, via: 'token' as const, module: AGENT, conversation, project, epic: 'orch', parts: [], key: null, canvas: null, space: ['orch'] } })
    const desk = messageDesk({
      db,
      messages,
      resolve: async (one) => (one === tok ? here('c-orch') : here('c-else')),
      nameOf: () => 'One',
      changed: () => {},
      roleOf: (p, m, s) => (p === project.id && m === AGENT && s === 'c-orch' ? 'orchestrator' : null),
    })
    const mine = (await desk.serverAnswer(AGENT, 'messages.read', { token: tok })) as { ok: true; data: { you: { role?: string } } }
    expect(mine.data.you.role).toBe('orchestrator')
    const theirs = (await desk.serverAnswer(AGENT, 'messages.read', { token: other })) as { ok: true; data: { you: { role?: string } } }
    expect(theirs.data.you.role).toBeUndefined()
    /* hostSay: to that one session, as a report, under the host's own name. */
    const sent = desk.hostSay(project.id, { module: AGENT, session: 'c-orch' }, '⟦Orchestration · wake #1⟧ x')
    expect(sent.ok).toBe(true)
    const kept = messages.all(project.id)[0]!
    expect([kept.from.module, kept.from.name, kept.kind, kept.to.session]).toEqual(['kehikot.host', 'Orchestration', 'report', { module: AGENT, session: 'c-orch' }])
  })

  test('asleep, the orchestrator is resumed within two minutes, outside the module’s resume count', () => {
    const asleep = { own: true, token: true, wake: true, waiting: 1, state: 'asleep' as const, queues: false, newestWaitedMs: 5_000, idleForMs: 0, resumedRecently: 3, now }
    expect(deliveryFor({ ...asleep, resumedAt: null }).act).toBe('wait')
    expect(deliveryFor({ ...asleep, resumedAt: null, role: 'orchestrator' }).act).toBe('resume')
    expect(deliveryFor({ ...asleep, resumedAt: now - 60_000, role: 'orchestrator' }).act).toBe('wait')
    expect(deliveryFor({ ...asleep, resumedAt: now - ORCHESTRATION.RESUME_EVERY_MS, role: 'orchestrator' }).act).toBe('resume')
    /* Never typed into a question for the person. */
    expect(deliveryFor({ ...asleep, state: 'asks', resumedAt: null, role: 'orchestrator' }).act).toBe('wait')
  })

  test('the server hands the role and the acts to the watcher', () => {
    const server = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(server).toContain("roleOf: (project, module, session) => (orchestration.isOrchestrator(project, module, session) ? 'orchestrator' : null)")
    expect(server).toContain('acted: (project) => watching?.watcher.acted(project)')
    const mcp = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'mcp.ts'), 'utf8')
    expect(mcp).toContain('ORCHESTRATOR_TOOLS[name].acts && !answer.failed) door.orchestration?.acted?.(caller.project)')
  })
})

describe('every space hears only its own business', () => {
  function concerns(reports: { id: number; from: { module: string; session: string }; space: string[] | null; toProject: boolean }[] = []) {
    const notes: { to: string; body: string }[] = []
    const liveBy: Record<string, { module: string; session: string }[]> = {
      'auth/login': [{ module: AGENT, session: 's-login' }],
      'auth/store': [{ module: AGENT, session: 's-store' }],
      'auth/docs': [{ module: AGENT, session: 's-docs' }],
      ci: [{ module: AGENT, session: 's-ci' }],
    }
    const spaces = new SpaceConcerns({
      store,
      starts,
      tree: () => TREE,
      links: () => links,
      spaces: async () => ({ state: states, blockers: new Map() }),
      liveIn: (_p, space) => liveBy[space.join('/')] ?? [],
      reports: () => reports,
      say: (_p, to, body) => {
        notes.push({ to: to.session, body })
        return { ok: true, id: notes.length }
      },
      now: () => now,
    })
    return { spaces, notes }
  }

  test('a report goes over an explicit shares link only, never to siblings by rule; once', async () => {
    links = [{ from: ['auth', 'login'], to: ['ci'], kind: 'shares', stacked: false }]
    const report = { id: 9, from: { module: AGENT, session: 's-login' }, space: ['auth', 'login'], toProject: false }
    const { spaces, notes } = concerns([report])
    await spaces.look(project)
    expect(notes).toEqual([])
    const second = concerns([report, { ...report, id: 10 }, { ...report, id: 11, toProject: true }])
    await second.spaces.look(project)
    expect(second.notes).toEqual([{ to: 's-ci', body: SPACE_SAYS.report('Login', 10) }])
    await second.spaces.look(project)
    expect(second.notes).toHaveLength(1)
  })

  test('what blocks a space is done: its conversations told once', async () => {
    links = [{ from: ['auth', 'login'], to: ['auth', 'docs'], kind: 'blocks', stacked: false }]
    const { spaces, notes } = concerns()
    await spaces.look(project)
    states.set('auth/login', 'done')
    await spaces.look(project)
    await spaces.look(project)
    expect(notes).toEqual([{ to: 's-docs', body: SPACE_SAYS.freed('Login', 'Docs') }])
  })

  test('its own start for a step: one note when it started or failed after the answer', async () => {
    const { spaces, notes } = concerns()
    await spaces.look(project)
    now += 10
    const got = starts.byConversation(
      { project: project.id, module: AGENT, asker: { module: AGENT, session: 's-login' }, agent: { module: AGENT, name: 'One' }, title: 'Write the docs', brief: 'b', place: null, folder: project.path, step: { module: 'stand.planner', epic: 'auth', id: 'docs' } },
      new Map(),
    )
    if (!got.ok) throw new Error(got.why)
    await spaces.look(project)
    expect(notes).toEqual([])
    starts.ended(got.row.id, 'failed', 'no worktree')
    await spaces.look(project)
    await spaces.look(project)
    expect(notes).toEqual([{ to: 's-login', body: SPACE_SAYS.failed(got.row.id, 'Write the docs') }])
  })
})

describe('a blocks link’s stacked mark', () => {
  test('kept in the links file beside the links, following a move, gone with its link', () => {
    const root = project.path
    const at = new Date(now).toISOString()
    expect(editSpaceLinks(root, { add: { from: ['auth', 'login'], to: ['auth', 'docs'], kind: 'blocks', at }, stacked: true }).outcome).toBe('changed')
    expect(editSpaceLinks(root, { add: { from: ['auth', 'login'], to: ['ci'], kind: 'shares', at }, stacked: true }).outcome).toBe('changed')
    let read = readSpaceLinks(root)
    if (!read.ok) throw new Error(read.why)
    expect([...stackedOf(read.file)]).toEqual(['blocks:auth/login>auth/docs'])
    expect(editSpaceLinks(root, { stack: 'blocks:auth/login>auth/docs', on: true }).outcome).toBe('unchanged')
    expect(editSpaceLinks(root, { stack: 'blocks:auth/login>auth/docs', on: false }).outcome).toBe('changed')
    read = readSpaceLinks(root)
    if (!read.ok) throw new Error(read.why)
    expect(stackedOf(read.file).size).toBe(0)
    expect((read.file as Record<string, unknown>).stacked).toBeUndefined()
    expect(editSpaceLinks(root, { stack: 'blocks:auth/login>auth/docs', on: true }).outcome).toBe('changed')
    expect(editSpaceLinks(root, { remove: 'blocks:auth/login>auth/docs' }).outcome).toBe('changed')
    read = readSpaceLinks(root)
    if (!read.ok) throw new Error(read.why)
    expect((read.file as Record<string, unknown>).stacked).toBeUndefined()
  })

  test('a worktree stacked on a blocker’s branch says so', () => {
    expect(baseSaid({ branch: 'space/a', of: 'stacked', commit: '0123456789', fetchedAt: null }, now)).toBe('It starts from space/a (0123456), the unmerged branch of the step that blocks it (stacked). Kehikot never rebases it.')
  })
})
