import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, parentDigest, type AgentTasks, type SpaceNode } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { CANCEL_SAYS } from '../server/agents/orchestrator/cancelStart.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { blockedOf, permissionAsked, withBlocked } from '../server/agents/orchestrator/runBlocked.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { runsOf } from '../server/agents/orchestrator/wiring.ts'
import { ServiceCalls, taskAgentOn } from '../server/agents/serviceCalls.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { GUARD_SAYS, ORCHESTRATOR_TOOLS, orchestratorGuard } from '../server/mcp/orchestratorGuard.ts'
import { isFor } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces, issue, resolveHere, type Here, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import type { Entry } from '../src/shared/inbox.ts'
import type { ActivityItem } from 'kehikot-module-protocol'

/**
 * A parent's control of the runs it starts (#742, #744): a run blocked on a permission prompt is said so, with its
 * command, in the wake and in read_orchestration, and a restart of the same brief is refused while it is; each run's
 * session is given, so one run can be messaged alone; a parent cancels its own queued start, with Take back; and a
 * place message to a space reaches only the sessions in that space and under it. Real HTTP between the host's relay
 * and a stand-in agent module; every place and database is scratch.
 */

const AGENT = 'stand.one'
const TASKS: AgentTasks = { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}', stop: '/api/tasks/stop' }
const TREE: SpaceNode[] = [
  { id: 'catalog', name: 'Catalog', children: [{ id: 'tools', name: 'Tools', children: [{ id: 'forms', name: 'Form answers', children: [] }] }, { id: 'store', name: 'Store', children: [] }] },
]
const token = (n: number | string) => `token-${String(n).padStart(26, '0')}`
const PROMPT = 'waiting for your permission to use Bash: git fetch origin && git log --oneline -3'

let folder: string
let db: Database
let project: Project
let now: number
let records: Map<string, Omit<Recorded, 'projectUid'>>
let posted: { path: string; body: Record<string, unknown> }[]
let server: ReturnType<typeof Bun.serve>
let starts: AgentStarts
let store: ParentStore
let orchestration: Orchestration
let entries: Entry[]
let reported: Map<number, ActivityItem[]>
let runs: number

function boot(): void {
  starts = new AgentStarts(db, () => now)
  const providers = (service: string) => (service === AGENT_TASKS ? [{ module: AGENT, name: 'One', placed: null, descriptor: TASKS }] : [])
  const calls = new ServiceCalls({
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
    atWork: async () => 'unknown',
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
    inbox: (id, items) => void reported.set(id, items),
    say: () => ({ ok: true, id: 1 }),
  })
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'run-control-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, mkdtempSync(join(folder, 'kollekti-')), 'kollekti')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.now()
  records = new Map()
  posted = []
  entries = []
  reported = new Map()
  runs = 0
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      const body = (await request.json()) as Record<string, unknown>
      posted.push({ path: new URL(request.url).pathname, body })
      if (new URL(request.url).pathname === '/api/tasks/stop') return Response.json({ outcome: 'stopped', why: '' })
      runs += 1
      return Response.json({ outcome: 'started', session: `c-run-${runs}`, pending: false })
    },
  })
  boot()
})

afterEach(() => {
  server.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** The conversation Kehikot placed in a space: a parent's place. */
function placed(id: string, space: string[]): Here {
  const one = token(id)
  now += 5
  expect(issue(db, one, AGENT, project.uid!, now)).toBe(true)
  now += 5
  records.set(one, { epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: 'wide', conversation: id, space })
  return { token: one, via: 'token', module: AGENT, conversation: id, project, epic: space[0] ?? null, parts: space.slice(1, 2), key: 'wide', canvas: null, space }
}

/** A run's own Inbox entry, as its agent module reports it. */
function entry(session: string, state: Entry['state'], detail?: string): Entry {
  return { module: AGENT, name: 'One', id: `conv:${session}`, label: 'needs you', detail, state, priority: 'normal', refs: [], session, entered: now, opened: now, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry
}

const start = (here: Here, space: string[], title: string, brief = `Do ${title}.`) => orchestration.startInSpace(here, orchestration.who(here), { space, title, brief })
const read = async (here: Here) => (await orchestration.readOrchestration(here, orchestration.who(here))).text
const rowAt = (space: string[]) => store.of(project.id, space)
const door = (here: Here | null): Door => ({ db, here, orchestration, which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] }) as unknown as Door

describe('a run blocked on a permission prompt (#742)', () => {
  test('the agent kit’s words are read for the tool and the command; "can’t tell" is no permission prompt', () => {
    expect(permissionAsked(PROMPT)).toEqual({ tool: 'Bash', command: 'git fetch origin && git log --oneline -3' })
    expect(permissionAsked('waiting for your permission to use Edit · not placed in a space')).toEqual({ tool: 'Edit', command: null })
    expect(permissionAsked('can’t tell what it’s waiting for')).toBeNull()
    expect(permissionAsked('asks: which branch?')).toBeNull()
  })

  test('only the run’s own live attention entry counts', () => {
    const row = { agent: { module: AGENT, name: 'One' }, conversation: 'c-run-1', handle: 'c-run-1' } as StartRow
    expect(blockedOf([entry('c-run-2', 'attention', PROMPT)], row)).toBeNull()
    expect(blockedOf([entry('c-run-1', 'working', PROMPT)], row)).toBeNull()
    expect(blockedOf([{ ...entry('c-run-1', 'attention', PROMPT), dismissed: now, entered: now } as Entry], row)).toBeNull()
    expect(blockedOf([entry('c-run-1', 'attention', PROMPT)], row)?.command).toBe('git fetch origin && git log --oneline -3')
  })

  test('the watcher reads such a run as waiting for permission, not unknown (so never "stalled")', async () => {
    const row = { id: 3, project: 1, agent: { module: AGENT, name: 'One' }, conversation: 'c-run-1', handle: 'c-run-1', token: 'tok', outcome: 'started', step: null } as unknown as StartRow
    const w = { facts: async () => null, status: async () => null, entries: () => [entry('c-run-1', 'attention', PROMPT)] }
    expect((await runsOf(w, project, [row])).get(3)).toMatchObject({ state: 'waits', waits: 'permission' })
    const quiet = { ...w, entries: () => [entry('c-run-1', 'attention', 'can’t tell what it’s waiting for')] }
    expect((await runsOf(quiet, project, [row])).get(3)?.state).toBe('unknown')
  })

  test('the wake says "blocked on a permission prompt" with the command; other lines are as the protocol said them', () => {
    const body = parentDigest({
      wake: 4,
      facts: [
        { kind: 'run-waits', start: '35', space: [{ id: 'forms', name: 'Form answers' }], waits: 'permission' },
        { kind: 'run-waits', start: '36', space: [{ id: 'store', name: 'Store' }], waits: 'answer' },
      ],
      budget: { atWork: 1, atWorkLimit: 3, startsLeft: 5, startsLimit: 6 },
      open: { watches: 0, queued: 0 },
    })
    const said = withBlocked(body, (start) => (start === '35' ? { tool: 'Bash', command: 'git fetch origin' } : null))
    expect(said).toContain('- the run 35 in Form answers is blocked on a permission prompt: “git fetch origin”; said once. Only the person can answer it')
    expect(said).toContain('- the run 36 in Store waits for the person’s answer; said once.')
    expect(said).not.toContain('which you cannot give')
    /* With no command known, it still says the prompt. */
    expect(withBlocked(body, () => null)).toContain('- the run 35 in Form answers is blocked on a permission prompt; said once.')
  })

  test('read_orchestration says it, with the command, and each run’s session to message it alone (#744 b)', async () => {
    const root = placed('c-root', [])
    expect((await start(root, ['catalog', 'tools', 'forms'], 'Form answers')).failed).toBe(false)
    expect((await start(root, ['catalog', 'store'], 'Store')).failed).toBe(false)
    const [first, second] = starts.treeRows(project.id, rowAt([]).id, 0)
    entries = [entry(first!.handle!, 'attention', PROMPT)]
    const text = await read(root)
    expect(text).toContain(`- start ${first!.id}: “Form answers” with One, started in catalog/tools/forms, depth 1; session ${AGENT} ${first!.handle}; blocked on a permission prompt: “git fetch origin && git log --oneline -3”. Only the person can answer it`)
    expect(text).toContain(`- start ${second!.id}: “Store” with One, started in catalog/store, depth 1; session ${AGENT} ${second!.handle}\n`)
    expect(text).toContain('to message one run alone, send_message with to { "session"')
  })

  test('the same brief again is refused while its last run is blocked, with what to do; another space, or after Take back, starts', async () => {
    const root = placed('c-root', [])
    expect((await start(root, ['catalog', 'tools', 'forms'], 'Form answers')).failed).toBe(false)
    const [first] = starts.treeRows(project.id, rowAt([]).id, 0)
    entries = [entry(first!.handle!, 'attention', PROMPT)]
    now += 11 * 60_000 // past the ten minutes in which the same start is one start anyway
    const again = await start(root, ['catalog', 'tools', 'forms'], 'Form answers')
    expect(again.failed).toBe(true)
    expect(again.text).toContain(`Nothing was started: your start ${first!.id} (“Form answers”) in Catalog › Tools › Form answers, with the same brief, is blocked on a permission prompt: “git fetch origin && git log --oneline -3”.`)
    expect(again.text).toContain('they answer the prompt in that conversation')
    expect(again.text).toContain('change the permission mode for runs that spaces start')
    expect(again.text).toContain(`take back start ${first!.id}`)
    /* The same brief under another title is the same brief. */
    expect((await start(root, ['catalog', 'tools', 'forms'], 'Form answers, again', 'Do Form answers.')).failed).toBe(true)
    /* Another space is another start. */
    expect((await start(root, ['catalog', 'store'], 'Form answers')).failed).toBe(false)
    expect(runs).toBe(2)
    /* The person took back the blocked one: it may start again. */
    const line = store.logged(rowAt([]).id).find((one) => one.act === 'start' && one.undo?.start === first!.id)!
    expect((await orchestration.takeBack(project, line.id)).ok).toBe(true)
    now += 11 * 60_000 // the same title and brief went to the store a moment ago: one start, within ten minutes
    expect((await start(root, ['catalog', 'tools', 'forms'], 'Form answers')).text).toStartWith('Started “Form answers”')
  })

  test('a run told stalled is refused the same way, until it is seen at work again', async () => {
    const root = placed('c-root', [])
    expect((await start(root, ['catalog', 'tools', 'forms'], 'Form answers')).failed).toBe(false)
    const [first] = starts.treeRows(project.id, rowAt([]).id, 0)
    store.tell(rowAt([]).id, [`run-stalled:${first!.id}`])
    now += 11 * 60_000
    const again = await start(root, ['catalog', 'tools', 'forms'], 'Form answers')
    expect(again.failed).toBe(true)
    expect(again.text).toContain(`your start ${first!.id} (“Form answers”) in Catalog › Tools › Form answers, with the same brief, stalled`)
    expect((await read(root))).toContain('; stalled: its module has not said what it does for 30 minutes')
    /* Its module says it works now: not stalled. */
    entries = [entry(first!.handle!, 'working')]
    expect((await start(root, ['catalog', 'tools', 'forms'], 'Form answers')).failed).toBe(false)
  })
})

describe('a parent cancels a start it queued (#744 a)', () => {
  async function queuedOne(): Promise<{ root: Here; parent: number; n: number }> {
    const root = placed('c-root', [])
    orchestration.configure(project, { atWork: 1 })
    expect((await start(root, ['catalog', 'store'], 'Running')).failed).toBe(false)
    const queued = await start(root, ['catalog', 'tools'], 'MR 5737')
    expect(queued.text).toContain('waits in your queue (1 of 10)')
    const parent = rowAt([]).id
    return { root, parent, n: store.queued(parent)[0]!.id }
  }

  test('read_orchestration numbers it; cancel_start takes it out, as the parent’s act with Take back, which puts it back', async () => {
    const { root, parent, n } = await queuedOne()
    expect(await read(root)).toContain(`- queued ${n}: “MR 5737” in catalog/tools`)
    const done = await call('cancel_start', { queued: n }, door(root))
    expect(done).toEqual({ text: CANCEL_SAYS.done('MR 5737', 'Catalog › Tools'), failed: false })
    expect(store.queued(parent)).toEqual([])
    const act = store.logged(parent).find((one) => one.act === 'cancel')!
    expect(act.target).toBe('Cancelled queued “MR 5737” in Catalog › Tools')
    expect(reported.get(project.id)!.some((one) => one.id === `act:${act.id}`)).toBe(true)
    /* A freed slot starts nothing: it was cancelled. */
    const running = starts.treeRows(project.id, parent, 0)[0]!
    starts.ended(running.id, 'failed', 'gone')
    db.query('update agent_starts set handle = null where id = ?').run(running.id)
    expect(await orchestration.drain(project, parent)).toBe(0)
    /* The person takes the cancel back: it waits again, and its first act takes it out again. */
    expect(await orchestration.takeBack(project, act.id)).toEqual({ ok: true, said: CANCEL_SAYS.back })
    const back = store.queued(parent)
    expect(back.map((one) => one.start.title)).toEqual(['MR 5737'])
    const first = store.logged(parent).find((one) => one.target.startsWith('Queued “MR 5737”'))!
    expect(first.undo).toEqual({ queued: back[0]!.id })
    expect(await orchestration.drain(project, parent)).toBe(1)
  })

  test('refused in words: no such queued start, a malformed number, another parent’s queue, a stopped parent', async () => {
    const { parent, n } = await queuedOne()
    const catalog = placed('c-catalog', ['catalog'])
    expect(await call('cancel_start', { queued: n }, door(catalog))).toEqual({ text: CANCEL_SAYS.none(n), failed: true })
    const root = placed('c-root-2', [])
    expect(await call('cancel_start', { queued: 'one' }, door(root))).toEqual({ text: CANCEL_SAYS.how, failed: true })
    expect(await call('cancel_start', { queued: n + 100 }, door(root))).toEqual({ text: CANCEL_SAYS.none(n + 100), failed: true })
    await orchestration.stop(project, parent)
    expect((await call('cancel_start', { queued: n }, door(root))).failed).toBe(true)
  })

  test('the guard holds it: an act, refused for a run of a stopped parent’s tree', () => {
    expect(ORCHESTRATOR_TOOLS.cancel_start).toEqual({ kind: 'allowed', acts: true })
    expect(orchestratorGuard(db, 'cancel_start', { queued: 1 }, { role: 'tree', project: project.id, parent: 1, depth: 1, held: true })).toBe(GUARD_SAYS.held('cancel_start'))
    expect(orchestratorGuard(db, 'cancel_start', { queued: 1 }, { role: 'tree', project: project.id, parent: 1, depth: 1, held: false })).toBeNull()
  })
})

describe('a place message to a space reaches that space and under it, never above (#744 c)', () => {
  const reader = (space: string[] | null, parts: string[] = []) => ({ module: AGENT, session: 's', epic: space?.[0] ?? null, parts, kehikko: null, ...(space ? { space } : {}) })
  const to = { place: { epic: 'catalog', space: ['catalog', 'tools'] } }

  test('to ["catalog", "tools"]: Tools and below; not Catalog, not Root, not a sibling', () => {
    expect(isFor(to, reader(['catalog', 'tools']))).toBe(true)
    expect(isFor(to, reader(['catalog', 'tools', 'forms']))).toBe(true)
    expect(isFor(to, reader(['catalog']))).toBe(false)
    expect(isFor(to, reader(null))).toBe(false)
    expect(isFor(to, reader(['catalog', 'store']))).toBe(false)
  })

  test('an older reader at an epic with parts picked is at each part it picked', () => {
    expect(isFor(to, { module: AGENT, session: 's', epic: 'catalog', parts: ['tools', 'store'], kehikko: null })).toBe(true)
    expect(isFor(to, { module: AGENT, session: 's', epic: 'catalog', parts: ['store', 'other'], kehikko: null })).toBe(false)
    expect(isFor({ place: { epic: 'catalog', space: ['catalog'] } }, { module: AGENT, session: 's', epic: 'catalog', parts: ['store', 'other'], kehikko: null })).toBe(true)
  })
})
