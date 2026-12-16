import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, SERVICE_CALL_SAYS, nodeAt, type ActivityItem, type AgentTasks, type ServicesCallResult } from 'kehikot-module-protocol'
import { spendServerPass, writePlan } from 'kehikot-module-protocol/serve'

import { AgentStarts, type StartRow } from '../server/agents/agentStarts.ts'
import { ServiceCalls, type ServiceCallDeps } from '../server/agents/serviceCalls.ts'
import { StepFolders, type StepFolderDeps } from '../server/agents/stepFolders.ts'
import { QUIET_ENV } from '../server/base/quietEnv.ts'
import { forgetOriginDefaults } from '../server/git/baseBranch.ts'
import { changedIn } from '../server/git/ownCheckout.ts'
import { runOwnGit, type OwnGit } from '../server/git/ownGit.ts'
import { ensureDoorPlaces, issue, resolveHere, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { createEpic, editParts } from '../server/projects/holdings.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { SpaceCheckouts } from '../server/projects/spaceCheckout.ts'
import { SpaceCheckoutRows } from '../server/projects/spaceCheckoutRows.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { SpacePlanKeys } from '../server/projects/spacePlanKeys.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'
import { writeStartsMost } from '../server/settings/startsRule.ts'
import { START_SAYS, STEP_SAYS, startLabel, stepRunsSaid, type StartOffer, type StartState } from '../src/shared/serviceCalls.ts'
import { WORKTREE_SAYS, type WorktreeHad } from '../src/shared/worktreeOnDemand.ts'
import { WorktreeOnDemand } from '../server/agents/worktreeOnDemand.ts'

/*
 * A start for a step of a module's plan (`services.call` with `step`, protocol 2.117.0): a space of its own under the
 * step's space, made after Start. No worktree is made for a start (worktree on demand): it works in the project
 * folder, and its space's worktree is made the first time its conversation asks (`WorktreeOnDemand`, `my_worktree`).
 * Real git, real repositories and real HTTP to a stand-in agent, all in a scratch folder on ports the system gave.
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-start-step-')))
const globalConfig = join(root, 'gitconfig')
const environments = [process.env, QUIET_ENV as Record<string, string | undefined>]
const was = environments.map((env) => env.GIT_CONFIG_GLOBAL)
beforeAll(() => {
  writeFileSync(globalConfig, '')
  for (const env of environments) env.GIT_CONFIG_GLOBAL = globalConfig
})
afterAll(() => {
  environments.forEach((env, at) => {
    if (was[at] === undefined) delete env.GIT_CONFIG_GLOBAL
    else env.GIT_CONFIG_GLOBAL = was[at]
  })
  setSpaceChanges(null)
  rmSync(root, { recursive: true, force: true })
})

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

const PLANNER = 'stand.planner'
const OTHER = 'stand.other'
const PLAIN: Agent = { module: 'stand.one', name: 'One', tasks: { name: 'One', program: 'One Code', start: '/api/tasks/start', view: '/app?session={session}' } }
const TAKER: Agent = { module: 'stand.two', name: 'Two', tasks: { name: 'Two', program: 'two', start: '/api/task', view: '/app?open={session}', takes: ['folder'] } }
const STEP = { epic: 'auth', id: 'wire' }
const BODY = { title: 'Wire it up', brief: 'Do the step.', step: STEP }
const SUB = ['auth', 'login', 'wire-the-login']

interface Agent {
  module: string
  name: string
  tasks: AgentTasks
}
interface Posted {
  path: string
  body: Record<string, unknown>
}

let count = 0
let at: string
let dir: string
let db: Database
let project: Project
let rows: SpaceCheckoutRows
let spaces: SpacePlanKeys
let starts: AgentStarts
let calls: ServiceCalls
let deps: ServiceCallDeps
let stepFolders: StepFolders
let onDemand: WorktreeOnDemand
let agent: Agent
let posted: Posted[]
let lists: ActivityItem[][]
let failures: string[]
let records: Map<string, Omit<Recorded, 'projectUid'>>
let server: ReturnType<typeof Bun.serve>
let handles = 0

/** A project with the spaces auth and auth/login, and the planner's plan: `wire` in login, `whole` of the epic; the other module's `theirs`. */
function lay(folder: string): void {
  createEpic(folder, { slug: 'auth', title: 'Auth' })
  editParts(folder, 'auth', { add: { name: 'Login' } })
  writePlan(folder, PLANNER, 'auth', { steps: [{ id: 'wire', title: 'Wire the login', part: 'login' }, { id: 'whole', title: 'Check the whole of it' }] } as never)
  writePlan(folder, OTHER, 'auth', { steps: [{ id: 'theirs', title: 'Theirs' }] } as never)
}

function repository(folder: string): void {
  mkdirSync(folder, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', folder])
  writeFileSync(join(folder, 'a.md'), 'a\n')
  writeFileSync(join(folder, '.gitignore'), '.kehikot/\n')
  git(folder, 'add', '.')
  git(folder, 'commit', '-q', '-m', 'first')
  const origin = `${folder}-origin.git`
  execFileSync('git', ['clone', '-q', '--bare', folder, origin])
  git(folder, 'remote', 'add', 'origin', origin)
  git(folder, 'fetch', '-q', 'origin')
  git(folder, 'remote', 'set-head', 'origin', 'main')
}

/** This host as it starts, over the database there is: again is a restart. `checkouts`: what makes a worktree. */
function boot(over: { git?: OwnGit; steps?: Partial<StepFolderDeps>; makingAnswerMs?: number } = {}): void {
  rows = new SpaceCheckoutRows(db)
  spaces = new SpacePlanKeys(db)
  setSpaceChanges((path, change) => {
    rows.follow(path, change)
    spaces.follow(path, change)
  })
  const checkouts = new SpaceCheckouts({ rows, projectById: (id) => projectById(db, id), home: '/nowhere', ...(over.git ? { git: over.git } : {}) })
  const steps = new StepFolders({ projectById: (id) => projectById(db, id), checkouts, rows, spaces, changed: (folder) => changedIn(runOwnGit, folder), ...over.steps })
  starts = new AgentStarts(db)
  stepFolders = steps
  onDemand = new WorktreeOnDemand({ steps, starts })
  deps = {
    starts,
    known: (module) => module === PLANNER || module === OTHER,
    may: (_module, capability) => capability === 'services:call',
    nameOf: (module) => ({ [PLANNER]: 'Planner', [OTHER]: 'Other' })[module] ?? agent.name,
    pathOf: (id) => (id === project.id ? project.path : null),
    kehikkoAt: (id) => (id === project.id ? { id: 7, key: 'wide', name: 'Wide' } : null),
    taskAgent: () => ({ agent: { module: agent.module, name: agent.name }, choose: [], update: [], placed: true }),
    providers: (service) => (service === AGENT_TASKS ? [{ module: agent.module, name: agent.name, placed: null, descriptor: agent.tasks }] : []),
    originOf: async () => `http://127.0.0.1:${server.port}`,
    wake: async () => ({ ok: true }),
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
    uidOf: () => project.uid!,
    rule: () => 'limits',
    atWork: async () => 'unknown',
    list: (_project, items) => lists.push(items),
    failed: (_row, why) => failures.push(why),
    news: () => {},
    steps,
    ...(over.makingAnswerMs ? { makingAnswerMs: over.makingAnswerMs } : {}),
  }
  calls = new ServiceCalls(deps)
}

/** A project, a git repository with an origin unless `plain`. */
function world(kind: 'git' | 'plain' = 'git', over: Parameters<typeof boot>[0] = {}): void {
  forgetOriginDefaults()
  at = join(root, `w${count++}`)
  dir = join(at, 'site')
  if (kind === 'git') repository(dir)
  else mkdirSync(dir, { recursive: true })
  db = open(':memory:')
  ensureDoorPlaces(db)
  ensureSettings(db)
  const added = addProject(db, dir, 'site')
  if (!added.ok) throw new Error(added.why)
  project = projectById(db, added.project.id)!
  lay(dir)
  boot(over)
}

beforeEach(() => {
  agent = PLAIN
  posted = []
  lists = []
  failures = []
  records = new Map()
  handles = 0
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      posted.push({ path: new URL(request.url).pathname, body: (await request.json()) as Record<string, unknown> })
      return Response.json({ outcome: 'started', session: `h-${(handles += 1)}`, pending: true })
    },
  })
})
afterEach(() => {
  server.stop(true)
  db?.close()
})

const call = (body: unknown = BODY) => ({ module: PLANNER, project: project.id, kehikko: 'wide' as string | null, params: { service: 'agent.tasks', op: 'start', body } })
const offered = async (body: unknown = BODY): Promise<StartOffer> => {
  const got = await calls.offer(call(body))
  if (!('offer' in got)) throw new Error(`no offer: ${got.result.why}`)
  return got.offer
}
const press = (body: unknown = BODY): Promise<StartState> => calls.start({ ...call(body), from: { epic: 'auth', parts: [] }, agent: null, again: false })

/** A start once it is past making and starting: how its module answered, or why not. */
async function settled(id: number): Promise<StartRow> {
  for (let tries = 0; tries < 400; tries += 1) {
    const row = starts.get(id)!
    if (row.outcome !== 'making' && row.outcome !== 'starting') return row
    await Bun.sleep(25)
  }
  throw new Error(`start ${id} is still ${starts.get(id)?.outcome}`)
}

const trees = (): number => git(dir, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length
const counted = (table: string): number => db.query<{ n: number }, []>(`select count(*) as n from ${table}`).get()!.n
const underLogin = (): string[] => nodeAt(spaceTree(dir), ['auth', 'login'])!.children.map((one) => one.id)
/** A conversation of a space asking for its worktree (`my_worktree`). */
const ask = (space: readonly string[] = SUB): Promise<WorktreeHad> => onDemand.mine({ project, space: [...space], module: agent.module, conversation: 'c-ask', token: null, via: 'session' })

/** A conversation the host knows by its token, at auth/login on Wide. */
function conversation(n: number): string {
  const token = `token-${String(n).padStart(26, '0')}`
  expect(issue(db, token, agent.module, project.uid!)).toBe(true)
  records.set(token, { epic: 'auth', parts: ['login'], kehikko: 'wide', conversation: `c-${n}` })
  return token
}
const asServer = (token: string, body: unknown = BODY): Promise<ServicesCallResult> => calls.server(PLANNER, { service: 'agent.tasks', op: 'start', body, token }, { named: false, project: null })

describe('the dialog shows what Start would make, and makes nothing', () => {
  test('the step’s own space under its part, the folder beside the repository, the branch, and the base with how old it is', async () => {
    world()
    const offer = await offered()
    expect(offer.step).toMatchObject({ title: 'Wire the login', space: { ids: SUB, names: ['Auth', 'Login', 'Wire the login'], there: false } })
    const checkout = offer.step!.checkout
    if (checkout.outcome !== 'none') throw new Error(JSON.stringify(checkout))
    expect(checkout.folder.startsWith(join(at, 'site-worktrees.noindex'))).toBe(true)
    expect(checkout.branch.startsWith('space/')).toBe(true)
    expect(checkout.base).toMatchObject({ branch: 'main', of: 'origin', commit: git(dir, 'rev-parse', 'origin/main').trim() })
    expect(typeof checkout.base.fetchedAt).toBe('number')
    /* Every agent starts in the project folder; the worktree is made when it asks. */
    expect(stepRunsSaid(offer.step!, PLAIN)).toBe('One starts in the project folder. The space’s own worktree is made the first time it asks for it, to change files, never before; work that only reads or plans never has one.')
    /* Nothing is there for it: no space, no folder, no branch, no row. */
    expect(underLogin()).toEqual([])
    expect(existsSync(join(at, 'site-worktrees.noindex'))).toBe(false)
    expect(git(dir, 'branch', '--list', 'space/*').trim()).toBe('')
    expect([counted('space_checkouts'), counted('space_plan_keys'), counted('agent_starts'), posted.length]).toEqual([0, 0, 0, 0])
    /* A step of the whole epic is under the epic. */
    expect((await offered({ ...BODY, step: { epic: 'auth', id: 'whole' } })).step!.space.ids).toEqual(['auth', 'check-the-whole-of-it'])
  })

  test('with no step (2.138.0, one start path): it works in the space it names, else where the person stands, in that space’s own worktree; Root in the project folder', async () => {
    world()
    /* Root: the project itself, nothing to make. */
    const atRoot = await offered({ title: 'Plain', brief: 'No step.' })
    expect(atRoot.step).toMatchObject({ space: { ids: [], there: true }, checkout: { outcome: 'no-git' } })
    /* A named space at any depth is offered with its worktree as it would be; nothing is made. */
    const deep = await offered({ title: 'Plain', brief: 'No step.', space: ['auth', 'login'] })
    expect(deep.step).toMatchObject({ space: { ids: ['auth', 'login'], names: ['Auth', 'Login'], there: true } })
    expect(deep.step!.checkout.outcome).toBe('none')
    expect(trees()).toBe(1)
    /* The person's press with no space works where they stand: Auth, in the project folder, with no worktree made. */
    const row = await settled((await press({ title: 'Plain', brief: 'No step.' })).id)
    expect(row.space).toEqual(['auth'])
    expect(posted[0]!.body).not.toHaveProperty('step')
    expect(posted[0]!.body.space).toEqual(['auth'])
    expect(posted[0]!.body.place).toMatchObject({ epic: 'auth', space: ['auth'] })
    expect(underLogin()).toEqual([])
    expect(trees()).toBe(1)
    /* A space the project does not have is declined in words, with nothing made. */
    const none = await calls.offer(call({ title: 'Plain', brief: 'No step.', space: ['auth', 'nope'] }))
    expect('result' in none && none.result.why).toBe(START_SAYS.noSpace)
  })
})

describe('Start makes the step’s space and no worktree; the first ask makes it', () => {
  test('a start makes no folder: the space is made, every agent is sent the project folder and a brief that says how to ask', async () => {
    for (const one of [PLAIN, TAKER]) {
      world()
      agent = one
      const row = await settled((await press()).id)
      expect(row.outcome).toBe('accepted')
      expect(nodeAt(spaceTree(dir), SUB)!.name).toBe('Wire the login')
      expect(row.space).toEqual(SUB)
      expect(row.place).toEqual({ epic: 'auth', parts: ['login'], kehikko: 'wide', space: SUB })
      /* No worktree, no folder beside the repository, no branch, no row. */
      expect(row.checkout).toBeNull()
      expect(trees()).toBe(1)
      expect(existsSync(join(at, 'site-worktrees.noindex'))).toBe(false)
      expect(git(dir, 'branch', '--list', 'space/*').trim()).toBe('')
      expect(counted('space_checkouts')).toBe(0)
      const body = posted.at(-1)!.body
      expect(body).toMatchObject({ project: project.path, place: { space: SUB }, space: SUB, step: { module: PLANNER, epic: 'auth', id: 'wire' }, asker: { module: PLANNER } })
      expect(body).not.toHaveProperty('folder')
      expect(body).not.toHaveProperty('branch')
      expect(body.brief).toBe(`Do the step.\n\n${WORKTREE_SAYS.brief}`)
      expect(row.works).toBe(WORKTREE_SAYS.works(SUB))
      expect(calls.state(project.id, row.id)).toMatchObject({ phase: 'starting', works: row.works })
    }
  })

  test('the first ask makes it once, through the one maker; asked again, and twice at once, it is the same one', async () => {
    world()
    await settled((await press()).id)
    const offer = await offered({ ...BODY, title: 'Look first' })
    const said = offer.step!.checkout as { folder: string; branch: string }
    const first = await ask()
    if (first.outcome !== 'made') throw new Error(JSON.stringify(first))
    /* What the dialog said would be made is what was. */
    expect([first.folder, first.branch]).toEqual([said.folder, said.branch])
    expect(first.space).toEqual(SUB)
    expect(trees()).toBe(2)
    expect(rows.get(project.uid!, SUB, '.')).toMatchObject({ folder: first.folder, branch: first.branch, by: agent.module })
    const [two, three] = await Promise.all([ask(), ask()])
    expect([two, three]).toEqual([{ ...first, outcome: 'kept' }, { ...first, outcome: 'kept' }])
    expect([trees(), counted('space_checkouts')]).toEqual([2, 1])
    /* The dialog finds it there now. */
    expect((await offered({ ...BODY, title: 'Look again' })).step).toMatchObject({ space: { ids: SUB, there: true }, checkout: { outcome: 'found', folder: first.folder, ready: true } })
  })

  test('a run that never asks never gets one, and a conversation that only reads is not even offered the ask', async () => {
    world()
    const [a, b] = await Promise.all([press(), press({ ...BODY, title: 'At the same time' })])
    const [one, two] = await Promise.all([settled(a.id), settled(b.id)])
    expect([one.outcome, two.outcome]).toEqual(['accepted', 'accepted'])
    expect(underLogin()).toEqual(['wire-the-login'])
    expect([trees(), counted('space_checkouts')]).toEqual([1, 0])
    expect(existsSync(join(at, 'site-worktrees.noindex'))).toBe(false)
    const { mcp } = await import('../server/mcp/mcp.ts')
    const about = { name: 'kehikko', version: '0' }
    const listed = await mcp({ id: 1, method: 'tools/list' }, { db, readsOnly: true } as never, about)
    expect((listed.body as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name)).not.toContain('my_worktree')
  })

  test('Root is the project itself, and a project with no repository has none: said, not refused, nothing made', async () => {
    world()
    expect(await ask([])).toEqual({ outcome: 'none', why: WORKTREE_SAYS.root })
    expect(trees()).toBe(1)
    world('plain')
    expect(await ask(['auth', 'login'])).toEqual({ outcome: 'none', why: WORKTREE_SAYS.noRepository })
    expect(existsSync(join(at, 'site-worktrees.noindex'))).toBe(false)
    expect(await onDemand.mine(null)).toEqual({ outcome: 'failed', why: WORKTREE_SAYS.nowhere })
  })

  test('a worktree the space has, with changed files, is kept as it is and said', async () => {
    world()
    await settled((await press()).id)
    const made = await ask()
    if (made.outcome !== 'made') throw new Error(JSON.stringify(made))
    writeFileSync(join(made.folder, 'mine.txt'), 'not committed\n')
    writeFileSync(join(made.folder, 'a.md'), 'changed\n')
    const offer = await offered({ ...BODY, title: 'Go on' })
    expect(offer.step!.checkout).toMatchObject({ outcome: 'found', ready: true, changed: 2 })
    expect(stepRunsSaid(offer.step!, PLAIN)).toBe('One starts in the project folder. It is given the space’s worktree when it asks for it, to change files.')
    const row = await settled((await press({ ...BODY, title: 'Go on' })).id)
    expect(row.outcome).toBe('accepted')
    expect(await ask()).toMatchObject({ outcome: 'kept', folder: made.folder })
    expect(trees()).toBe(2)
    expect(git(made.folder, 'status', '--porcelain').split('\n').filter(Boolean).sort()).toEqual([' M a.md', '?? mine.txt'])
  })

  test('what is changed in the project folder and not committed is said, and is not in the worktree', async () => {
    world()
    writeFileSync(join(dir, 'a.md'), 'here only\n')
    const checkout = (await offered()).step!.checkout
    expect(checkout.outcome === 'none' && checkout.notes[0]).toBe('A file is changed in the project folder and not committed: the worktree starts without it.')
  })

  test('a space the person moved is still the step’s; one they removed is not used again', async () => {
    world()
    await settled((await press()).id)
    editSpaces(dir, { create: { parent: ['auth', 'login'], name: 'Elsewhere' } })
    expect(editSpaces(dir, { move: { path: SUB, parent: ['auth', 'login', 'elsewhere'] } }).outcome).toBe('changed')
    const moved = ['auth', 'login', 'elsewhere', 'wire-the-login']
    expect((await offered({ ...BODY, title: 'After the move' })).step!.space).toMatchObject({ ids: moved, there: true })
    const row = await settled((await press({ ...BODY, title: 'After the move' })).id)
    expect(row.space).toEqual(moved)
    expect(editSpaces(dir, { remove: { path: moved, confirm: true } }).outcome).toBe('changed')
    expect((await offered({ ...BODY, title: 'After removal' })).step!.space.there).toBe(false)
  })
})

describe('a project with no repository of its own', () => {
  test('the space is made and has no worktree, which is said; the agent works in the project folder, and an ask says why there is none', async () => {
    world('plain')
    agent = TAKER
    const offer = await offered()
    expect(offer.step!.checkout).toEqual({ outcome: 'no-git', why: 'This project has no git repository of its own in its folder, so its spaces have no worktree.' })
    expect(stepRunsSaid(offer.step!, TAKER)).toContain('It works in the project folder')
    const row = await settled((await press()).id)
    expect(row.outcome).toBe('accepted')
    expect(nodeAt(spaceTree(dir), SUB)).toBeTruthy()
    expect(row.checkout).toBeNull()
    expect(row.works).toBe(WORKTREE_SAYS.works(SUB))
    expect(await ask()).toEqual({ outcome: 'none', why: WORKTREE_SAYS.noRepository })
    expect(posted[0]!.body).toMatchObject({ project: project.path, place: { space: SUB } })
    expect(posted[0]!.body).not.toHaveProperty('folder')
    expect(existsSync(join(at, 'site-worktrees.noindex'))).toBe(false)
  })
})

describe('hostile steps', () => {
  const bad: [string, unknown][] = [
    ['a path for an epic', { epic: '../x', id: 'wire' }],
    ['a path for a step', { epic: 'auth', id: '../../etc' }],
    ['a step the plan has not', { epic: 'auth', id: 'nope' }],
    ['an epic of every object', { epic: 'constructor', id: 'wire' }],
    ['a prototype', { epic: '__proto__', id: 'wire' }],
    ['a module of its own saying', { epic: 'auth', id: 'wire', module: OTHER }],
    ['another module’s step', { epic: 'auth', id: 'theirs' }],
    ['a word', 'wire'],
    ['null', null],
    ['a very long id', { epic: 'auth', id: 'w'.repeat(500) }],
    ['a folder beside it', { epic: 'auth', id: 'wire', folder: '/etc' }],
  ]
  test('each is declined in words, at the offer, the press and from a server; nothing is made, sent or counted', async () => {
    world()
    const token = conversation(1)
    for (const [what, step] of bad) {
      const body = { ...BODY, step }
      const offer = await calls.offer(call(body))
      expect('result' in offer && offer.result.outcome, what).toBe('declined')
      expect((await press(body)).phase, what).toBe('failed')
      expect((await asServer(token, body)).outcome, what).toBe('declined')
    }
    expect((await calls.offer(call({ ...BODY, step: { epic: 'auth', id: 'nope' } }))) as unknown).toEqual({ result: { outcome: 'declined', why: SERVICE_CALL_SAYS.noStep, answer: null } })
    expect([counted('agent_starts'), counted('space_plan_keys'), counted('space_checkouts'), posted.length]).toEqual([0, 0, 0, 0])
    expect(underLogin()).toEqual([])
    expect(existsSync(join(at, 'site-worktrees.noindex'))).toBe(false)
  })

  test('a step whose epic is no space of the project is declined, as is a host that cannot read steps', async () => {
    world()
    writePlan(dir, PLANNER, 'gone', { steps: [{ id: 'wire', title: 'Nowhere' }] } as never)
    expect(await calls.offer(call({ ...BODY, step: { epic: 'gone', id: 'wire' } }))).toEqual({ result: { outcome: 'declined', why: STEP_SAYS.noSpace, answer: null } })
    const without = new ServiceCalls({ ...deps, steps: undefined })
    expect(await without.offer(call())).toEqual({ result: { outcome: 'declined', why: SERVICE_CALL_SAYS.noStep, answer: null } })
  })
})

describe('fails closed, and a restart in the middle', () => {
  test('a worktree that cannot be made fails the ask in words, never the start; the next ask finishes it', async () => {
    world('git', { git: async (folder, args, options) => (args[0] === 'reset' ? { code: 1, out: '', bytes: new Uint8Array(), err: 'stopped here' } : runOwnGit(folder, args, options)) })
    const row = await settled((await press()).id)
    expect(row.outcome).toBe('accepted')
    expect(posted).toHaveLength(1)
    const failed = await ask()
    expect(failed.outcome).toBe('failed')
    expect(failed.outcome === 'failed' && failed.why).toStartWith('No worktree was made: ')
    /* The same ask again, on a host whose git works: the half-made one is finished. */
    boot()
    const again = await ask()
    expect(again).toMatchObject({ outcome: 'made', space: SUB })
    expect(trees()).toBe(2)
  })

  test('a host that stopped while making: the start failed, nothing was sent, and a making by a live host is left alone', async () => {
    world()
    const { row } = starts.byPerson({ project: project.id, module: PLANNER, asker: null, agent: PLAIN, title: 'T', brief: 'B', place: null, folder: project.path, step: { module: PLANNER, ...STEP } })
    expect(row.outcome).toBe('making')
    const other = starts.byPerson({ project: project.id, module: PLANNER, asker: null, agent: PLAIN, title: 'T2', brief: 'B', place: null, folder: project.path, step: { module: PLANNER, ...STEP } }).row
    db.query('update agent_starts set maker = 999999 where id = ?').run(other.id)
    const restarted = new AgentStarts(db, Date.now, (pid) => pid === 999999)
    expect(restarted.get(row.id)).toMatchObject({ outcome: 'failed', why: STEP_SAYS.stopped })
    expect(restarted.get(other.id)!.outcome).toBe('making')
    new AgentStarts(db, Date.now, () => false)
    expect(starts.get(other.id)).toMatchObject({ outcome: 'failed', why: STEP_SAYS.stopped })
    /* Its making, ended so, sends nothing even if it comes back. */
    expect(starts.made(row.id, { space: SUB, checkout: null, place: null, works: '' })).toBe(false)
  })
})

describe('from a conversation, within the limits', () => {
  test('made under the row that counts it: at work while making, said in the Inbox, accepted when the module’s server cannot wait', async () => {
    world('git', { makingAnswerMs: 1 })
    writeStartsMost(db, { running: 1 })
    let open!: () => void
    const held = new Promise<void>((done) => (open = done))
    const place = stepFolders.place.bind(stepFolders)
    stepFolders.place = async (...args) => {
      await held
      return place(...args)
    }
    /* Known before the first start, so it is not taken for one that start may be. */
    const second = conversation(2)
    const first = await asServer(conversation(1))
    expect(first).toEqual({ outcome: 'answered', why: '', answer: { outcome: 'started', pending: true, why: '' } })
    const making = db.query<{ id: number }, []>('select id from agent_starts').get()!.id
    expect(starts.get(making)!.outcome).toBe('making')
    expect(lists.at(-1)!.map((one) => [one.label, one.state])).toEqual([[startLabel({ agent: PLAIN, title: 'Wire it up', phase: 'starting', making: true }), 'working']])
    /* One at work, and the person said one: the second is refused, making counts. */
    expect(await asServer(second, { ...BODY, title: 'Second' })).toMatchObject({ outcome: 'declined', why: expect.stringContaining('at most 1 at once') })
    open()
    const row = await settled(making)
    expect(row.outcome).toBe('accepted')
    expect(posted).toHaveLength(1)
    expect(lists.at(-1)!.map((one) => one.state)).toEqual(['done'])
  })

  test('one guard (2.138.0): a conversation starts only in its own space’s subtree — its own space when it names none, never above or beside', async () => {
    world()
    const plain = { title: 'Plain', brief: 'No step.' }
    /* Above it: Auth is not in Auth › Login or under it. */
    const above = await asServer(conversation(1), { ...plain, space: ['auth'] })
    expect(above).toMatchObject({ outcome: 'declined', why: START_SAYS.outside('Auth', 'Auth › Login') })
    /* Root is above every space. */
    expect(await asServer(conversation(2), { ...plain, space: [] })).toMatchObject({ outcome: 'declined', why: START_SAYS.outside('Root', 'Auth › Login') })
    /* A step its plan files above the conversation is judged by where it is made: refused too. */
    expect(await asServer(conversation(3), { ...BODY, step: { epic: 'auth', id: 'whole' } })).toMatchObject({ outcome: 'declined', why: START_SAYS.outside('Auth', 'Auth › Login') })
    expect(posted).toEqual([])
    expect(counted('agent_starts')).toBe(0)
    /* Naming none: its own space, in the project folder: no worktree until it asks. */
    const own = await asServer(conversation(4), plain)
    expect(own.outcome).toBe('answered')
    const row = await settled(db.query<{ id: number }, []>('select id from agent_starts order by id desc').get()!.id)
    expect(row.space).toEqual(['auth', 'login'])
    expect(posted.at(-1)!.body.space).toEqual(['auth', 'login'])
    expect(trees()).toBe(1)
  })

  test('a conversation’s start is not held to a worktree: one that cannot be made fails only the ask', async () => {
    world('git', { git: async (folder, args, options) => (args[0] === 'reset' ? { code: 1, out: '', bytes: new Uint8Array(), err: 'stopped here' } : runOwnGit(folder, args, options)) })
    const result = await asServer(conversation(1))
    expect(result.outcome).toBe('answered')
    expect(posted).toHaveLength(1)
    expect((await ask()).outcome).toBe('failed')
  })
})
