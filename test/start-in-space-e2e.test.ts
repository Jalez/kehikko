import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, PLACE_TOKEN_ARG, type AgentTasks } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { HERE_COMMAND, PARENT_SAYS } from '../server/agents/orchestrator/parentSays.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { ServiceCalls, taskAgentOn } from '../server/agents/serviceCalls.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import type { ToolName } from '../server/mcp/names.ts'
import { doorToken, ensureDoorPlaces, issue, openSession, PLACE_PARAM, resolveHere, type Here, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'

/*
 * "We are still unable to start subspaces from an agent module." End to end, through the door's own tools: a
 * conversation the person filed in a space (and one at Root) calls start_in_space on a sub-space, on a kehikko with
 * several agent modules and no primary one, and the sub-space's work starts — with the agent the person chose for the
 * conversation that asks. Then the host restarts, its modules not up yet, and the same conversation starts another.
 *
 * Real: the place desk (a token answered from its module's record, and what that module last said kept across a
 * restart), the door (`call`), the parent role (`Orchestration`), the one start path (`ServiceCalls.parent`, the
 * kehikko's agent picked by `taskAgentOn`), and HTTP to the agent modules' start endpoints, which ask whether the
 * host vouched (`spendServerPass`). Stand-ins: two agent modules on one scratch server, and their records.
 */

const CLAUDE = 'stand.claude'
const CODEX = 'stand.codex'
const tasksOf = (name: string, start: string): AgentTasks => ({ name, program: name, start, view: '/app?session={session}' })
const AGENTS = [
  { module: CLAUDE, name: 'Claude', tasks: tasksOf('Claude', '/api/claude/start') },
  { module: CODEX, name: 'Codex', tasks: tasksOf('Codex', '/api/codex/start') },
]
const token = (n: number | string) => `token-${String(n).padStart(26, '0')}`

let folder: string
let file: string
let db: Database
let project: Project
let server: ReturnType<typeof Bun.serve>
/** What each agent module's record says of a conversation, by token. */
let records: Map<string, Omit<Recorded, 'projectUid'>>
/** Whether the agent modules answer: after a restart they are not up yet. */
let up: boolean
/** The kehikko's primary agent, as the person chose it in Kehikko settings (none by default). */
let primary: string | null
/** What reached each agent module's start endpoint. */
let started: { path: string; body: Record<string, unknown> }[]
let host: ReturnType<typeof boot>

function boot() {
  const origin = () => `http://127.0.0.1:${server.port}`
  const desk = placeDesk({
    db,
    hostUrl: () => 'http://127.0.0.1:1/mcp',
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async (module) => (AGENTS.some((one) => one.module === module) && up ? origin() : null),
    fetch: (async (url: string) => {
      const place = records.get(new URL(url).searchParams.get(PLACE_PARAM) ?? '') ?? null
      return new Response(JSON.stringify({ ok: true, place }), { status: 200 })
    }) as unknown as typeof fetch,
  })
  const starts = new AgentStarts(db)
  const providers = (service: string) => (service === AGENT_TASKS ? AGENTS.map((one) => ({ module: one.module, name: one.name, placed: null, descriptor: one.tasks })) : [])
  const nameOf = (module: string) => AGENTS.find((one) => one.module === module)?.name ?? module
  let orchestration: Orchestration | null = null
  const calls = new ServiceCalls({
    tree: spaceTree,
    starts,
    known: (module) => AGENTS.some((one) => one.module === module),
    may: () => true,
    nameOf,
    pathOf: (id) => (id === project.id ? project.path : null),
    kehikkoAt: (id) => (id === project.id ? { id: 7, key: 'wide', name: 'Wide' } : null),
    /* Both agent modules are on the kehikko; the primary is whatever the person chose (none by default). */
    taskAgent: (id, root, kehikko, asker) => taskAgentOn({ providers, agentsOn: () => ({ agents: [CLAUDE, CODEX], primary }) }, id, root, kehikko, asker),
    providers,
    originOf: async (module) => (AGENTS.some((one) => one.module === module) ? origin() : null),
    wake: async () => ({ ok: true }),
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => records.get(asked) ?? null),
    uidOf: () => project.uid!,
    rule: () => 'limits',
    atWork: async () => 'unknown',
    list: () => {},
    failed: () => {},
    news: () => {},
    makingAnswerMs: 2000,
    parentOf: (id) => orchestration!.of(id),
  })
  orchestration = new Orchestration({
    store: new ParentStore(db),
    starts,
    calls,
    projectById: (id) => projectById(db, id),
    rule: () => 'limits',
    tree: spaceTree,
    entries: () => [],
    nameOf,
    changed: () => {},
  })
  const door = (here: Here | null, session: string | null = null): Door =>
    ({ db, here, session, orchestration, which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] }) as unknown as Door
  /**
   * A tool called on a connection, as the server's door answers it: the key on the door's URL (`url`), else one
   * passed in the arguments or bound to the session (`doorToken`), answered from its module's record (`resolve`).
   */
  const tool = async (url: string | null, name: ToolName, args: Record<string, unknown>, session: string = openSession(db, 'Claude Code')) => {
    const { here } = await desk.resolve(doorToken(db, url, session, args), session, true)
    return call(name, args, door(here, session))
  }
  return { desk, orchestration, tool, door }
}

/** The host stops and starts again: a new process on the same frame.sqlite, its agent modules not up yet. */
function restart(): void {
  db.close()
  db = open(file)
  project = projectById(db, project.id)!
  up = false
  host = boot()
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'start-in-space-')))
  file = join(folder, 'frame.sqlite')
  db = open(file)
  ensureDoorPlaces(db)
  ensureSettings(db)
  const dir = join(folder, 'thesis')
  mkdirSync(epicsDir(dir), { recursive: true })
  const added = addProject(db, dir, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  /* Root › Auth › Login › Form, and CI beside Auth. */
  for (const [parent, id] of [[[], 'auth'], [[], 'ci'], [['auth'], 'login'], [['auth', 'login'], 'form']] as const) {
    const made = editSpaces(project.path, { create: { parent: [...parent], name: id, id } })
    if (made.outcome !== 'changed') throw new Error(made.why)
  }
  records = new Map()
  up = true
  primary = null
  started = []
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      const url = new URL(request.url)
      started.push({ path: url.pathname, body: (await request.json()) as Record<string, unknown> })
      return Response.json({ outcome: 'started', session: `c-run-${started.length}`, pending: false })
    },
  })
  host = boot()
})

afterEach(() => {
  server.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A Claude conversation the person filed in a space: its module issued it a key and records where it is. */
function filed(n: number, space: string[]): string {
  const tok = token(n)
  expect(issue(db, tok, CLAUDE, project.uid!)).toBe(true)
  records.set(tok, { conversation: `conv-${n}`, epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: 'wide', space })
  return tok
}

const FILED: { name: string; space: string[]; sub: string[] }[] = [
  { name: 'at Root', space: [], sub: ['ci'] },
  { name: 'in a space', space: ['auth'], sub: ['auth', 'login'] },
  { name: 'three deep', space: ['auth', 'login'], sub: ['auth', 'login', 'form'] },
]

describe('a person’s own conversation starts work in its sub-spaces, on a kehikko with several agent modules', () => {
  FILED.forEach((at, n) => {
    test(`${at.name}: it starts, with the conversation’s own agent; and again after a host restart`, async () => {
      const tok = filed(n, at.space)

      const read = await host.tool(tok, 'read_orchestration', {})
      expect(read.failed).toBe(false)
      expect(read.text).toContain('This conversation is the parent of')

      const first = await host.tool(tok, 'start_in_space', { space: at.sub, title: 'Build it', brief: 'Build the sub-space.' })
      expect(first).toMatchObject({ failed: false })
      expect(first.text).toStartWith('Started “Build it”')
      expect(first.text).toContain('with Claude')
      expect(started.map((one) => one.path)).toEqual(['/api/claude/start'])

      /* The host restarts; Claude's module is not up yet, and the conversation calls again at once. */
      restart()
      const again = await host.tool(tok, 'start_in_space', { space: at.sub, title: 'Build more', brief: 'Build more of the sub-space.' })
      expect(again).toMatchObject({ failed: false })
      expect(again.text).toContain('with Claude')
      expect(started.map((one) => one.path)).toEqual(['/api/claude/start', '/api/claude/start'])
      expect((await host.tool(tok, 'read_orchestration', {})).failed).toBe(false)
    })
  })

  test('a primary agent the person chose still wins over the asking conversation’s own', async () => {
    primary = CODEX
    const tok = filed(9, ['auth'])
    const got = await host.tool(tok, 'start_in_space', { space: ['auth', 'login'], title: 'Build it', brief: 'Build the sub-space.' })
    expect(got).toMatchObject({ failed: false })
    expect(got.text).toContain('with Codex')
    expect(started.map((one) => one.path)).toEqual(['/api/codex/start'])
  })
})

describe('what is refused names what the person can do there', () => {
  test('a connection whose place was named, not filed: the key, passed once, gives it back; with no key, /kehikot-here', async () => {
    const tok = filed(20, ['auth'])
    const session = openSession(db, 'Claude Code')
    /* The same conversation, on a connection that named its place itself (set_my_place): no key reached it. */
    const named: Here = { token: null, via: 'session', module: null, conversation: null, project, epic: 'auth', parts: [], key: 'wide', canvas: null, space: ['auth'] } as unknown as Here
    const refused = await call('start_in_space', { space: ['auth', 'login'], title: 'Build it', brief: 'Build.' }, host.door(named, session))
    expect(refused.failed).toBe(true)
    expect(refused.text).toBe(PARENT_SAYS.named('start_in_space'))
    expect(refused.text).toContain(PLACE_TOKEN_ARG)
    expect(refused.text).toContain(HERE_COMMAND)
    expect(started).toEqual([])
    /* The key, passed once, as the words say: it starts, and the session keeps it for the next call. */
    const back = await host.tool(null, 'start_in_space', { space: ['auth', 'login'], title: 'Build it', brief: 'Build.', [PLACE_TOKEN_ARG]: tok }, session)
    expect(back.failed).toBe(false)
    expect((await host.tool(null, 'read_orchestration', {}, session)).failed).toBe(false)
    expect(started.map((one) => one.path)).toEqual(['/api/claude/start'])
  })

  test('a space whose running the person switched off or stopped: said with the header’s control that turns it on', () => {
    expect(PARENT_SAYS.off('Auth')).toContain('“Start sub-spaces” in Auth’s header')
    expect(PARENT_SAYS.stopped('Auth')).toContain('“Start sub-spaces” in Auth’s header')
  })
})
