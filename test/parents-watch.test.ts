import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORCHESTRATION, type ActivityItem, type AgentMessage, type SpaceNode, type SpaceState } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { SPACE_SAYS, SpaceConcerns } from '../server/agents/orchestrator/spaces.ts'
import { ParentStore, type ParentRow } from '../server/agents/orchestrator/store.ts'
import { OrchestratorWatcher, WATCH_SAYS, type Looked, type ReportSeen, type RunLook, type ThreadNews, type WatchedLink } from '../server/agents/orchestrator/watch.ts'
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
import { SILENT_AFTER_MS, toldParent } from '../server/agents/orchestrator/silentRuns.ts'
import { parentReader } from '../server/agents/orchestrator/subSpaceReports.ts'
import { QUIET_MS, SAME_NEWS_MS } from '../server/agents/orchestrator/wakeRules.ts'
import type { Entry } from '../src/shared/inbox.ts'
import { baseSaid } from '../src/shared/spaceCheckout.ts'

/**
 * The parents' watcher, part by part (protocol 2.128.0): pace and the hour's cap, the heartbeat and its backoff, a
 * module down, no live conversation (no wake, nothing started, told quietly) and a new one (what waits told again),
 * its direct sub-spaces' news and never a grandchild's, replies counted and never waking alone, a watch fired once, an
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
let threads: ThreadNews[]
let reports: Map<string, ReportSeen[]>
/** Who each direct sub-space's reports were asked for (#688): the parent's live conversation and its space. */
let reportsFor: unknown[]
let entries: Entry[]
let watcher: OrchestratorWatcher
/** The runs whose conversation told its parent something (`toldParent`); null: this host cannot say. */
let spoke: Set<number> | null = null
/** How many looks asked the rule: once a look. */
let lookCount = 0

beforeEach(() => {
  lookCount = 0
  spoke = null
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
  threads = []
  reports = new Map()
  reportsFor = []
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
    threadNews: (_p, _self, _space, after) => threads.filter((one) => one.id > after),
    reports: (_p, space, _since, exact, to) => {
      if (exact) reportsFor.push(to)
      return reports.get(space.join('/')) ?? []
    },
    ...(spoke ? { toldParent: (_p: number, row: { id: number }) => spoke!.has(row.id) } : {}),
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
/** A run that waits for the person's answer: news that wakes its parent, where a finished turn only rides along. */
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
  test.each(starting)('past twenty in an hour: one Inbox line naming the space, and the rest waits for the next hour (starting at %d)', async (start) => {
    now = start
    /* The parent was made in beforeEach on the real clock; a heartbeat counts from it, so it is made again at this start. */
    db.query('update space_parents set at = ? where id = ?').run(start, parent.id)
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
    expect(inboxed).toHaveLength(1)
    expect(inboxed[0]![0]!.label).toBe(WATCH_SAYS.capped('Auth').label)
    later(3_600_000)
    const resumed = await look()
    expect(resumed.woke).toBe(21)
    expect(resumed.facts.map((one) => one.kind)).toEqual(['run-waits', 'run-waits'])
  })
})

describe('the heartbeat: only while business is open, only with news, and backing off when it comes to nothing', () => {
  test('no news, no wake (#697): past the heartbeat’s time with runs at work and starts queued, nothing is sent', async () => {
    run('long', { state: 'working' })
    run('other', { state: 'working' })
    expect((await look()).open).toBe(true)
    for (let n = 0; n < 4; n += 1) {
      later(ORCHESTRATION.HEARTBEAT_MOST_MS)
      const beat = await look()
      expect(beat.woke).toBeNull()
      expect(beat.heart).toBe(false)
    }
    expect(said).toEqual([])
  })

  test('30 minutes after the last wake, carrying the replies counted since; after three idle wakes it doubles; an act resets it', async () => {
    run('long', { state: 'working' })
    const first = await look()
    expect(first.woke).toBeNull()
    expect(first.open).toBe(true)
    const gaps: number[] = []
    let last = store.get(parent.id)!.at
    for (let n = 0; n < 6; n += 1) {
      later(ORCHESTRATION.LOOK_EVERY_MS)
      /* A reply counted, which never wakes alone: the heartbeat carries it. */
      threads.push({ id: 100 + n, thread: 100 + n, from: 'Login' })
      expect((await look()).woke).toBeNull()
      now = Math.max(...timers.map((one) => one.at))
      const beat = await look()
      expect(beat.heart).toBe(true)
      gaps.push(now - last)
      last = now
    }
    const half = ORCHESTRATION.HEARTBEAT_MS
    expect(gaps.map((one) => Math.round(one / half))).toEqual([1, 1, 1, 1, 2, 4])
    watcher.acted(parent.id)
    later(ORCHESTRATION.LOOK_EVERY_MS)
    threads.push({ id: 200, thread: 200, from: 'Login' })
    expect((await look()).heart).toBe(false)
    expect(Math.max(...timers.map((one) => one.at)) - last).toBe(half)
  })

  /* Seen live on 2026-12-15 (Community portal, wakes #208–#210): a sub-space's session kept ending turns, and three heartbeats 30 minutes apart each said "… finished its turn" again, the same line. */
  test('a heartbeat says only what no wake said: the same finished turn once, then nothing until something new', async () => {
    run('long', { state: 'working' })
    await look()
    const beat = async () => {
      now = Math.max(now + ORCHESTRATION.LOOK_EVERY_MS, ...timers.map((one) => one.at))
      return look()
    }
    const woke: { heart: boolean; kinds: string[] }[] = []
    for (let n = 0; n < 4; n += 1) {
      entry('s-login', ['auth', 'login'], 'working')
      await look()
      entry('s-login', ['auth', 'login'], 'done', 'e-s-login', `step ${n} done`) // new words each turn: not a stall, so "finished its turn" each time
      for (let tries = 0; tries < 2; tries += 1) {
        const got = await beat()
        if (got.woke !== null) woke.push({ heart: got.heart, kinds: got.facts.map((one) => one.kind) })
      }
    }
    expect(woke).toEqual([{ heart: true, kinds: ['child-finished'] }])
    expect(said.filter((one) => one.body.includes('Auth › Login finished its turn'))).toHaveLength(1)
    /* Something new rides along: a heartbeat carries it, and not the turn said already. */
    threads.push({ id: 300, thread: 300, from: 'Login' })
    const hearts: boolean[] = []
    for (let tries = 0; tries < 3; tries += 1) {
      const got = await beat()
      if (got.woke !== null) hearts.push(got.heart)
    }
    expect(hearts).toEqual([true])
    expect(said.at(-1)!.body).not.toContain('finished its turn')
  })

  test('no open business, no heartbeat and no poll', async () => {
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
  test('one finished its turn or waits: told once; a grandchild and a sibling branch are not its news', async () => {
    await look()
    entry('s-login', ['auth', 'login'], 'done')
    entry('s-form', ['auth', 'login', 'form'], 'attention')
    entry('s-ci', ['ci'], 'attention')
    const finished = await look()
    expect(finished.facts.map((one) => [one.kind, one.session])).toEqual([['child-finished', 's-login']])
    expect(finished.woke).toBeNull() // a turn's end alone rides along (`wakeRules.ts`)
    entry('s-store', ['auth', 'store'], 'attention')
    const got = await look()
    expect(got.facts.map((one) => [one.kind, one.session ?? one.space?.at(-1)?.id])).toEqual([['child-finished', 's-login'], ['child-waits', 'store']])
    expect(said[0]!.body).toContain('- One s-login in your sub-space Auth › Login finished its turn.')
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
  })

  test('a report from a direct sub-space, by message id and never its text', async () => {
    await look()
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    const got = await look()
    expect(got.facts).toEqual([expect.objectContaining({ kind: 'child-report', message: 77, session: 's-store' })])
    expect(said[0]!.body).toContain('- One s-store in your sub-space Auth › Session store reported (message #77); read_messages to read it.')
    /* Asked only of what its live conversation, standing in Auth, may read and was not handed (#688). */
    expect(reportsFor.at(-1)).toEqual({ self: { module: AGENT, session: 'c-auth' }, space: ['auth'] })
  })

  test('the first look tells nothing of what finished or was reported before it', async () => {
    entry('s-login', ['auth', 'login'], 'done')
    reports.set('auth/store', [{ id: 5, from: 'One', session: 's-store' }])
    expect((await look()).woke).toBeNull()
    expect(said).toEqual([])
  })

  test('the root is the parent of the top-level spaces when a conversation is placed at the project', async () => {
    liveBy.set('', [{ module: AGENT, session: 'c-root' }])
    store.seen(store.of(project.id, []).id, AGENT, 'c-root', 'tok-root')
    await watcher.look(project.id)
    entry('s-ci', ['ci'], 'done')
    const all = await watcher.look(project.id)
    const root = all.find((one) => one.space.length === 0)!
    expect(root.to).toEqual({ module: AGENT, session: 'c-root' })
    expect(root.facts.map((one) => [one.kind, one.session])).toEqual([['child-finished', 's-ci']])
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

  test('the same finished turn is told once; a later turn, after it worked again and says something new, is told again', async () => {
    await look()
    entry('s-login', ['auth', 'login'], 'done', 'e-s-login', 'login form done')
    expect((await look()).woke).toBeNull() // rides along, and is not a repeat of itself when looked at again
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    expect((await look()).facts.map((one) => one.kind)).toEqual(['child-finished', 'child-report'])
    later(ORCHESTRATION.WAKE_EVERY_MS)
    entry('s-login', ['auth', 'login'], 'done', 'e-s-login', 'login form done')
    expect((await look()).woke).toBeNull()
    entry('s-login', ['auth', 'login'], 'working')
    later(ORCHESTRATION.WAKE_EVERY_MS)
    await look()
    entry('s-login', ['auth', 'login'], 'done', 'e-s-login', 'tests added')
    reports.set('auth/store', [{ id: 78, from: 'One', session: 's-store' }])
    later(SAME_NEWS_MS)
    expect((await look()).facts.map((one) => one.kind)).toEqual(['child-finished', 'child-report'])
    expect(said.filter((one) => one.body.includes('Auth › Login finished its turn'))).toHaveLength(2)
  })

  /* #794: a conversation with its doors down was woken about once a minute and ended each turn at once; its parent was
     told and woken every time. Turns that finish saying the same thing are told once, and counted. */
  test('turn after turn finished with nothing new: told once, the parent woken once, the turns counted', async () => {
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
    /* The first turn rides along (`wakeRules.ts`); woken once, at the fifth, to hear the streak (2.173.0): never per turn. */
    expect(wakes).toBe(1)
    const lines = said.filter((one) => one.body.includes('s-support'))
    expect(lines).toHaveLength(1)
    expect(lines[0]!.body).toMatch(/s-support in your sub-space Auth › Login finished 5 turns without progress since \d\d:\d\d UTC; it may be blocked\./)
    expect(watcher.repeats.turns(parent.id, AGENT, 's-support')?.turns).toBe(11)
  })

  test('a short streak rides along with the parent’s next wake, waking nothing by itself', async () => {
    await look()
    for (let n = 0; n < 3; n += 1) {
      entry('s-support', ['auth', 'login'], 'working', 'e-support', 'blocked')
      later(ORCHESTRATION.WAKE_EVERY_MS)
      await look()
      entry('s-support', ['auth', 'login'], 'done', 'e-support', 'blocked')
      later(ORCHESTRATION.WAKE_EVERY_MS)
      await look()
    }
    const before = said.length
    /* Something else wakes it: the streak's line, and a turn's end, come with it. */
    entry('s-login', ['auth', 'login'], 'done', 'e-login', 'login form done')
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    later(ORCHESTRATION.WAKE_EVERY_MS)
    const got = await look()
    expect(got.woke).not.toBeNull()
    const body = said.slice(before).map((one) => one.body).join('\n')
    expect(body).toContain('s-login in your sub-space Auth › Login finished its turn.')
    expect(body).toMatch(/s-support in your sub-space Auth › Login finished 3 turns without progress/)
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
  test('a reply is counted in the next wake and never wakes it alone', async () => {
    const id = run('a', { state: 'working' })
    await look()
    threads = [{ id: 41, thread: 40, from: 'One' }]
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    looks.set(id, ASKS)
    const woke = await look()
    expect(woke.woke).toBe(1)
    expect(woke.facts.map((one) => one.kind).sort()).toEqual(['run-waits', 'thread-reply'])
    expect(said[0]!.body).toContain('thread #40 (message #41)')
  })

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

  test('the server hands the acts to the watcher, by parent', () => {
    /* The orchestration is made in the agents' wiring; the watcher is made in `server.ts` and reached through `deps.watching`. */
    const wiring = readFileSync(join(import.meta.dir, '..', 'server', 'agentsWiring.ts'), 'utf8')
    expect(wiring).toContain('acted: (parent) => deps.watching()?.watcher.acted(parent)')
    const server = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(server).toContain('watching: () => watching,')
    const mcp = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'mcp.ts'), 'utf8')
    expect(mcp).toContain('ORCHESTRATOR_TOOLS[name].acts && !answer.failed) door.orchestration?.acted?.(caller.parent)')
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

  test('rule 1 (#885): a closed run that finishes turn after turn wakes nobody; its new report still does', async () => {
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
    expect(said).toEqual([])
    /* New output from its conversation is a report, not the run's turn: it wakes the parent, with no line of the run. */
    reports.set('auth/login', [{ id: 90, from: 'One', session: 'c-profiles' }])
    const report = await look()
    expect(report.woke).toBe(1)
    expect(report.facts.map((one) => one.kind)).toEqual(['child-report'])
  })

  test('rule 2: a run’s finished turn alone wakes nobody, and rides along with the next wake', async () => {
    const a = run('a', { state: 'working' })
    await look()
    looks.set(a, { state: 'finished' })
    expect((await look()).woke).toBeNull()
    later(ORCHESTRATION.WAKE_EVERY_MS)
    expect((await look()).woke).toBeNull()
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    const got = await look()
    expect(got.woke).toBe(1)
    expect(got.facts.map((one) => one.kind)).toEqual(['run-finished', 'child-report'])
    expect(said[0]!.body).toStartWith('⟦Sub-spaces · wake #1⟧ 2 things in your sub-spaces.')
  })

  describe('a run that ended and told its parent nothing (`silentRuns.ts`)', () => {
    beforeEach(() => {
      spoke = new Set()
      watcher.close()
      watcher = make()
    })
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
      spoke!.add(spoken)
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
      const told = (message: AgentMessage) => toldParent([message], row, parentReader(to, ['auth'], []))
      expect(told(one({}))).toBe(true)
      expect(told(one({ kind: 'report' }))).toBe(true)
      expect(told(one({ kind: 'note' }))).toBe(false)
      expect(told(one({ at: '2026-12-17T09:00:00Z' }))).toBe(false)
      expect(told(one({}, 'c-other'))).toBe(false)
      expect(told(one({ to: { session: { module: AGENT, session: 'c-else' } } }))).toBe(false)
    })
  })

  test('rule 2: a sub-space’s turn that ended after a plain reply wakes nobody; a report or question in its thread does', async () => {
    await look()
    entry('s-login', ['auth', 'login'], 'done')
    threads = [{ id: 300, thread: 299, from: 'Login', kind: 'note' }]
    expect((await look()).woke).toBeNull()
    threads.push({ id: 301, thread: 299, from: 'Login', kind: 'question' })
    later(ORCHESTRATION.WAKE_EVERY_MS)
    const got = await look()
    expect(got.woke).toBe(1)
    expect(got.facts.map((one) => [one.kind, one.message ?? one.session])).toEqual([['child-finished', 's-login'], ['thread-reply', 300], ['thread-reply', 301]])
  })

  test('rule 3: a report is one line, not again as its thread’s message', async () => {
    await look()
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    threads = [{ id: 77, thread: 77, from: 'One', kind: 'report' }]
    const got = await look()
    expect(got.facts.map((one) => one.kind)).toEqual(['child-report'])
    expect(said[0]!.body.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(1)
  })

  test('rule 3: news waits for a quiet moment, so a report and the turn’s end after it are one wake', async () => {
    quietMs = QUIET_MS
    watcher.close()
    watcher = make()
    const a = run('a', { state: 'working' })
    await look()
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    expect((await look()).woke).toBeNull()
    expect(timers.some((one) => one.at === now + QUIET_MS)).toBe(true)
    later(5_000)
    looks.set(a, { state: 'finished' })
    expect((await look()).woke).toBeNull()
    later(QUIET_MS)
    const got = await look()
    expect(got.woke).toBe(1)
    expect(got.facts.map((one) => one.kind).sort()).toEqual(['child-report', 'run-finished'])
    expect(said).toHaveLength(1)
  })

  /*
   * Jalez/kehikko#885, replayed: Root closed run 74 (close_run said "closed already" the second time), its report
   * #3541 was handled, and then "the run 74 … finished its turn" came again as #3544, #3545 and #3546 with nothing
   * new in between. A closed run's turns are nobody's news, by either path (its run, or its conversation's own Inbox
   * line); only something new from it, a report, wakes its parent.
   */
  test('#885: a closed run that keeps finishing turns wakes nobody, until it says something new', async () => {
    const r74 = run('run74', { state: 'working' })
    await look()
    looks.set(r74, { state: 'finished' })
    entry('c-run74', ['auth', 'login'], 'done')
    reports.set('auth/login', [{ id: 3541, from: 'One', session: 'c-run74' }])
    const handled = await look()
    expect(handled.woke).toBe(1)
    expect(closeRun(db, r74, parent.id, now)).toBe(true)
    expect(closeRun(db, r74, parent.id, now)).toBe(false) // "Start 74 was closed already"
    const before = said.length
    for (let turn = 0; turn < 3; turn++) {
      later(ORCHESTRATION.WAKE_EVERY_MS)
      looks.set(r74, { state: 'working' })
      entry('c-run74', ['auth', 'login'], 'working')
      await look()
      later(60_000)
      looks.set(r74, { state: 'finished' })
      entry('c-run74', ['auth', 'login'], 'done', undefined, `turn ${turn}`)
      const got = await look()
      expect(got.woke).toBeNull()
      expect(got.facts).toEqual([])
    }
    expect(said).toHaveLength(before)
    /* Its new output still reaches the parent, as that report alone. */
    later(SAME_NEWS_MS)
    reports.set('auth/login', [{ id: 3541, from: 'One', session: 'c-run74' }, { id: 3550, from: 'One', session: 'c-run74' }])
    const news = await look()
    expect(news.woke).not.toBeNull()
    expect(news.facts.map((one) => [one.kind, one.message])).toEqual([['child-report', 3550]])
  })

  test('rule 3: the same line within minutes is said once', async () => {
    const a = run('a', { state: 'working' })
    await look()
    looks.set(a, { state: 'finished' })
    reports.set('auth/store', [{ id: 77, from: 'One', session: 's-store' }])
    expect((await look()).facts.map((one) => one.kind)).toEqual(['run-finished', 'child-report'])
    /* It answers the parent and finishes again: the same line, two minutes later, with a new report. */
    later(60_000)
    looks.set(a, { state: 'working' })
    await look()
    later(60_000)
    looks.set(a, { state: 'finished' })
    reports.set('auth/store', [{ id: 78, from: 'One', session: 's-store' }])
    const got = await look()
    expect(got.woke).toBe(2)
    expect(got.facts.map((one) => [one.kind, one.message ?? one.start])).toEqual([['child-report', 78]])
  })
})
