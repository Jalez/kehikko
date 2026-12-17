import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORCHESTRATION, type ActivityItem, type AgentMessage, type SpaceNode, type SpaceState } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { SPACE_SAYS, SpaceConcerns } from '../server/agents/orchestrator/spaces.ts'
import { ParentStore, type ParentRow } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, WATCH_SAYS, type Looked, type RunLook, type WatchedLink } from '../server/agents/orchestrator/watch.ts'
import { changeOf } from '../server/agents/orchestrator/wiring.ts'
import { parentConversationOf } from '../server/agents/orchestrator/orchestration.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces } from '../server/messages/doorPlaces.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { editSpaceLinks, readSpaceLinks, stackedOf } from '../server/projects/spaceLinks.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { closeRun, closedRuns } from '../server/agents/runCloses.ts'
import { SILENT_AFTER_MS, speakerOf, toldParent } from '../server/agents/orchestrator/silentRuns.ts'
import { parentReader, reportedTo, type Reported } from '../server/agents/orchestrator/subSpaceReports.ts'
import { QUIET_MS, SAME_NEWS_MS } from '../server/agents/orchestrator/wakeRules.ts'
import type { Entry } from '../src/shared/inbox.ts'
import { baseSaid } from '../src/shared/spaceCheckout.ts'

/**
 * The parents' watcher, part by part (protocol 2.128.0): pace and the hour's cap, what no message says and only that, a
 * module down, no live conversation (no wake, nothing started, told quietly) and a new one (what waits told again),
 * its direct sub-spaces' news and never a grandchild's, a watch fired once, an
 * act taken back on the Map; every space's own concerns; and a blocks link's stacked mark. Scratch databases and
 * folders, a fake clock, fake timers.
 */

const AGENT = 'stand.one'
const TREE: SpaceNode[] = [
  {
    id: 'auth',
    name: 'Auth',
    children: [
      { id: 'login', name: 'Login', children: [{ id: 'form', name: 'Form', children: [] }] },
      { id: 'store', name: 'Session store', children: [] },
      { id: 'docs', name: 'Docs', children: [] },
    ],
  },
  { id: 'ci', name: 'CI', children: [] },
]

let folder: string
let db: Database
let project: Project
let now: number
let starts: AgentStarts
let store: ParentStore
let parent: ParentRow
let looks: Map<number, RunLook>
let said: { to: { module: string; session: string }; body: string }[]
let inboxed: ActivityItem[][]
let timers: { id: number; at: number; run: () => void }[]
let up: boolean
let woken: string[]
let liveBy: Map<string, { module: string; session: string }[]>
let drained: number
let links: WatchedLink[]
let states: Map<string, SpaceState>
/** What came of a watch for a report (`reportedTo`), and who it was asked for. */
let reported: Reported | null
let reportedFor: unknown[]
let logged: string[]
let entries: Entry[]
let watcher: OrchestratorWatcher
/** What conversations told the parent (`toldParent`): each session, and when. */
let spoke: { session: string; at: number }[]
/** How many looks asked the rule: once a look. */
let lookCount = 0

beforeEach(() => {
  lookCount = 0
  spoke = []
  quietMs = 0
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'parents-watch-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  starts = new AgentStarts(db, () => now)
  store = new ParentStore(db, () => now)
  looks = new Map()
  said = []
  inboxed = []
  timers = []
  up = true
  woken = []
  liveBy = new Map([['auth', [{ module: AGENT, session: 'c-auth' }]]])
  drained = 0
  links = []
  states = new Map()
  reported = null
  reportedFor = []
  logged = []
  entries = []
  parent = store.of(project.id, ['auth'])
  store.seen(parent.id, AGENT, 'c-auth', 'tok')
  watcher = make()
})

afterEach(() => {
  watcher.close()
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** The quiet period news waits for (`wakeRules.ts`): 0 but in the tests of it. */
let quietMs = 0

function make(): OrchestratorWatcher {
  const liveIn = (_p: number, space: readonly string[]) => liveBy.get(space.join('/')) ?? []
  return new OrchestratorWatcher({
    store,
    starts,
    orchestration: {
      drain: async () => drained,
      liveIn,
      /* THE rule itself, not a stand-in: the one the person or a parent placed there, last seen claiming it, while live. */
      conversationOf: (row) => parentConversationOf(row, liveIn(row.project, row.space)),
      of: (id) => ({ on: true, atWork: 3, startsAnHour: 8, depth: 2, top: store.get(id)!.space, space: store.get(id)!.space }),
    },
    projectById: (id) => (id === project.id ? project : null),
    tree: () => TREE,
    entries: () => entries,
    nameOf: () => 'One',
    runs: async (_p, rows) => new Map(rows.flatMap((row): [number, RunLook][] => (looks.has(row.id) ? [[row.id, looks.get(row.id)!]] : []))),
    spaces: async () => ({ state: states, blockers: new Map([['auth/docs', ['auth/login']]]) }),
    step: async () => null,
    links: () => links,
    closed: () => closedRuns(db),
    quietMs,
    reported: (_p, _space, _since, to) => {
      reportedFor.push(to)
      return reported
    },
    toldParent: (_p, who, since) => spoke.some((one) => who.sessions.includes(one.session) && one.at >= since),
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
    inbox: (_p, items) => void inboxed.push(items),
    rule: () => {
      lookCount += 1
      return 'limits'
    },
    changed: () => {},
    log: (line) => void logged.push(line),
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

/** A run Auth's conversation started, answered. */
function run(title: string, look: RunLook, space = ['auth', 'login']): number {
  now += 10
  const got = starts.byConversation(
    { project: project.id, module: AGENT, asker: { module: AGENT, session: 'c-auth' }, agent: { module: AGENT, name: 'One' }, title, brief: 'b', place: { epic: space[0]!, parts: space.slice(1, 2), kehikko: null, space }, folder: project.path, step: null, parent: { id: parent.id, depth: 1 } },
    new Map(),
    { running: 100, hour: 100, top: ['auth'] },
  )
  if (!got.ok) throw new Error(got.why)
  starts.answered(got.row.id, `c-${title}`, false)
  looks.set(got.row.id, look)
  return got.row.id
}

/** A conversation's own entry in the Inbox, placed in a space. */
function entry(session: string, space: string[], state: Entry['state'], id = `e-${session}`, label = session): void {
  entries = entries.filter((one) => one.id !== id)
  entries.push({ module: AGENT, name: 'One', id, label, state, priority: 'normal', refs: [], place: { epic: space[0]!, parts: space.slice(1, 2), space }, session, entered: now, opened: now, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry)
}

/** One look, as Auth's part of it. */
const look = async (): Promise<Looked> => (await watcher.look(project.id)).find((one) => one.parent === parent.id)!
const later = (ms: number) => void (now += ms)
/** A conversation reports to the parent now. */
const tells = (session: string) => void spoke.push({ session, at: now })
/** A run that waits for the person's answer: news that wakes its parent. */
const ASKS: RunLook = { state: 'waits', waits: 'answer' }

describe('pokes come in bursts (#625)', () => {
  test('a burst of triggers is one look a moment later (`soon`, the one debounce), and a poke looks at once', async () => {
    await look()
    const before = lookCount
    for (let i = 0; i < 20; i += 1) watcher.soon(project.id, 'inbox')
    await Bun.sleep(5)
    expect(lookCount).toBe(before)
    expect(timers.filter((one) => one.at === now + 1000)).toHaveLength(1)
    now += 1000
    const due = timers.filter((one) => one.at <= now)
    timers = timers.filter((one) => one.at > now)
    for (const one of due) one.run()
    await Bun.sleep(5)
    expect(lookCount).toBe(before + 1)
    now += 5000
    watcher.poke(project.id, 'message')
    await Bun.sleep(5)
    expect(lookCount).toBe(before + 2)
  })
})

describe('pace: one wake a minute, twenty an hour', () => {
  test('news within the minute is merged into the next wake', async () => {
    const a = run('a', { state: 'working' })
    const b = run('b', { state: 'working' })
    await look()
    looks.set(a, ASKS)
    expect((await look()).woke).toBe(1)
    looks.set(b, ASKS)
    later(10_000)
    expect((await look()).woke).toBeNull()
    expect(timers.some((one) => one.at === now - 10_000 + ORCHESTRATION.WAKE_EVERY_MS)).toBe(true)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    const next = await look()
    expect(next.woke).toBe(2)
    expect(next.facts.map((one) => [one.kind, one.start])).toEqual([['run-waits', String(b)]])
    expect(said[0]!.to).toEqual({ module: AGENT, session: 'c-auth' })
    expect(said[0]!.body).toStartWith('⟦Sub-spaces · wake #1⟧ 1 thing in your sub-spaces.')
    expect(said.map((one) => one.body).join('\n')).not.toMatch(/orchestrator/i)
  })

  // The clock's hour must not matter: starts just before, on and after an hour boundary, and the real now.
  const HOUR_MS = 3_600_000
  const boundary = Math.ceil(Date.now() / HOUR_MS) * HOUR_MS
  const starting = [0, 1_000, 60_000, 10 * 60_000, 21 * 60_000, 22 * 60_000, 30 * 60_000].map((before) => boundary - before).concat([boundary + 1, Date.now(), Date.now() + 2 * HOUR_MS, Date.now() - 30 * 24 * HOUR_MS])
  test.each(starting)('past twenty in an hour: the rest waits for the next hour, said in the log and never in the person’s Inbox (starting at %d)', async (start) => {
    now = start
    const ids = Array.from({ length: 22 }, (_, n) => run(`r${n}`, { state: 'working' }))
    await look()
    for (const id of ids.slice(0, 20)) {
      looks.set(id, ASKS)
      later(ORCHESTRATION.WAKE_EVERY_MS)
      expect((await look()).woke).not.toBeNull()
    }
    looks.set(ids[20]!, ASKS)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    looks.set(ids[21]!, ASKS)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    expect(inboxed).toEqual([])
    expect(logged.filter((line) => line === WATCH_SAYS.capped('Auth'))).toHaveLength(1)
    later(3_600_000)
    const resumed = await look()
    expect(resumed.woke).toBe(21)
    expect(resumed.facts.map((one) => one.kind)).toEqual(['run-waits', 'run-waits'])
  })
})

describe('no heartbeat: time alone wakes nobody', () => {
  test('no news, no wake (#697): hours with runs at work and turns ending with a report, nothing is sent', async () => {
    const id = run('long', { state: 'working' })
    run('other', { state: 'working' })
    expect((await look()).open).toBe(true)
    for (let n = 0; n < 6; n += 1) {
      looks.set(id, { state: 'working' })
      entry('s-login', ['auth', 'login'], 'working')
      later(ORCHESTRATION.HEARTBEAT_MS)
      expect((await look()).woke).toBeNull()
      tells('c-long')
      looks.set(id, { state: 'finished' })
      entry('s-login', ['auth', 'login'], 'done', 'e-s-login', `step ${n} done`)
      later(ORCHESTRATION.HEARTBEAT_MS)
      expect((await look()).woke).toBeNull()
    }
    expect(said).toEqual([])
  })

  test('no open business, no poll', async () => {
    run('done', { state: 'finished', change: 'merged', turn: 'done' })
    expect((await look()).woke).toBe(1)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    const after = await look()
    expect(after.open).toBe(false)
    expect(timers).toEqual([])
  })
})

describe('when it has no live conversation', () => {
  test('its module down: woken, then told', async () => {
    const id = run('a', { state: 'working' })
    await look()
    up = false
    looks.set(id, ASKS)
    expect((await look()).woke).toBe(1)
    expect(woken).toEqual([AGENT])
  })

  test('none live: no wake and nothing started; told quietly, and its sub-spaces work with the person', async () => {
    liveBy.delete('auth')
    const id = run('a', { state: 'finished' })
    const got = await look()
    expect([got.to, got.woke]).toEqual([null, null])
    expect(said).toEqual([])
    expect(store.told(parent.id, `run-finished:${id}`)).toBe(true)
    /* No restart: nothing is ever started for want of a conversation. */
    later(ORCHESTRATION.ENDED_MS * 4)
    expect((await look()).woke).toBeNull()
    expect(said).toEqual([])
  })

  test('a newer conversation is told; one that comes after hears what its sub-spaces still wait for', async () => {
    liveBy.delete('auth')
    entry('s-store', ['auth', 'store'], 'attention')
    await look()
    expect(said).toEqual([])
    liveBy.set('auth', [{ module: AGENT, session: 'c-new' }])
    /* Placed there by its token: its first door call claims the space (`Orchestration.who`). */
    store.seen(parent.id, AGENT, 'c-new', 'tok-new')
    const got = await look()
    expect(got.to).toEqual({ module: AGENT, session: 'c-new' })
    expect(got.facts.map((one) => one.kind)).toEqual(['child-waits'])
    expect(said[0]!.to.session).toBe('c-new')
    expect(said[0]!.body).toContain('your sub-space Auth › Session store waits for someone; work it out with the person.')
  })
})

describe('its direct sub-spaces report to it, never a grandchild', () => {
  test('one waits: told once; a finished turn, a grandchild and a sibling branch are not its news', async () => {
    await look()
    entry('s-login', ['auth', 'login'], 'done')
    entry('s-form', ['auth', 'login', 'form'], 'attention')
    entry('s-ci', ['ci'], 'attention')
    expect((await look()).facts).toEqual([])
    entry('s-store', ['auth', 'store'], 'attention')
    const got = await look()
    expect(got.facts.map((one) => [one.kind, one.space?.at(-1)?.id])).toEqual([['child-waits', 'store']])
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
  })

  test('the root is the parent of the top-level spaces when a conversation is placed at the project', async () => {
    liveBy.set('', [{ module: AGENT, session: 'c-root' }])
    store.seen(store.of(project.id, []).id, AGENT, 'c-root', 'tok-root')
    await watcher.look(project.id)
    entry('s-ci', ['ci'], 'attention')
    const all = await watcher.look(project.id)
    const root = all.find((one) => one.space.length === 0)!
    expect(root.to).toEqual({ module: AGENT, session: 'c-root' })
    expect(root.facts.map((one) => [one.kind, one.space?.at(-1)?.id])).toEqual([['child-waits', 'ci']])
  })
})

describe('a conversation nobody placed as a parent is never woken as one (#549)', () => {
  test('one Kehikot placed at the root by itself, or that named its own place, hears nothing of the sub-spaces; the one placed there does', async () => {
    /* Live at the root, but it never claimed it: its place was set for it (a side job), or by itself. */
    liveBy.set('', [{ module: AGENT, session: 'c-adopt' }])
    await watcher.look(project.id)
    entry('s-ci', ['ci'], 'done')
    entry('s-docs', ['ci'], 'attention', 'e-docs')
    const root = (await watcher.look(project.id)).find((one) => one.space.length === 0)!
    expect([root.to, root.woke]).toEqual([null, null])
    expect(said.filter((one) => one.to.session === 'c-adopt')).toEqual([])
    /* A conversation the person placed at the root comes, and claims it: it hears what still waits, and nothing else. */
    liveBy.set('', [{ module: AGENT, session: 'c-adopt' }, { module: AGENT, session: 'c-root' }])
    store.seen(store.of(project.id, []).id, AGENT, 'c-root', 'tok-root')
    const next = (await watcher.look(project.id)).find((one) => one.space.length === 0)!
    expect(next.to).toEqual({ module: AGENT, session: 'c-root' })
    expect(next.facts.map((one) => one.kind)).toEqual(['child-waits'])
  })
})

describe('a wait or a turn’s end is told once for as long as it lasts (#549)', () => {
  test('a module that says a new since on every report does not re-tell the same wait', async () => {
    await look()
    entry('s-store', ['auth', 'store'], 'attention')
    expect((await look()).facts.map((one) => one.kind)).toEqual(['child-waits'])
    for (let n = 0; n < 4; n += 1) {
      later(ORCHESTRATION.WAKE_EVERY_MS)
      entry('s-store', ['auth', 'store'], 'attention')
      expect((await look()).woke).toBeNull()
    }
    expect(said.filter((one) => one.body.includes('Session store waits for someone'))).toHaveLength(1)
  })

  /* #794: a conversation with its doors down was woken about once a minute and ended each turn at once; its parent was
     told and woken every time. Turns that finish saying the same thing are told once, and counted. */
  test('turn after turn finished with nothing new: the parent woken once, the turns counted', async () => {
    await look()
    let wakes = 0
    for (let n = 0; n < 11; n += 1) {
      entry('s-support', ['auth', 'login'], 'working', 'e-support', 'blocked: no Kehikot tools')
      later(ORCHESTRATION.WAKE_EVERY_MS)
      await look()
      entry('s-support', ['auth', 'login'], 'done', 'e-support', 'blocked: no Kehikot tools')
      later(ORCHESTRATION.WAKE_EVERY_MS)
      if ((await look()).woke !== null) wakes += 1
    }
    /* Woken once, at the fifth, to hear the streak (2.173.0): never per turn. */
    expect(wakes).toBe(1)
    const lines = said.filter((one) => one.body.includes('s-support'))
    expect(lines).toHaveLength(1)
    expect(lines[0]!.body).toMatch(/s-support in your sub-space Auth › Login finished 5 turns without progress since \d\d:\d\d UTC; it may be blocked\./)
    expect(watcher.repeats.turns(parent.id, AGENT, 's-support')?.turns).toBe(11)
  })

  test('a short streak is not said; nor is one whose conversation reported meanwhile: that is progress', async () => {
    await look()
    for (let n = 0; n < 8; n += 1) {
      entry('s-support', ['auth', 'login'], 'working', 'e-support', 'Support')
      later(ORCHESTRATION.WAKE_EVERY_MS)
      await look()
      if (n === 3) tells('s-support')
      entry('s-support', ['auth', 'login'], 'done', 'e-support', 'Support')
      later(ORCHESTRATION.WAKE_EVERY_MS)
      expect((await look()).facts).toEqual([])
    }
    expect(said).toEqual([])
  })
})

describe('the budget a wake says (#666)', () => {
  test('at work counts only the starts in its sub-spaces, never a run in its own space', async () => {
    run('own', { state: 'working' }, ['auth'])
    const login = run('login', { state: 'working' })
    await look()
    looks.set(login, ASKS)
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).not.toBeNull()
    expect(said.at(-1)!.body).toMatch(/At work 1 of \d+;/)
  })
})

describe('only its business, each told once', () => {
  test('a watch fires once, then ends', async () => {
    store.watch(parent.id, 'w1', { space: ['auth', 'docs'] }, 'unblocked', 'docs after login', new Date(now + 3_600_000).toISOString(), 1)
    expect((await look()).woke).toBeNull()
    states.set('auth/login', 'done')
    const fired = await look()
    expect(fired.woke).toBe(1)
    expect(fired.facts).toEqual([expect.objectContaining({ kind: 'unblocked', watch: 'w1', when: 'unblocked' })])
    expect(store.openWatches(parent.id)).toEqual([])
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
  })

  test('a watch for a report ends with no wake when the report itself reaches the parent; one it is not told of wakes it', async () => {
    const watch = (id: string) => store.watch(parent.id, id, { space: ['auth', 'store'] }, 'report', 'the store', new Date(now + 3_600_000).toISOString(), 1)
    watch('w1')
    expect((await look()).woke).toBeNull()
    expect(store.openWatches(parent.id)).toHaveLength(1)
    expect(reportedFor.at(-1)).toEqual({ self: { module: AGENT, session: 'c-auth' }, space: ['auth'] })
    reported = 'delivered'
    expect((await look()).woke).toBeNull()
    expect(store.openWatches(parent.id)).toEqual([])
    reported = 'unseen'
    watch('w2')
    const got = await look()
    expect(got.woke).toBe(1)
    expect(got.facts).toEqual([expect.objectContaining({ kind: 'report', watch: 'w2' })])
    expect(store.openWatches(parent.id)).toEqual([])
  })

  test('which reports a parent is told of by their own delivery: its own or its place’s, never one to everybody or to somebody else', () => {
    const self = { module: AGENT, session: 'c-auth' }
    const one = (to: Record<string, unknown>) =>
      [{ id: 1, at: '2026-12-17T09:35:52Z', kind: 'report', body: 'x', thread: null, replyTo: null, to, from: { module: AGENT, name: 'One', session: 's-store', place: { epic: 'auth', parts: ['store'], kehikko: null, space: ['auth', 'store'] } } }] as unknown as AgentMessage[]
    const of = (to: Record<string, unknown>, space = ['auth', 'store']) => reportedTo(one(to), space, 0, parentReader(self, ['auth'], []))
    expect(of({ session: self })).toBe('delivered')
    expect(of({ place: { epic: 'auth', space: ['auth'] } })).toBe('delivered')
    expect(of({ project: true })).toBe('unseen')
    expect(of({ session: { module: AGENT, session: 'c-else' } })).toBe('unseen')
    expect(of({ session: self }, ['ci'])).toBeNull()
    expect(reportedTo(one({ session: self }), ['auth', 'store'], 0, null)).toBe('unseen')
  })

  test('a link of its the person removed on the Map is told once, as taken back', async () => {
    const log = store.log(parent.id, 'link', 'Linked Login blocks Docs', { key: 'blocks:auth/login>auth/docs' })
    links = [{ from: ['auth', 'login'], to: ['auth', 'docs'], kind: 'blocks', stacked: false }]
    expect((await look()).woke).toBeNull()
    links = []
    const told = await look()
    expect(told.facts).toEqual([expect.objectContaining({ kind: 'taken-back', act: String(log), actKind: 'link' })])
    expect(store.logLine(parent.id, log)!.takenBack).not.toBeNull()
  })

  test('stopped or switched off, nothing is looked at for it', async () => {
    const id = run('a', { state: 'working' })
    store.stop(parent.id)
    looks.set(id, { state: 'finished' })
    expect((await watcher.look(project.id)).find((one) => one.parent === parent.id)).toBeUndefined()
    store.resume(parent.id)
    store.setOff(project.id, ['auth'], true)
    expect((await watcher.look(project.id)).find((one) => one.parent === parent.id)).toBeUndefined()
    expect(said).toEqual([])
  })

  test('a run that went back to work may wait again, told again', async () => {
    const id = run('a', ASKS)
    expect((await look()).woke).toBe(1)
    looks.set(id, { state: 'working' })
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    later(SAME_NEWS_MS) // the same line within minutes is said once (`wakeRules.ts`)
    looks.set(id, ASKS)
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

describe('the host’s word reaches one session', () => {
  test('hostSay: to that one session, as a report, under Kehikot’s own name; no role is said to a reader', async () => {
    const messages = new AgentMessages(db, () => now)
    const desk = messageDesk({ db, messages, resolve: async () => ({ here: null }), nameOf: () => 'One', changed: () => {} })
    const sent = desk.hostSay(project.id, { module: AGENT, session: 'c-auth' }, '⟦Sub-spaces · wake #1⟧ x')
    expect(sent.ok).toBe(true)
    const kept = messages.all(project.id)[0]!
    expect([kept.from.module, kept.from.name, kept.kind, kept.to.session]).toEqual(['kehikot.host', 'Kehikot', 'report', { module: AGENT, session: 'c-auth' }])
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'messages', 'messageRoutes.ts'), 'utf8')
    expect(source).not.toContain('roleOf')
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

describe('the context diet: only what is for it wakes it (`wakeRules.ts`)', () => {
  test('rule 1: a run it closed is never its news again, nor one started deeper in its tree', async () => {
    const closed = run('closed', { state: 'working' })
    const deeper = run('deeper', { state: 'working' })
    db.query('update agent_starts set depth = 2 where id = ?').run(deeper)
    await look()
    closeRun(db, closed, parent.id, now)
    looks.set(closed, { state: 'waits', waits: 'answer' })
    looks.set(deeper, { state: 'waits', waits: 'answer' })
    const got = await look()
    expect(got.woke).toBeNull()
    expect(got.facts).toEqual([])
    expect(said).toEqual([])
  })

  test('rule 1 (#885): a closed run that finishes turn after turn wakes nobody', async () => {
    const id = run('profiles', { state: 'working' })
    await look()
    looks.set(id, { state: 'finished' })
    closeRun(db, id, parent.id, now)
    for (let turn = 0; turn < 3; turn += 1) {
      later(ORCHESTRATION.WAKE_EVERY_MS)
      looks.set(id, { state: 'working' })
      expect((await look()).woke).toBeNull()
      later(ORCHESTRATION.WAKE_EVERY_MS)
      looks.set(id, { state: 'finished' })
      const got = await look()
      expect([got.woke, got.facts]).toEqual([null, []])
    }
    later(SILENT_AFTER_MS)
    expect((await look()).facts).toEqual([])
    expect(said).toEqual([])
  })

  test('rule 2: a turn that ended with a report is never said, however often the run takes another', async () => {
    const a = run('a', { state: 'working' }), b = run('b', { state: 'working' })
    await look()
    for (let turn = 0; turn < 4; turn += 1) {
      later(ORCHESTRATION.WAKE_EVERY_MS)
      looks.set(a, { state: 'finished' })
      await look()
      tells('c-a') // the report may come a moment after its module says the turn ended
      later(SILENT_AFTER_MS)
      expect((await look()).facts).toEqual([])
      looks.set(a, { state: 'working' })
      later(SAME_NEWS_MS)
      await look()
    }
    looks.set(a, { state: 'finished' })
    tells('c-a')
    looks.set(b, ASKS)
    const got = await look()
    expect(got.facts.map((one) => [one.kind, one.start])).toEqual([['run-waits', String(b)]])
    expect(said).toHaveLength(1)
  })

  test('rule 2: a later turn with no report rides along with the next wake, once', async () => {
    const a = run('a', { state: 'working' }), b = run('b', { state: 'working' })
    await look()
    tells('c-a')
    looks.set(a, { state: 'finished' })
    later(1_000)
    await look()
    later(1_000)
    looks.set(a, { state: 'working' })
    await look()
    looks.set(a, { state: 'finished' })
    await look()
    later(SILENT_AFTER_MS)
    const alone = await look()
    expect([alone.woke, alone.facts.map((one) => one.start)]).toEqual([null, [String(a)]])
    looks.set(b, ASKS)
    const got = await look()
    expect(got.woke).toBe(1)
    expect(said[0]!.body).toContain(`the run ${a} in Auth › Login ended its turn without a report`)
    looks.set(b, { state: 'working' })
    later(SAME_NEWS_MS)
    await look()
    looks.set(b, ASKS)
    expect((await look()).facts.map((one) => one.start)).toEqual([String(b)])
  })

  describe('a run that ended and told its parent nothing (`silentRuns.ts`)', () => {
    const lines = () => said.at(-1)!.body.split('\n').filter((line) => line.startsWith('- '))

    test('wakes its parent once, a while after its turn ended, by a timer of its own', async () => {
      const a = run('a', { state: 'working' })
      await look()
      looks.set(a, { state: 'finished' })
      expect((await look()).woke).toBeNull()
      expect(timers.some((one) => one.at === now + SILENT_AFTER_MS)).toBe(true)
      later(SILENT_AFTER_MS)
      expect((await look()).woke).toBe(1)
      expect(lines()).toHaveLength(1)
      expect(lines()[0]).toContain(`the run ${a} in`)
      expect(lines()[0]).toContain('ended its turn without a report')
      expect(lines()[0]).not.toContain('permission')
      /* The person goes on with it, turn after turn: never news again. */
      for (const state of ['working', 'finished'] as const) {
        later(ORCHESTRATION.WAKE_EVERY_MS + SILENT_AFTER_MS)
        looks.set(a, { state })
        await look()
      }
      later(SILENT_AFTER_MS)
      await look()
      expect(said).toHaveLength(1)
    })

    test('after a permission prompt, the line says it had asked', async () => {
      const a = run('a', { state: 'waits', waits: 'permission' })
      expect((await look()).woke).toBe(1)
      later(ORCHESTRATION.WAKE_EVERY_MS)
      looks.set(a, { state: 'working' })
      await look()
      looks.set(a, { state: 'finished' })
      await look()
      later(SILENT_AFTER_MS)
      expect((await look()).woke).toBe(2)
      expect(lines()[0]).toContain('without a report or a question to you, after it had asked the person for a permission, which may have been refused')
    })

    test('one that reported, went back to work in time, or was done before this came wakes nobody', async () => {
      const old = run('old', { state: 'finished' }), spoken = run('spoken', { state: 'working' }), back = run('back', { state: 'working' })
      await look()
      tells('c-spoken')
      looks.set(spoken, { state: 'finished' })
      looks.set(back, { state: 'finished' })
      await look()
      later(SILENT_AFTER_MS / 2)
      looks.set(back, { state: 'working' })
      await look()
      later(SILENT_AFTER_MS)
      expect((await look()).woke).toBeNull()
      expect([old, spoken, back].every((id) => id > 0) && said).toEqual([])
    })

    test('what counts as told: its own report or question to the parent since it started, never a note or another’s', () => {
      const at = Date.parse('2026-12-17T09:30:00Z')
      const row = { at, agent: { module: AGENT, name: 'One' }, conversation: 'c-run', handle: null }
      const to = { module: AGENT, session: 'c-auth' }
      const one = (over: Record<string, unknown>, session = 'c-run') =>
        ({ id: 1, at: '2026-12-17T09:35:52Z', kind: 'question', body: 'x', thread: null, replyTo: null, to: { session: to }, from: { module: AGENT, name: 'One', session, place: { epic: 'auth', parts: ['login'], kehikko: null, space: ['auth', 'login'] } }, ...over }) as unknown as AgentMessage
      const told = (message: AgentMessage) => toldParent([message], speakerOf(row), row.at, parentReader(to, ['auth'], []))
      expect(told(one({}))).toBe(true)
      expect(told(one({ kind: 'report' }))).toBe(true)
      expect(told(one({ kind: 'note' }))).toBe(false)
      expect(told(one({ at: '2026-12-17T09:00:00Z' }))).toBe(false)
      expect(told(one({}, 'c-other'))).toBe(false)
      expect(told(one({ to: { session: { module: AGENT, session: 'c-else' } } }))).toBe(false)
    })
  })

  test('rule 3: news waits for a quiet moment, so what comes close together is one wake, and a prompt answered meanwhile none', async () => {
    quietMs = QUIET_MS
    watcher.close()
    watcher = make()
    const a = run('a', { state: 'working' }), b = run('b', { state: 'working' })
    await look()
    looks.set(a, ASKS)
    expect((await look()).woke).toBeNull()
    expect(timers.some((one) => one.at === now + QUIET_MS)).toBe(true)
    later(QUIET_MS / 2)
    looks.set(b, ASKS)
    expect((await look()).woke).toBeNull()
    later(QUIET_MS)
    const got = await look()
    expect(got.woke).toBe(1)
    expect(got.facts.map((one) => one.start)).toEqual([String(a), String(b)])
    expect(said).toHaveLength(1)
    looks.set(a, { state: 'working' })
    later(SAME_NEWS_MS)
    await look()
    looks.set(a, ASKS)
    expect((await look()).woke).toBeNull()
    later(QUIET_MS / 2)
    looks.set(a, { state: 'working' })
    expect((await look()).woke).toBeNull()
    later(QUIET_MS)
    expect((await look()).woke).toBeNull()
    expect(said).toHaveLength(1)
  })

  test('rule 3: the same line within minutes is said once', async () => {
    const a = run('a', ASKS), b = run('b', { state: 'working' })
    expect((await look()).woke).toBe(1)
    later(60_000)
    looks.set(a, { state: 'working' })
    await look()
    later(60_000)
    looks.set(a, ASKS)
    looks.set(b, ASKS)
    const got = await look()
    expect(got.woke).toBe(2)
    expect(got.facts.map((one) => one.start)).toEqual([String(b)])
  })
})
