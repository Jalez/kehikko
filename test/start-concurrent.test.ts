import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, LIMITS, type AgentTasks } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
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
 * Jalez/kehikko#721. Root started three runs with start_in_space a few seconds apart; all three said "Started … with
 * Claude", and only the first ran. An agent module checks with the host that it minted a start's pass before it reads
 * the start (`vouchHost`, up to `LIMITS.SERVER_ASK_MS`), and the host gave up on its answer sooner
 * (`SERVICE_CALL_PROVIDER_MS`): the starts whose check took longer were cut off, never read, and left `unknown`.
 *
 * Here three starts are fired at once at an agent module that answers as every agent module does (accepted, then
 * `tasks.report`), the second and third only after a check that takes longer than the protocol's three seconds. Each
 * is received, none is left unknown, and each act says "Started" only once the module said so — or why it did not.
 */

const CLAUDE = 'stand.claude'
const TASKS: AgentTasks = { name: 'Claude', program: 'Claude Code', start: '/api/claude/start', view: '/app?session={session}' }
const TOKEN = `token-${'7'.padStart(26, '0')}`
/** How long the module's check of the second and third start takes: past the protocol's time, within the module's. */
const SLOW_CHECK_MS = LIMITS.SERVICE_CALL_PROVIDER_MS + 500

let folder: string
let db: Database
let project: Project
let server: ReturnType<typeof Bun.serve>
let received: { title: string; handle: string }[]

function boot() {
  const origin = () => `http://127.0.0.1:${server.port}`
  const record: Omit<Recorded, 'projectUid'> = { conversation: 'conv-root', epic: null, parts: [], kehikko: 'wide', space: [] }
  const desk = placeDesk({
    db,
    hostUrl: () => 'http://127.0.0.1:1/mcp',
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async (module) => (module === CLAUDE ? origin() : null),
    fetch: (async (url: string) => {
      const place = new URL(url).searchParams.get(PLACE_PARAM) === TOKEN ? record : null
      return new Response(JSON.stringify({ ok: true, place }), { status: 200 })
    }) as unknown as typeof fetch,
  })
  const starts = new AgentStarts(db)
  const providers = (service: string) => (service === AGENT_TASKS ? [{ module: CLAUDE, name: 'Claude', placed: null, descriptor: TASKS }] : [])
  let orchestration: Orchestration | null = null
  const calls = new ServiceCalls({
    tree: spaceTree,
    starts,
    known: (module) => module === CLAUDE,
    may: () => true,
    nameOf: () => 'Claude',
    pathOf: (id) => (id === project.id ? project.path : null),
    kehikkoAt: (id) => (id === project.id ? { id: 7, key: 'wide', name: 'Wide' } : null),
    taskAgent: (id, root, kehikko, asker) => taskAgentOn({ providers, agentsOn: () => ({ agents: [CLAUDE], primary: null }) }, id, root, kehikko, asker),
    providers,
    originOf: async (module) => (module === CLAUDE ? origin() : null),
    wake: async () => ({ ok: true }),
    resolve: (one) => resolveHere(db, one, null, async (_module, asked) => (asked === TOKEN ? record : null)),
    uidOf: () => project.uid!,
    rule: () => 'limits',
    atWork: async () => 'unknown',
    list: () => {},
    failed: () => {},
    news: () => {},
    makingAnswerMs: 1000,
    parentOf: (id) => orchestration!.of(id),
  })
  orchestration = new Orchestration({ store: new ParentStore(db), starts, calls, projectById: (id) => projectById(db, id), rule: () => 'limits', tree: spaceTree, entries: () => [], nameOf: () => 'Claude', changed: () => {} })
  const session = openSession(db, 'Claude Code')
  const tool = async (name: ToolName, args: Record<string, unknown>) => {
    const { here } = await desk.resolve(doorToken(db, TOKEN, session, args), session, true)
    const door = { db, here: here as Here | null, session, orchestration, which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] } as unknown as Door
    return call(name, args, door)
  }
  return { starts, calls, tool }
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'start-concurrent-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const dir = join(folder, 'app')
  mkdirSync(epicsDir(dir), { recursive: true })
  const added = addProject(db, dir, 'app')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  for (const id of ['cards', 'approvals', 'state']) {
    const made = editSpaces(project.path, { create: { parent: [], name: id, id } })
    if (made.outcome !== 'changed') throw new Error(made.why)
  }
  expect(issue(db, TOKEN, CLAUDE, project.uid!)).toBe(true)
  received = []
  let arrived = 0
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 30,
    async fetch(request) {
      /* The module's check of the pass: the first at once, the others only after the host is free to answer it. */
      const nth = arrived++
      if (nth > 0) await Bun.sleep(SLOW_CHECK_MS)
      if (!spendServerPass(request.headers.get('x-kehikot-pass'))) return Response.json({ ok: false }, { status: 403 })
      const body = (await request.json()) as { title: string }
      const handle = `00000000-0000-4000-8000-00000000000${nth + 1}`
      received.push({ title: body.title, handle })
      /* Accepted at once, as `acceptTask` answers; what came of it is reported after. */
      return Response.json({ outcome: 'started', session: handle, why: '', pending: true })
    },
  })
})

afterEach(() => {
  server.stop(true)
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const actsOf = async (tool: ReturnType<typeof boot>['tool']): Promise<string[]> => {
  const read = await tool('read_orchestration', {})
  expect(read.failed).toBe(false)
  return read.text.split('\n').filter((line) => /^- \S+\/\S+: /.test(line))
}

test('three starts fired at once each reach the agent module, and each act says Started only once the module confirmed it', async () => {
  const host = boot()
  expect((await host.tool('read_orchestration', {})).failed).toBe(false)

  const asks = [
    { space: ['cards'], title: 'Announcement cards', brief: 'Build the cards.' },
    { space: ['approvals'], title: 'Approvals do what the user chose', brief: 'Fix approvals.' },
    { space: ['state'], title: 'The app shows current state', brief: 'Show the state.' },
  ]
  const answers = await Promise.all(asks.map((ask) => host.tool('start_in_space', ask)))
  for (const answer of answers) {
    expect(answer.failed).toBe(false)
    /* Sent, not confirmed: never "Started" yet. */
    expect(answer.text).toStartWith('Starting “')
  }

  /* Every start is answered, the slow ones too: none is cut off and left unknown. */
  for (let waited = 0; received.length < 3 && waited < 3 * SLOW_CHECK_MS; waited += 100) await Bun.sleep(100)
  await Bun.sleep(200)
  expect(received.map((one) => one.title).sort()).toEqual(asks.map((one) => one.title).sort())
  const rows = host.starts.since(project.id, 0)
  expect(rows).toHaveLength(3)
  expect(rows.map((row) => row.outcome)).toEqual(['accepted', 'accepted', 'accepted'])
  expect((await actsOf(host.tool)).every((line) => line.includes('Starting “'))).toBe(true)

  /* The module says what came of each: two ran, one could not. */
  const handleOf = (title: string) => received.find((one) => one.title === title)!.handle
  expect(host.calls.reported(CLAUDE, { session: handleOf(asks[0]!.title), conversation: 'c-cards', outcome: 'started', why: '' })).toBe(true)
  expect(host.calls.reported(CLAUDE, { session: handleOf(asks[1]!.title), conversation: 'c-approvals', outcome: 'started', why: '' })).toBe(true)
  expect(host.calls.reported(CLAUDE, { session: handleOf(asks[2]!.title), conversation: null, outcome: 'failed', why: 'Claude Code is not installed on this computer.' })).toBe(true)

  const acts = await actsOf(host.tool)
  expect(acts.filter((line) => line.includes('Started “'))).toHaveLength(2)
  expect(acts.some((line) => line.includes('Started “Announcement cards”'))).toBe(true)
  expect(acts.some((line) => line.includes('Started “Approvals do what the user chose”'))).toBe(true)
  expect(acts.some((line) => line.includes('Could not start “The app shows current state”') && line.includes('not installed'))).toBe(true)
  expect(acts.some((line) => line.includes('Starting “'))).toBe(false)
  expect(host.starts.since(project.id, 0).map((row) => row.outcome).sort()).toEqual(['failed', 'started', 'started'])
}, 30_000)
