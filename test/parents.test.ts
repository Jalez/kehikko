import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, LIMITS, ORCHESTRATION, spaceDir, type AgentTasks, type SpaceNode } from 'kehikot-module-protocol'
import { spendServerPass, writeSpaceOwn } from 'kehikot-module-protocol/serve'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { DELEGATE_SAYS, PARENT_SAYS, Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ORCHESTRATOR_ROUTES } from '../server/agents/orchestrator/routes.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { ServiceCalls, taskAgentOn } from '../server/agents/serviceCalls.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { call, TOOL_NAMES, type Door } from '../server/mcp/mcp.ts'
import { GUARD_SAYS, ORCHESTRATOR_TOOLS, orchestratorGuard } from '../server/mcp/orchestratorGuard.ts'
import { ROOT_RENAME_SAYS } from '../server/mcp/tools/editSpace.ts'
import { ensureDoorPlaces, issue, resolveHere, type Here, type Recorded } from '../server/messages/doorPlaces.ts'
import { heldMessages, WITHHELD_SAYS } from '../server/messages/heldMessages.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { AgentMessages } from '../server/messages/agentMessages.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { editSpaceLinks, readSpaceLinks } from '../server/projects/spaceLinks.ts'
import { swapSpaceKehikko } from '../server/projects/swapSpaceKehikko.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { writeStartsMost } from '../server/settings/startsRule.ts'
import { ORCHESTRATOR_START_SAYS, START_SAYS, type StartsRule } from '../src/shared/serviceCalls.ts'
import { PARENT_INBOX_MODULE, PARENT_WORDS, SUB_SPACES_WORDS, parentActItem, parentChange, stopSaid, subSpacesControl, subSpacesShapeOf } from '../src/shared/orchestrator.ts'
import { activityItemSchema, type ActivityItem } from 'kehikot-module-protocol'
import type { Entry } from '../src/shared/inbox.ts'

/**
 * Parent spaces, the host's half (protocol 2.128.0, 2.129.0): who is a parent (the root, a top-level space, a space
 * with sub-spaces; never by set_my_place), its tools held to its own subtree, the never-list for what it started and
 * not for the conversation the person talks to, depth and limits counted under the topmost running parent, the queue,
 * its acts as Inbox items with Take back, the person's switch, Start sub-spaces and Stop — holding even where a program cannot stop. Real HTTP between
 * the host's relay and a stand-in agent module that asks whether the host vouched; every place and database is
 * scratch, every port the system's.
 */

const PLANNER = 'stand.planner'
const AGENT = 'stand.one'
const TASKS_STOPPING: AgentTasks = { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}', stop: '/api/tasks/stop' }
const TASKS_NO_STOP: AgentTasks = { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}' }
const TREE: SpaceNode[] = [
  { id: 'auth', name: 'Auth', children: [{ id: 'login', name: 'Login', children: [{ id: 'form', name: 'Form', children: [] }] }, { id: 'store', name: 'Session store', children: [] }] },
  { id: 'ci', name: 'CI', children: [] },
]
const TREE_NAMES: Record<string, string> = { auth: 'Auth', 'auth/login': 'Login', 'auth/login/form': 'Form', 'auth/store': 'Session store', ci: 'CI' }
const token = (n: number | string) => `token-${String(n).padStart(26, '0')}`

let folder: string
let db: Database
let project: Project
let other: Project
let now: number
let rule: StartsRule
let tasks: AgentTasks
let records: Map<string, Omit<Recorded, 'projectUid'>>
let posted: { path: string; body: Record<string, unknown> }[]
let stopAnswer: () => Response
let server: ReturnType<typeof Bun.serve>
let starts: AgentStarts
let calls: ServiceCalls
let store: ParentStore
let orchestration: Orchestration
let changed: number
let runs: number
let entries: Entry[]
/** How many times the Inbox's entries were asked for. */
let entriesAsked = 0
/** The host's own list of parents as last said to the Inbox, per project. */
let reported: Map<number, ActivityItem[]>
/** What the host told sessions. */
let told: { to: { module: string; session: string }; body: string }[]

/** The "after" edges between spaces (`spaces.links`): Auth before CI, Login before Session store — each parent one chain. */
let edges: { from: string[]; to: string[] }[]
/** How the stand-in agent's program spells a skill, as its manifest says (`skillPrefixOf`). */
let prefix: '/' | '$' | null
/** No agent module can take a task. */
let noAgent: boolean

function boot(): void {
  starts = new AgentStarts(db, () => now)
  const providers = (service: string) => (service === AGENT_TASKS && !noAgent ? [{ module: AGENT, name: 'One', placed: null, descriptor: tasks }] : [])
  calls = new ServiceCalls({
    tree: () => TREE,
    starts,
    known: (module) => module === PLANNER,
    may: () => true,
    nameOf: (module) => (module === AGENT ? 'One' : module),
    pathOf: (id) => (id === project.id ? project.path : id === other.id ? other.path : null),
    kehikkoAt: (id) => (id === project.id ? { id: 7, key: 'wide', name: 'Wide' } : null),
    taskAgent: (id, root, kehikko) => taskAgentOn({ providers, agentsOn: () => ({ agents: [AGENT], primary: null }) }, id, root, kehikko),
    providers,
    originOf: async (module) => (module === AGENT ? `http://127.0.0.1:${server.port}` : null),
    wake: async () => ({ ok: true }),
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
    uidOf: (id) => (id === project.id ? project.uid! : other.uid!),
    rule: () => rule,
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
    rule: () => rule,
    tree: () => TREE,
    entries: () => ((entriesAsked += 1), entries),
    nameOf: (module) => (module === AGENT ? 'One' : module),
    changed: () => void (changed += 1),
    inbox: (id, items) => void reported.set(id, items),
    say: (_id, to, body) => {
      told.push({ to, body })
      return { ok: true, id: told.length }
    },
    edges: () => edges,
    skillPrefixOf: (module) => (module === AGENT ? prefix : null),
    startIn: (ask) => calls.byHost(ask),
  })
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'orchestrator-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const make = (name: string) => {
    const added = addProject(db, mkdtempSync(join(folder, `${name}-`)), name)
    if (!added.ok) throw new Error(added.why)
    return added.project
  }
  project = make('thesis')
  other = make('other')
  now = Date.now()
  rule = 'limits'
  tasks = TASKS_STOPPING
  records = new Map()
  posted = []
  changed = 0
  runs = 0
  entries = []
  reported = new Map()
  told = []
  edges = [
    { from: ['auth'], to: ['ci'] },
    { from: ['auth', 'login'], to: ['auth', 'store'] },
  ]
  prefix = null
  noAgent = false
  stopAnswer = () => Response.json({ outcome: 'stopped', why: '' })
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      const url = new URL(request.url)
      const body = (await request.json()) as Record<string, unknown>
      posted.push({ path: url.pathname, body })
      if (url.pathname === '/api/tasks/stop') return stopAnswer()
      runs += 1
      /* Started at once, under its own conversation id: what it starts can be told apart. */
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

/** A conversation the host knows by a token, placed in a space. */
function conversation(id: string, space: string[] = ['auth'], where: Project = project): string {
  const one = token(id)
  now += 5
  expect(issue(db, one, AGENT, where.uid!, now)).toBe(true)
  now += 5
  records.set(one, { epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: 'wide', conversation: id, space })
  return one
}

function hereOf(tok: string, id: string, space: string[], where: Project = project): Here {
  return { token: tok, via: 'token', module: AGENT, conversation: id, project: where, epic: space[0] ?? null, parts: space.slice(1, 2), key: 'wide', canvas: null, space }
}

/** The conversation Kehikot placed in a space (`[]`: at the project, the root): its place, as a parent's. */
function placed(id: string, space: string[]): Here {
  return hereOf(conversation(id, space), id, space)
}

/** A live conversation of the Inbox, placed in a space: what makes a space's conversation live. */
function live(id: string, space: string[], state: Entry['state'] = 'working'): void {
  entries.push({ module: AGENT, name: 'One', id: `conv:${id}`, label: id, state, priority: 'normal', refs: [], place: space.length ? { epic: space[0]!, parts: space.slice(1, 2), space } : undefined, session: id, entered: now, opened: now, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry)
}

/** The row of the parent space at a path. */
const rowAt = (space: string[]) => store.of(project.id, space)

const startIn = (here: Here, space: string[] | string, title: string) => orchestration.startInSpace(here, orchestration.who(here), { space, title, brief: `Do ${title}.` })

const door = (here: Here | null): Door => ({ db, here, orchestration, which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] }) as unknown as Door

/** A run of a tree asks for a start through its module's server, as `services.call` does. */
const serverStart = (tok: string, title: string) => calls.server(PLANNER, { service: 'agent.tasks', op: 'start', body: { title, brief: `Do ${title}.` }, token: tok }, { named: false, project: null })

describe('the guard covers every tool of the door', () => {
  test('every name in names.ts is classified: allowed, pinned or refused', () => {
    for (const name of TOOL_NAMES) expect(ORCHESTRATOR_TOOLS[name]?.kind ?? 'unclassified').toMatch(/^(allowed|pinned|refused)$/)
    expect(Object.keys(ORCHESTRATOR_TOOLS).sort()).toEqual([...TOOL_NAMES].sort())
  })

  test('the source of the table names every tool spelled in names.ts, so a new tool fails here until it is classified', () => {
    const names = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'names.ts'), 'utf8')
    const table = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'orchestratorGuard.ts'), 'utf8')
    const spelled = [...names.slice(names.indexOf('TOOL_NAMES = [')).matchAll(/^\s+'([a-z_]+)',$/gm)].map((m) => m[1]!)
    expect(spelled.length).toBe(TOOL_NAMES.length)
    for (const name of spelled) expect(table).toMatch(new RegExp(`^\\s+${name}: \\{ kind: '(allowed|pinned|refused)'|^\\s+${name}: \\{\\n\\s+kind: '(allowed|pinned|refused)'`, 'm'))
  })

  test('the guard sits in door dispatch, before any tool runs', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'mcp.ts'), 'utf8')
    const at = source.indexOf('export async function call(')
    const body = source.slice(at, source.indexOf('\n}\n', at))
    expect(body.indexOf('orchestratorGuard(')).toBeGreaterThan(0)
    expect(body.indexOf('orchestratorGuard(')).toBeLessThan(body.indexOf('tool.run('))
  })

  test('the space’s own orchestrating is gone: no tool proposes or sets it', () => {
    expect(TOOL_NAMES as readonly string[]).not.toContain('set_space_orchestration')
    expect(TOOL_NAMES as readonly string[]).not.toContain('propose_orchestration')
  })
})

describe('who is a parent', () => {
  test('the root (placed at the project), a top-level space, a space with sub-spaces; never a leaf below the top', () => {
    expect(orchestration.who(placed('c-root', []))).toMatchObject({ role: 'parent', space: [] })
    expect(orchestration.who(placed('c-auth', ['auth']))).toMatchObject({ role: 'parent', space: ['auth'] })
    expect(orchestration.who(placed('c-ci', ['ci']))).toMatchObject({ role: 'parent', space: ['ci'] })
    expect(orchestration.who(placed('c-login', ['auth', 'login']))).toMatchObject({ role: 'parent', space: ['auth', 'login'] })
    expect(orchestration.who(placed('c-store', ['auth', 'store']))).toEqual({ role: 'none' })
    expect(orchestration.who(placed('c-form', ['auth', 'login', 'form']))).toEqual({ role: 'none' })
  })

  test('a place named with set_my_place gives no parent powers, and its tools say so', async () => {
    const named: Here = { ...hereOf(token('named'), 'c-named', ['auth']), via: 'session', token: null }
    expect(orchestration.who(named)).toEqual({ role: 'none' })
    expect(await startIn(named, ['auth', 'login'], 'x')).toEqual({ text: PARENT_SAYS.named('start_in_space'), failed: true })
  })

  test('one rule for the wakes and the tools, at the root and at every depth: a conversation Kehikot placed by itself is neither woken as a parent nor given parent tools (#549)', async () => {
    for (const space of [[], ['auth'], ['auth', 'login']]) {
      /* Kehikot set this one's place by itself (no token record: `via: 'session'`, not named): live there, all the same. */
      const settled: Here = { ...hereOf(token(`s-${space.length}`), `c-settled-${space.length}`, space), via: 'session', token: null }
      live(`c-settled-${space.length}`, space)
      expect(orchestration.who(settled)).toEqual({ role: 'none' })
      expect(await orchestration.readOrchestration(settled, orchestration.who(settled))).toEqual({ text: PARENT_SAYS.named('read_orchestration'), failed: true })
      expect(orchestration.parentConversation(project.id, space)).toBeNull()
      /* The one the person placed there by its token: claimed on its first door call, woken and given the tools alike. */
      const id = `c-placed-${space.length}`
      live(id, space)
      const here = placed(id, space)
      expect(orchestration.who(here)).toMatchObject({ role: 'parent', space })
      expect(orchestration.parentConversation(project.id, space)).toEqual({ module: AGENT, session: id })
      expect((await orchestration.readOrchestration(here, orchestration.who(here))).failed).toBe(false)
    }
  })

  test('the person’s switch makes it an ordinary conversation, and its sub-spaces work with the person', async () => {
    const auth = placed('c-auth', ['auth'])
    expect(orchestration.setOff(project, ['auth'], true)).toEqual({ ok: true })
    expect(orchestration.who(auth)).toEqual({ role: 'none' })
    expect((await startIn(auth, ['auth', 'login'], 'x')).text).toBe(PARENT_SAYS.off('Auth'))
    expect(orchestration.setOff(project, ['auth', 'store'], true)).toEqual({ ok: false, why: 'Auth › Session store has no sub-spaces.' })
    expect(orchestration.setOff(project, [], true)).toEqual({ ok: true })
    expect(orchestration.who(placed('c-root', []))).toEqual({ role: 'none' })
  })
})

describe('a parent acts over its own subtree only', () => {
  test('start_in_space in its own subtree, at any depth (2.138.0, the one start guard); never a sibling, its own parent or another branch', async () => {
    const login = placed('c-login', ['auth', 'login'])
    expect((await startIn(login, ['auth', 'login', 'form'], 'Form')).failed).toBe(false)
    /* Its own space is in its subtree: the same guard as every start. */
    expect((await startIn(login, ['auth', 'login'], 'Here')).failed).toBe(false)
    for (const space of [['auth', 'store'], ['auth'], ['ci']]) {
      const said = await startIn(login, space, 'Elsewhere')
      expect(said.failed).toBe(true)
      expect(said.text).toContain('is not in Auth › Login or under it')
    }
    /* The root reaches every space. */
    const root = placed('c-root', [])
    expect((await startIn(root, ['ci'], 'CI')).failed).toBe(false)
    expect((await startIn(root, ['auth', 'login', 'form'], 'Deep')).failed).toBe(false)
  })

  test('watch the same way', () => {
    const auth = placed('c-auth', ['auth'])
    const watch = (about: Record<string, unknown>) => orchestration.watch(auth, orchestration.who(auth), { about, when: 'done', why: 'after it' })
    expect(watch({ space: ['auth', 'store'] }).failed).toBe(false)
    expect(watch({ space: ['ci'] }).text).toContain('is not under Auth')
    expect(watch({ step: { module: 'stand.plans', epic: 'auth', id: 's1' } }).failed).toBe(false)
    expect(watch({ step: { module: 'stand.plans', epic: 'ci', id: 's1' } }).text).toContain('is not under Auth')
  })

  test('a link it made below it is logged with Take back; one reaching out of its subtree, or another conversation’s, is not its act', () => {
    const auth = placed('c-auth', ['auth'])
    const after = (from: string[], to: string[]) => orchestration.linkedBy(auth, { from, to, kind: 'blocks' })
    after(['auth', 'login'], ['auth', 'store'])
    after(['auth', 'login'], ['ci'])
    orchestration.linkedBy(hereOf(conversation('c-else', ['ci']), 'c-else', ['ci']), { from: ['auth', 'login'], to: ['auth', 'store'], kind: 'shares' })
    expect(store.logged(rowAt(['auth']).id).map((one) => one.target)).toEqual(['Linked Auth › Login blocks Auth › Session store'])
  })

  test('a run of a stopped parent’s tree is refused a link between spaces; the parent’s own conversation and anyone else are not', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    const run = hereOf(conversation('c-run-1', ['auth', 'login']), 'c-run-1', ['auth', 'login'])
    expect(orchestration.editRefusal(run)).toBeNull()
    await orchestration.stop(project, rowAt(['auth']).id)
    expect(orchestration.editRefusal(run)).toBe(PARENT_SAYS.heldLink)
    expect(orchestration.editRefusal(auth)).toBeNull()
  })

  test('the brief says who started it, and where to report', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    const sent = posted.find((one) => one.path === '/api/tasks/start')!
    expect(String(sent.body.brief)).toStartWith('Started by the conversation of your parent space Auth: One c-auth (module stand.one). Report to it with send_message')
    expect(String(sent.body.brief)).toEndWith('Do Login.')
    const root = placed('c-root', [])
    await startIn(root, ['ci'], 'CI')
    expect(String(posted.at(-1)!.body.brief)).toContain('your parent space Root, the root space')
  })
})

describe('the never-list holds for what a parent started, and adds nothing to the conversation the person talks to', () => {
  test('a parent’s own conversation is not held to the table: its powers are added', async () => {
    const auth = placed('c-auth', ['auth'])
    const caller = orchestration.who(auth)
    for (const name of ['pin_version', 'set_tracker_source', 'mark_disposition', 'set_parts'] as const) expect(orchestratorGuard(db, name, {}, caller)).toBeNull()
    expect(orchestratorGuard(db, 'read_canvas', { project: other.path }, caller)).toBeNull()
  })

  test('a run it started is refused each “never”, in words, and another project', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    const run = hereOf(conversation('c-run-1', ['auth', 'login']), 'c-run-1', ['auth', 'login'])
    const caller = orchestration.who(run)
    expect(caller).toMatchObject({ role: 'tree', depth: 1, held: false })
    for (const name of ['pin_version', 'set_tracker_source', 'mark_disposition', 'set_parts'] as const) {
      expect(orchestratorGuard(db, name, {}, caller)).toMatch(/^Work a space started never .+: .+ is refused for it, whatever the person set\. Ask the person, or your parent space’s conversation\.$/)
    }
    expect(orchestratorGuard(db, 'edit_space', { remove: { path: ['auth'], confirm: true } }, caller)).toContain('never deletes anything')
    expect(orchestratorGuard(db, 'edit_space', { create: { name: 'Docs' } }, caller)).toBeNull()
    expect(orchestratorGuard(db, 'read_canvas', { project: other.path }, caller)).toBe(GUARD_SAYS.elsewhere('read_canvas'))
    expect(orchestratorGuard(db, 'read_canvas', { project: project.name }, caller)).toBeNull()
    const refused = await call('pin_version', { module: AGENT, version: null }, door(run))
    expect(refused.failed).toBe(true)
    expect(refused.text).toContain('never changes a setting of the person’s')
  })

  test('organising the tree is everyone’s: edit_space creates, renames and moves anywhere in the project, for every conversation; only removing is held from a run', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    const run = hereOf(conversation('c-run-1', ['auth', 'login']), 'c-run-1', ['auth', 'login'])
    const ci = placed('c-ci', ['ci'])
    for (const caller of [orchestration.who(auth), orchestration.who(run), orchestration.who(ci)]) {
      /* Outside its own subtree too: the subtree rule is for starting and handing work, never for organising the tree. */
      expect(orchestratorGuard(db, 'edit_space', { create: { parent: ['ci'], name: 'Runner' } }, caller)).toBeNull()
      expect(orchestratorGuard(db, 'edit_space', { rename: { path: ['auth'], name: 'Sign-in' } }, caller)).toBeNull()
      expect(orchestratorGuard(db, 'edit_space', { move: { path: ['auth', 'login'], parent: ['ci'] } }, caller)).toBeNull()
    }
    expect(orchestratorGuard(db, 'edit_space', { remove: { path: ['ci'], confirm: true } }, orchestration.who(auth))).toBeNull()
    expect(orchestratorGuard(db, 'edit_space', { remove: { path: ['ci'], confirm: true } }, orchestration.who(run))).toContain('never deletes anything')
  })

  test('renaming the root renames nothing: it is called Root, and is not renamed', async () => {
    const auth = placed('c-auth', ['auth'])
    const got = await call('edit_space', { project: project.path, rename: { path: [], name: 'Other' } }, door(auth))
    expect(got.failed).toBe(true)
    expect(got.text).toBe(ROOT_RENAME_SAYS)
  })

  test('no MCP tool can change the limits, a switch, Start, Stop or Take back: those routes are the page’s alone', () => {
    for (const route of ['settings', 'switch', 'start', 'stop', 'ask', 'takeBack'] as const) expect(PAGE_ONLY).toContain(ORCHESTRATOR_ROUTES[route].path)
    const tools = readFileSync(join(import.meta.dir, '..', 'server', 'mcp', 'tools', 'orchestrator.ts'), 'utf8')
    expect(tools).not.toMatch(/configure\(|setOff\(|\.start\(|\.stop\(|\.resume\(|takeBack\(/)
  })

  test('a settings change is read whole, inside its bounds, and names no space', () => {
    expect(parentChange({ project: 1, atWork: 3, depth: 2 })).toEqual({ ok: true, change: { atWork: 3, depth: 2 } })
    /* The bound is 100 since protocol 2.164.0 (#741). */
    expect(parentChange({ atWork: 11 }).ok).toBe(true)
    expect(parentChange({ atWork: 101 }).ok).toBe(false)
    expect(parentChange({ startsAnHour: 0 }).ok).toBe(false)
    expect(parentChange({ depth: 4 }).ok).toBe(false)
    expect(parentChange({ answersForMe: 'yes' }).ok).toBe(false)
    expect(parentChange({ space: ['auth'] }).ok).toBe(false)
  })
})

describe('depth and limits, counted under the topmost running parent', () => {
  test('its starts are depth 1; what they start is depth 2 while the person lets it, and no deeper', async () => {
    const auth = placed('c-auth', ['auth'])
    expect((await startIn(auth, ['auth', 'login'], 'Login')).failed).toBe(false)
    const parent = rowAt(['auth']).id
    expect(starts.treeRows(project.id, parent, 0).map((one) => [one.parent, one.depth])).toEqual([[parent, 1]])
    const child = conversation('c-run-1', ['auth', 'login'])
    expect((await serverStart(child, 'Helper')).outcome).toBe('answered')
    const grandchild = conversation('c-run-2', ['auth', 'login'])
    const third = await serverStart(grandchild, 'Helper of a helper')
    expect(third.outcome).toBe('declined')
    expect(third.why).toBe(ORCHESTRATOR_START_SAYS.depth(2))
    /* Where the limit is set, by the heading the page shows it under and the window's own title (#700). */
    expect(third.why).toContain(`Project settings › ${PARENT_WORDS.heading}, from the gear on the project’s row in the projects menu`)
    expect(third.why).not.toContain('Settings › Project')
    orchestration.configure(project, { depth: 3 })
    expect((await serverStart(grandchild, 'Helper of a helper')).outcome).toBe('answered')
    expect(starts.treeRows(project.id, parent, 0).map((one) => one.depth)).toEqual([1, 2, 3])
  })

  test('a parent under another running parent counts against the one above, and a sibling’s are its own', async () => {
    orchestration.configure(project, { atWork: 2 })
    const root = placed('c-root', [])
    const auth = placed('c-auth', ['auth'])
    expect((await startIn(root, ['ci'], 'CI')).failed).toBe(false)
    expect((await startIn(auth, ['auth', 'login'], 'Login')).failed).toBe(false)
    /* The root runs: Auth’s start counted with the root's, two of two. */
    const third = await startIn(auth, ['auth', 'store'], 'Store')
    expect(third.text).toContain(ORCHESTRATOR_START_SAYS.running(2))
    expect(third.text).toContain('waits in your queue (1 of 10)')
    /* With the root switched off, Auth is the top: its own count is one of two. */
    orchestration.setOff(project, [], true)
    expect(orchestration.of(rowAt(['auth']).id)!.top).toEqual(['auth'])
    expect((await startIn(auth, ['auth', 'store'], 'Store again')).text).toStartWith('Started “Store again”')
  })

  test('an ordinary conversation’s starts are not a parent’s count, and theirs are not its', async () => {
    orchestration.configure(project, { startsAnHour: 1, atWork: 10 })
    writeStartsMost(db, { running: 10, hour: 1 })
    expect((await serverStart(conversation('c-leaf', ['auth', 'store']), 'Outside')).outcome).toBe('answered')
    const auth = placed('c-auth', ['auth'])
    expect((await startIn(auth, ['auth', 'login'], 'Inside')).text).toStartWith('Started “Inside”')
    expect((await startIn(auth, ['auth', 'store'], 'Inside again')).text).toContain(ORCHESTRATOR_START_SAYS.hour(1))
    expect((await serverStart(conversation('c-leaf-2', ['auth', 'store']), 'Outside again')).why).toBe(START_SAYS.hour(1))
  })

  test('Never in Settings › Conversations still stops everything', async () => {
    const auth = placed('c-auth', ['auth'])
    rule = 'never'
    expect(await startIn(auth, ['auth', 'login'], 'One')).toEqual({ text: PARENT_SAYS.never, failed: true })
    expect(posted.length).toBe(0)
  })

  test('with no Map anywhere, a parent works: nothing it does waits on a map setting or a drawing of the spaces', async () => {
    expect((await startIn(placed('c-auth', ['auth']), ['auth', 'login'], 'One')).failed).toBe(false)
    expect(orchestration.view(project)).not.toHaveProperty('mapOn')
  })
})

describe('the queue', () => {
  test('at most ten wait; a freed limit starts the oldest, in order, as the parent’s last-seen conversation', async () => {
    const auth = placed('c-auth', ['auth'])
    const parent = rowAt(['auth']).id
    orchestration.configure(project, { atWork: 1 })
    expect((await startIn(auth, ['auth', 'login'], 'Running')).failed).toBe(false)
    for (let n = 1; n <= ORCHESTRATION.QUEUED; n++) expect((await startIn(auth, ['auth', 'store'], `Waiting ${n}`)).failed).toBe(false)
    const full = await startIn(auth, ['auth', 'store'], 'One too many')
    expect(full.failed).toBe(true)
    expect(full.text).toContain(PARENT_SAYS.queueFull)
    expect(await orchestration.drain(project, parent)).toBe(0)
    const running = starts.treeRows(project.id, parent, 0)[0]!
    starts.ended(running.id, 'failed', 'gone')
    db.query('update agent_starts set handle = null where id = ?').run(running.id)
    expect(await orchestration.drain(project, parent)).toBe(1)
    expect(store.queued(parent).map((one) => one.start.title)[0]).toBe('Waiting 2')
    expect(store.logged(parent).find((one) => one.target.includes('“Waiting 1”'))!.target).toStartWith('Started “Waiting 1”')
  })
})

describe('Take back, per act', () => {
  test('a start: its run is stopped through its module', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    const parent = rowAt(['auth']).id
    const line = store.logged(parent).find((one) => one.act === 'start')!
    /* Its act is an item of the Inbox, by its id, in the parent's place, until it is taken back. */
    expect(reported.get(project.id)!.find((one) => one.id === `act:${line.id}`)).toMatchObject({ state: 'done', place: { epic: 'auth', space: ['auth'] }, group: 'Auth' })
    /* Every item is one the protocol takes, at every depth (a place's parts are never empty). */
    for (const item of reported.get(project.id)!) expect(activityItemSchema.safeParse(item).success).toBe(true)
    expect(activityItemSchema.safeParse(parentActItem({ id: 9, act: 'link', target: 'Linked', at: now }, ['auth', 'login', 'form'], ['Auth', 'Login', 'Form'])).success).toBe(true)
    /* Another project names nothing of this one's. */
    expect((await orchestration.takeBack(other, line.id)).ok).toBe(false)
    expect(await orchestration.takeBack(project, line.id)).toEqual({ ok: true, said: 'Its run was stopped.' })
    expect(posted.at(-1)).toEqual({ path: '/api/tasks/stop', body: { project: project.path, session: 'c-run-1', why: 'The person took this start back.' } })
    expect((await orchestration.takeBack(project, line.id)).ok).toBe(false)
    /* Taken back, it leaves the Inbox at once. */
    expect(reported.get(project.id)!.some((one) => one.id === `act:${line.id}`)).toBe(false)
  })

  test('a link it made is removed', async () => {
    const auth = placed('c-auth', ['auth'])
    const link = { from: ['auth', 'login'], to: ['auth', 'store'], kind: 'blocks' as const, at: new Date(now).toISOString(), by: { module: AGENT, name: 'One' } }
    expect(editSpaceLinks(project.path, { add: link }).outcome).toBe('changed')
    orchestration.linkedBy(auth, { from: ['auth', 'login'], to: ['auth', 'store'], kind: 'blocks' })
    const parent = rowAt(['auth']).id
    const line = store.logged(parent).find((one) => one.act === 'link')!
    expect(await orchestration.takeBack(project, line.id)).toEqual({ ok: true, said: 'The link was removed.' })
    const read = readSpaceLinks(project.path)
    expect(read.ok && read.file.links.length).toBe(0)
  })

  test('a kehikko swap: Take back puts back exactly the kehikko the space had (Jalez/kehikko#726)', async () => {
    placed('c-auth', ['auth'])
    const parent = rowAt(['auth']).id
    const main = createCanvas(db, 'Main', project.id)
    const review = createCanvas(db, 'Review', project.id)
    const kept = new SpaceKehikot(db)
    kept.remember(project.id, 'auth/login', main.key)
    const swapped = swapSpaceKehikko(db, project.id, ['auth', 'login'], { kind: 'use', canvas: review })
    if (!swapped.ok) throw new Error(swapped.why)
    const line = store.log(parent, 'kehikko', 'Swapped the kehikko of Auth › Login to Review', { ...swapped.undo })
    expect(reported.get(project.id)!.some((one) => one.id === `act:${line}`)).toBe(true)
    expect(await orchestration.takeBack(project, line)).toEqual({ ok: true, said: 'The space uses the kehikko Main again.' })
    expect(kept.ownOf(project.id, 'auth/login')).toBe(main.key)
    expect((await orchestration.takeBack(project, line)).ok).toBe(false)
  })

  test('a watch is removed; an answer cannot be taken back', async () => {
    const auth = placed('c-auth', ['auth'])
    expect(orchestration.watch(auth, orchestration.who(auth), { about: { space: ['auth', 'store'] }, when: 'done', why: 'after the store' }).failed).toBe(false)
    const parent = rowAt(['auth']).id
    const line = store.logged(parent).find((one) => one.act === 'watch')!
    expect(await orchestration.takeBack(project, line.id)).toEqual({ ok: true, said: 'The watch was removed.' })
    expect(store.openWatches(parent).length).toBe(0)
    const answer = store.log(parent, 'answer', 'Answered a question meant for the person', null)
    expect(await orchestration.takeBack(project, answer)).toEqual({ ok: false, why: PARENT_SAYS.noAnswerBack })
    /* An answer is an item too, with no Take back (`answer:<n>` is no host question). */
    expect(reported.get(project.id)!.find((one) => one.id === `answer:${answer}`)!.detail).toContain('An answer cannot be taken back.')
  })
})

describe('Stop, per parent', () => {
  test('empties its queue, ends its watches, asks each run to stop; its sibling runs on', async () => {
    const auth = placed('c-auth', ['auth'])
    const ci = placed('c-ci', ['ci'])
    orchestration.configure(project, { atWork: 1 })
    orchestration.setOff(project, [], true)
    await startIn(auth, ['auth', 'login'], 'Running')
    await startIn(auth, ['auth', 'store'], 'Waiting')
    orchestration.watch(auth, orchestration.who(auth), { about: { space: ['auth', 'store'] }, when: 'done', why: 'after it' })
    const parent = rowAt(['auth']).id
    const done = await orchestration.stop(project, parent)
    expect(done.ok && done.runs.map((one) => one.outcome)).toEqual(['stopped'])
    expect(store.get(parent)!.stoppedAt).not.toBeNull()
    expect(store.queued(parent)).toEqual([])
    expect(store.openWatches(parent)).toEqual([])
    const line = orchestration.view(project).parents.find((one) => one.ids.join('/') === 'auth')!
    expect(subSpacesControl(line, false)).toEqual({ kind: 'start', can: false, why: SUB_SPACES_WORDS.noConversation('Auth') })
    /* Its own parent tools refuse; reading still answers; CI is untouched. */
    expect((await startIn(auth, ['auth', 'login'], 'More')).text).toBe(PARENT_SAYS.stopped('Auth'))
    expect((await orchestration.readOrchestration(auth, orchestration.who(auth))).failed).toBe(false)
    expect(orchestration.who(ci)).toMatchObject({ role: 'parent', on: true })
    expect(orchestration.resume(project, parent)).toEqual({ ok: true })
    expect(store.get(parent)!.stoppedAt).toBeNull()
  })

  test('says it stopped at once: open views are told before any run’s module has answered', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Running')
    let release: () => void = () => {}
    const held = new Promise<void>((done) => void (release = done))
    stopAnswer = (() => held.then(() => Response.json({ outcome: 'stopped', why: '' }))) as unknown as () => Response
    const parent = rowAt(['auth']).id
    const before = changed
    const stopping = orchestration.stop(project, parent)
    await new Promise((done) => setTimeout(done, 50))
    /* The module has not answered, and the views already show the truth. */
    expect(changed).toBeGreaterThan(before)
    expect(orchestration.view(project).parents.find((one) => one.ids.join('/') === 'auth')!.stoppedAt).not.toBeNull()
    release()
    const done = await stopping
    expect(done.ok && done.runs.map((one) => one.outcome)).toEqual(['stopped'])
  })

  test('holds its tree even where the program cannot stop: no message in or out, no acting call, no start', async () => {
    tasks = TASKS_NO_STOP
    boot()
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Running')
    const parent = rowAt(['auth']).id
    const child = conversation('c-run-1', ['auth', 'login'])
    const childHere = hereOf(child, 'c-run-1', ['auth', 'login'])
    const done = await orchestration.stop(project, parent)
    expect(done.ok && done.runs).toEqual([{ id: starts.treeRows(project.id, parent, 0)[0]!.id, outcome: 'none', why: 'One can’t stop a run yet; Kehikot holds it apart instead.' }])
    const caller = orchestration.who(childHere)
    expect(caller).toMatchObject({ role: 'tree', held: true })
    expect(orchestratorGuard(db, 'send_message', {}, caller)).toBe(GUARD_SAYS.held('send_message'))
    expect(orchestratorGuard(db, 'read_messages', {}, caller)).toBeNull()
    expect((await serverStart(child, 'Helper')).why).toBe(ORCHESTRATOR_START_SAYS.stopped)
    const messages = messageDesk({
      db,
      messages: heldMessages(new AgentMessages(db), (p, m, s) => orchestration.withheld(p, m, s)),
      resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
      nameOf: () => 'One',
      changed: () => {},
    })
    const sent = await messages.serverAnswer(AGENT, 'messages.send', { token: child, body: 'hello', to: { project: true } })
    expect(sent).toEqual({ ok: true, data: { outcome: 'declined', id: null, why: WITHHELD_SAYS } })
    expect((await messages.serverAnswer(AGENT, 'messages.send', { token: conversation('c-outsider', ['ci']), body: 'to everyone', to: { project: true } })).ok).toBe(true)
    const read = (await messages.serverAnswer(AGENT, 'messages.read', { token: child })) as { ok: true; data: { messages: unknown[] } }
    expect(read.data.messages).toEqual([])
    expect(orchestration.resume(project, parent)).toEqual({ ok: true })
    expect(orchestration.who(childHere)).toMatchObject({ role: 'tree', held: false })
    const after = (await messages.serverAnswer(AGENT, 'messages.read', { token: child })) as { ok: true; data: { messages: unknown[] } }
    expect(after.data.messages.length).toBe(1)
  })

  test('asks agent.tasks stop for every run of its tree, deeper ones too, and says "cannot" in words while holding them', async () => {
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Worker')
    const parent = rowAt(['auth']).id
    expect((await serverStart(conversation('c-run-1', ['auth', 'login']), 'Helper')).outcome).not.toBe('declined')
    let asked = 0
    stopAnswer = () => (++asked === 1 ? Response.json({ outcome: 'stopped', why: '' }) : Response.json({ outcome: 'cannot', why: 'Its program runs outside a terminal One started.' }))
    const done = await orchestration.stop(project, parent)
    if (!done.ok) throw new Error(done.why)
    expect(posted.filter((one) => one.path === '/api/tasks/stop').map((one) => one.body.session).sort()).toEqual(['c-run-1', 'c-run-2'])
    expect(done.runs.map((one) => one.outcome).sort()).toEqual(['cannot', 'stopped'])
    expect(starts.treeRows(project.id, parent, 0).every((one) => one.stopped !== null)).toBe(true)
    expect(stopSaid(done.runs)).toContain('One run could not be stopped by its module; Kehikot holds it apart')
    orchestration.resume(project, parent)
    expect(starts.treeRows(project.id, parent, 0).map((one) => one.stopSaid)).toEqual(['', ''])
  })
})

describe('what a conversation is told of its family (my_place)', () => {
  test('a top-level space names Root as its parent, and its live conversation when there is one', () => {
    const auth = placed('c-auth', ['auth'])
    expect(orchestration.familyWords(auth)[0]).toBe(`Its parent space: Root, the root space. It has no live conversation now: work with the person directly.`)
    live('c-root', [])
    /* Live at the root is not enough: it is the parent once it claims the root by its token (its first door call). */
    expect(orchestration.familyWords(auth)[0]).toBe(`Its parent space: Root, the root space. It has no live conversation now: work with the person directly.`)
    orchestration.who(placed('c-root', []))
    expect(orchestration.familyWords(auth)[0]).toBe(
      `Its parent space: Root, the root space. Its conversation is One c-root (module stand.one): report to it with send_message when you are done or blocked, and ask it about the work. It works out with the person what only they decide.`,
    )
    live('c-login', ['auth', 'login'])
    expect(orchestration.familyWords(auth)[1]).toBe('Its sibling spaces: CI (ci).')
    expect(orchestration.familyWords(auth)[2]).toStartWith('Its sub-spaces: Login (auth/login, 1 conversation), Session store (auth/store, no conversation). As their parent, this conversation may start work in them')
  })

  test('the root says it is called Root, and a leaf has no sub-spaces; set_my_place gives no powers', () => {
    expect(orchestration.familyWords(placed('c-root', []))[0]).toBe('This conversation is in the root space, called Root: it has no parent and works with the person directly.')
    expect(orchestration.familyWords(placed('c-store', ['auth', 'store']))).toEqual([
      'Its parent space: Auth (auth). It has no live conversation now: work with the person directly.',
      'Its sibling spaces: Login (auth/login).',
      'It has no sub-spaces.',
    ])
    const named: Here = { ...hereOf(token('named'), 'c-named', ['auth']), via: 'session', token: null }
    expect(orchestration.familyWords(named)[2]).toContain('A place a conversation named itself with set_my_place, or one Kehikot set by itself when it had none, gives no parent powers and no parent wakes.')
  })

  test('each sub-space is listed with what it is for, and a parent placed by Kehikot is told to delegate (2.138.0)', () => {
    mkdirSync(spaceDir(project.path, ['auth', 'login'])!, { recursive: true })
    writeSpaceOwn(project.path, 'kehikot.planner', ['auth', 'login'], { doneWhen: [{ id: 'a', text: 'People sign in with a passkey', done: false }, { id: 'b', text: 'Old done', done: true }] })
    const words = orchestration.familyWords(placed('c-auth', ['auth']))
    expect(words[2]).toContain('Login (auth/login, no conversation) — for: People sign in with a passkey; Old done')
    expect(words[2]).toContain('Session store (auth/store, no conversation).')
    expect(words.at(-1)).toBe(DELEGATE_SAYS)
    /* The same at Root. */
    expect(orchestration.familyWords(placed('c-root', [])).at(-1)).toBe(DELEGATE_SAYS)
  })

  test('a switched-off parent says its sub-spaces work with the person', () => {
    orchestration.setOff(project, ['auth'], true)
    live('c-auth', ['auth'])
    expect(orchestration.familyWords(placed('c-login', ['auth', 'login']))[0]).toBe('Its parent space: Auth (auth). The person switched off its running of its sub-spaces: work with the person directly.')
  })
})

describe('the page’s view, and a restart', () => {
  test('the root and every space with sub-spaces, each with its live conversations and switch; its acts are Inbox items', async () => {
    live('c-auth', ['auth'])
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    const view = orchestration.view(project)
    expect(view.parents.map((one) => one.ids.join('/'))).toEqual(['', 'auth', 'auth/login'])
    const line = view.parents.find((one) => one.ids.join('/') === 'auth')!
    expect([line.live.map((one) => one.session), line.atWork]).toEqual([['c-auth'], 1])
    expect(subSpacesControl(line, false)).toEqual({ kind: 'stop' })
    expect([...orchestration.marks(project)]).toEqual([['auth', 'on'], ['auth/login', 'on'], ['ci', 'on']])
    expect(reported.get(project.id)!.map((one) => one.label)).toEqual(['Started “Login” in Auth › Login with One'])
    /* read_orchestration reads the same items the Inbox shows. */
    const read = await orchestration.readOrchestration(auth, orchestration.who(auth))
    expect(read.text).toContain(`- ${PARENT_INBOX_MODULE}/${reported.get(project.id)![0]!.id}: Started “Login” in Auth › Login with One`)
    reported.clear()
    boot()
    orchestration.sayInbox(project.id)
    expect(reported.get(project.id)!.length).toBe(1)
  })

  test('a view places the live conversations once, however many lines ask (#611)', () => {
    live('c-auth', ['auth'])
    live('c-login', ['auth', 'login'])
    live('c-root', [])
    const before = entriesAsked
    const view = orchestration.view(project)
    /* Each line asked `liveIn` once or twice, and each ask placed every entry in the tree again. */
    expect(entriesAsked - before).toBe(1)
    expect(view.parents.map((one) => [one.ids.join('/'), one.live.map((live) => live.session)])).toEqual([
      ['', ['c-root']],
      ['auth', ['c-auth']],
      ['auth/login', ['c-login']],
    ])
    /* Outside a view each ask reads the entries as they are now. */
    live('c-auth-2', ['auth'])
    expect(orchestration.liveIn(project.id, ['auth']).map((one) => one.session)).toEqual(['c-auth', 'c-auth-2'])
  })
})

describe('Start sub-spaces, the same at Root and at every depth', () => {
  const SAID: Record<string, string> = { '': 'Root', auth: 'Auth', 'auth/login': 'Auth › Login' }
  for (const space of [[], ['auth'], ['auth', 'login']] as string[][]) {
    const at = space.join('/') || 'Root'
    const id = `c-${space.join('-') || 'root'}`
    test(`${at}: Start switches it on, resumes it and tells its conversation; Stop stops it; nothing is started by the press`, async () => {
      const name = space.length ? TREE_NAMES[space.join('/')]! : 'Root'
      const row = store.of(project.id, space)
      /* No conversation there: switched on, nobody told, and it says so. */
      orchestration.setOff(project, space, true)
      expect(orchestration.start(project, space)).toEqual({ ok: true, said: `Switched on. ${SUB_SPACES_WORDS.noConversation(name)}` })
      expect(store.get(row.id)!.off).toBe(false)
      expect(told).toEqual([])
      live(id, space)
      /* A live conversation alone is not its parent: the one placed there that claimed it is (#553). */
      expect(orchestration.view(project).parents.find((one) => one.ids.join('/') === space.join('/'))!.conversation).toBeNull()
      orchestration.who(placed(id, space))
      orchestration.setOff(project, space, true)
      const off = orchestration.view(project).parents.find((one) => one.ids.join('/') === space.join('/'))!
      expect(subSpacesControl(off, false)).toEqual({ kind: 'start', can: true })
      expect(orchestration.start(project, space).ok).toBe(true)
      expect(told.at(-1)).toEqual({ to: { module: AGENT, session: id }, body: SUB_SPACES_WORDS.told(SAID[space.join('/')]!) })
      expect(store.get(row.id)!.off).toBe(false)
      const on = orchestration.view(project).parents.find((one) => one.ids.join('/') === space.join('/'))!
      expect(subSpacesControl(on, false)).toEqual({ kind: 'stop' })
      expect(runs).toBe(0)
      await orchestration.stop(project, row.id)
      /* Stop tells its conversation the same way Start does: one line from the host, so it stops handing out work. */
      expect(told.at(-1)).toEqual({ to: { module: AGENT, session: id }, body: SUB_SPACES_WORDS.stoppedTold(SAID[space.join('/')]!) })
      const stopped = orchestration.view(project).parents.find((one) => one.ids.join('/') === space.join('/'))!
      expect(subSpacesControl(stopped, false)).toEqual({ kind: 'start', can: true })
      expect(orchestration.start(project, space).ok).toBe(true)
      expect(store.get(row.id)!.stoppedAt).toBeNull()
      /* Never in Settings › Conversations: switched on, and its conversation is not told to start anything. */
      rule = 'never'
      const before = told.length
      expect(orchestration.start(project, space)).toEqual({ ok: true, said: `Switched on. ${PARENT_SAYS.never}` })
      expect(told.length).toBe(before)
    })
  }

  test('a space with no sub-spaces has no Start', () => {
    live('c-store', ['auth', 'store'])
    expect(orchestration.start(project, ['auth', 'store'])).toEqual({ ok: false, why: 'Auth › Session store has no sub-spaces.' })
  })
})

describe('how a space’s sub-spaces stand, one rule at Root and at every depth', () => {
  const tree: SpaceNode[] = [
    {
      id: 'a',
      name: 'A',
      children: [
        { id: 'b', name: 'B', children: [{ id: 'c', name: 'C', children: [] }, { id: 'd', name: 'D', children: [] }, { id: 'g', name: 'G', children: [] }] },
        { id: 'e', name: 'E', children: [] },
      ],
    },
    { id: 'f', name: 'F', children: [] },
  ]
  test('none, loose or one chain — at Root, at depth 1 and at depth 2', () => {
    /* Root: A and F. */
    expect(subSpacesShapeOf(tree, [], [])).toBe('loose')
    expect(subSpacesShapeOf(tree, [{ from: ['a'], to: ['f'] }], [])).toBe('chain')
    /* An edge deeper in the subtree counts between the two children it runs across. */
    expect(subSpacesShapeOf(tree, [{ from: ['a', 'b'], to: ['f'] }], [])).toBe('chain')
    /* Depth 1: B and E. */
    expect(subSpacesShapeOf(tree, [{ from: ['a'], to: ['f'] }], ['a'])).toBe('loose')
    expect(subSpacesShapeOf(tree, [{ from: ['a', 'b'], to: ['a', 'e'] }], ['a'])).toBe('chain')
    /* Depth 2: C, D and G; two linked and one alone is not a chain covering them. */
    expect(subSpacesShapeOf(tree, [{ from: ['a', 'b', 'd'], to: ['a', 'b', 'c'] }], ['a', 'b'])).toBe('loose')
    expect(subSpacesShapeOf(tree, [{ from: ['a', 'b', 'd'], to: ['a', 'b', 'c'] }, { from: ['a', 'b', 'c'], to: ['a', 'b', 'g'] }], ['a', 'b'])).toBe('chain')
    /* None: no spaces, a leaf at each depth, a space not there. One sub-space alone is a chain. */
    expect(subSpacesShapeOf([], [], [])).toBe('none')
    expect(subSpacesShapeOf(tree, [], ['f'])).toBe('none')
    expect(subSpacesShapeOf(tree, [], ['a', 'b', 'c'])).toBe('none')
    expect(subSpacesShapeOf(tree, [], ['nope'])).toBe('none')
    expect(subSpacesShapeOf([{ id: 'x', name: 'X', children: [{ id: 'y', name: 'Y', children: [] }] }], [], ['x'])).toBe('chain')
  })

  test('the view says each parent’s shape from the links, and the control follows the table: Plan, Organize, Start, Stop', async () => {
    const shapes = () => orchestration.view(project).parents.map((one) => [one.ids.join('/'), one.shape])
    expect(shapes()).toEqual([['', 'chain'], ['auth', 'chain'], ['auth/login', 'chain']])
    edges = []
    expect(shapes()).toEqual([['', 'loose'], ['auth', 'loose'], ['auth/login', 'chain']])
    const line = (ids: string) => orchestration.view(project).parents.find((one) => one.ids.join('/') === ids)
    /* No line: the space has no sub-spaces (CI; a leaf at depth 2). */
    expect(subSpacesControl(line('ci'), false)).toEqual({ kind: 'plan' })
    expect(subSpacesControl(line('auth/store'), false)).toEqual({ kind: 'plan' })
    expect(subSpacesControl(line('auth'), false)).toEqual({ kind: 'organize' })
    /* What runs can always be stopped, chained or not. */
    live('c-auth', ['auth'])
    const auth = placed('c-auth', ['auth'])
    await startIn(auth, ['auth', 'login'], 'Login')
    expect(subSpacesControl(line('auth'), false)).toEqual({ kind: 'stop' })
    expect(subSpacesControl(line('auth/login'), false)).toEqual({ kind: 'start', can: false, why: SUB_SPACES_WORDS.noConversation('Login') })
  })
})

describe('Plan sub-spaces and Organize, the same at Root and at every depth', () => {
  const SAID: Record<string, string> = { '': 'Root', auth: 'Auth', 'auth/login': 'Auth › Login' }
  for (const space of [[], ['auth'], ['auth', 'login']] as string[][]) {
    const at = space.join('/') || 'Root'
    const id = `c-${space.join('-') || 'root'}`
    test(`${at}: its conversation is told one host line naming the skill as its program spells it, and nothing else happens`, async () => {
      live(id, space)
      for (const [spelling, command] of [
        ['$', '$kehikko-spaces'],
        ['/', '/kehikko-spaces'],
        [null, '/kehikko-spaces (or $kehikko-spaces'],
      ] as const) {
        prefix = spelling
        for (const kind of ['plan', 'organize'] as const) {
          /* Whom it went to, and the line's id, so the request can be held in hand and cancelled (`planning.ts`). */
          expect(await orchestration.ask(project, space, kind, 'wide')).toEqual({
            ok: true,
            said: SUB_SPACES_WORDS.askedSaid('One'),
            ids: space,
            name: SAID[space.join('/')]!,
            to: { module: AGENT, session: id },
            message: expect.any(Number),
          })
          const last = told.at(-1)!
          expect(last.to).toEqual({ module: AGENT, session: id })
          expect(last.body).toBe(SUB_SPACES_WORDS.asked(kind, SAID[space.join('/')]!, spelling))
          expect(last.body).toContain(`Run ${command}`)
          expect(last.body).toContain("propose the shape and wait for the person's yes before changing anything")
          expect(last.body.startsWith(kind === 'plan' ? '⟦Sub-spaces · plan⟧' : '⟦Sub-spaces · organize⟧')).toBe(true)
        }
      }
      expect(told.length).toBe(6)
      expect(runs).toBe(0)
      expect(store.find(project.id, space)).toBeNull()
    })
  }

  test('a space with no conversation: one is started with the kehikko’s agent, seeded with that line; pressed again, it is not started twice', async () => {
    prefix = '$'
    const started = { ok: true as const, said: SUB_SPACES_WORDS.startedSaid('One'), ids: ['ci'], name: 'CI', started: AGENT }
    expect(await orchestration.ask(project, ['ci'], 'plan', 'wide')).toEqual(started)
    expect(told).toEqual([])
    expect(runs).toBe(1)
    const sent = posted.find((one) => one.path === '/api/tasks/start')!
    expect(JSON.stringify(sent.body)).toContain(JSON.stringify(SUB_SPACES_WORDS.asked('plan', 'CI', '$')).slice(1, -1))
    expect(JSON.stringify(sent.body)).toContain('"space":["ci"]')
    expect(await orchestration.ask(project, ['ci'], 'plan', 'wide')).toEqual(started)
    expect(runs).toBe(1)
  })

  test('no agent can start one: why, in words, and nothing is started', async () => {
    noAgent = true
    expect(await orchestration.ask(project, ['auth', 'store'], 'plan', 'wide')).toEqual({ ok: false, why: START_SAYS.noAgent })
    expect(runs).toBe(0)
    expect(told).toEqual([])
  })

  test('refused in words: another kind, or a space that is not there', async () => {
    expect(await orchestration.ask(project, ['ci'], 'split', 'wide')).toEqual({ ok: false, why: 'kind is plan or organize.' })
    expect((await orchestration.ask(project, ['nope'], 'plan', 'wide')).ok).toBe(false)
    expect(runs).toBe(0)
  })
})

describe('the chosen orchestrator of protocol 2.122.0 is gone', () => {
  test('its numbers carry over to the person’s limits and every table of it is dropped', () => {
    const old = db
    old.exec(`create table orchestrators (project integer primary key, space text, module text, session text, token text, running integer, hour integer, depth integer, answers_for_me integer, stopped_at integer, at integer)`)
    old.exec(`insert into orchestrators values (${project.id}, '["orch"]', 'stand.one', 'c-orch', null, 5, 12, 3, 1, null, 1)`)
    old.exec(`create table orchestrator_log (id integer primary key)`)
    old.exec(`create table space_orchestration (project integer, space text)`)
    const parents = new ParentStore(old, () => now)
    expect(parents.settings(project.id)).toEqual({ atWork: 5, startsAnHour: 12, depth: 3, answersForMe: true, messagesPerMinute: LIMITS.MESSAGES_PER_MINUTE, messagesPerHour: LIMITS.MESSAGES_PER_HOUR })
    const tables = old.query<{ name: string }, []>("select name from sqlite_master where type = 'table'").all().map((one) => one.name)
    for (const gone of ['orchestrators', 'orchestrator_log', 'space_orchestration']) expect(tables).not.toContain(gone)
  })
})

describe('the view reads what every line shares once (#611)', () => {
  test('the project, the tree and the Inbox are read once per view, not twice per parent line; the shapes once per tree', () => {
    const counted = { project: 0, tree: 0, entries: 0, edges: 0 }
    const viewing = new Orchestration({
      store,
      starts,
      calls,
      projectById: (id) => (counted.project++, id === project.id ? project : null),
      rule: () => rule,
      tree: () => (counted.tree++, TREE),
      entries: () => (counted.entries++, entries),
      nameOf: (module) => module,
      changed: () => {},
      edges: () => (counted.edges++, edges),
    })
    const first = viewing.view(project)
    /* Three parents (Root, Auth, Login) and the live entries read for all of them at once. */
    expect(first.parents.length).toBe(3)
    expect(counted.entries).toBe(1)
    expect(counted.project).toBe(1)
    expect(counted.tree).toBeLessThanOrEqual(2)
    /* The same answer as the one-at-a-time rule: each line's live conversations and shape. */
    for (const line of first.parents) {
      expect(line.live.map(({ module, session }) => ({ module, session }))).toEqual(viewing.liveIn(project.id, line.ids))
      expect(line.shape).toBe(subSpacesShapeOf(TREE, edges, line.ids))
    }
    /* A second view reads the Inbox again (it may have moved), and the tree's shapes only when the tree did. */
    const before = counted.entries
    viewing.view(project)
    expect(counted.entries).toBe(before + 1)
  })
})
