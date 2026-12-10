import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { PLACE_TOKEN_ARG } from 'kehikot-module-protocol'

import { PARENT_SAYS } from '../server/agents/orchestrator/parentSays.ts'
import { doorToken, ensureDoorPlaces, issue, openSession, PLACE_PARAM, type Recorded } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'

/*
 * #566: a conversation Kehikot placed in a space lost that place when Kehikot restarted. The restarted host asked the
 * conversation's agent module what its record says, the module was not answering yet (it starts with the host), and
 * what the module said before was held only in the old process's memory — so the new connection was settled at Root,
 * by the host itself, and lost its parent tools: a place Kehikot sets by itself gives none. What the module last said
 * is kept with the token in frame.sqlite now, so the restarted host answers as before, at Root and at every depth.
 */

const MODULE = 'stand.agent'
const token = (n: number) => `token-${String(n).padStart(26, '0')}`

let folder: string
let file: string
let db: Database
let project: Project
/** What the stand-in agent module's record says, by token. */
let records: Map<string, Omit<Recorded, 'projectUid'>>
/** Whether the module answers: after a restart it is not up yet. */
let up: boolean
/** The tokens whose conversation the person took off its place: the module answers `closed` (protocol 2.114.0). */
let closed: Set<string>

function boot(): { desk: ReturnType<typeof placeDesk>; orchestration: Orchestration } {
  const desk = placeDesk({
    db,
    hostUrl: () => 'http://127.0.0.1:1/mcp',
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async (module) => (module === MODULE && up ? 'http://127.0.0.1:1' : null),
    fetch: (async (url: string) => {
      const asked = new URL(url).searchParams.get(PLACE_PARAM) ?? ''
      const place = records.get(asked) ?? null
      return new Response(JSON.stringify({ ok: true, place, ...(place === null && closed.has(asked) ? { closed: true } : {}) }), { status: 200 })
    }) as unknown as typeof fetch,
  })
  const starts = new AgentStarts(db)
  const orchestration = new Orchestration({
    store: new ParentStore(db),
    starts,
    calls: { parent: () => null, stopTree: () => {}, unstopTree: () => {} } as never,
    projectById: (id) => projectById(db, id),
    rule: () => 'limits',
    tree: spaceTree,
    entries: () => [],
    nameOf: () => 'Agent',
    changed: () => {},
  })
  return { desk, orchestration }
}

/** The host stops and starts again: a new process on the same frame.sqlite, its modules not up yet. */
function restart(): ReturnType<typeof boot> {
  db.close()
  db = open(file)
  project = projectById(db, project.id)!
  up = false
  return boot()
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'place-restart-')))
  file = join(folder, 'frame.sqlite')
  db = open(file)
  ensureDoorPlaces(db)
  ensureSettings(db)
  const dir = join(folder, 'thesis')
  mkdirSync(epicsDir(dir), { recursive: true })
  const added = addProject(db, dir, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  /* Auth › Login › Form › Field: Root, depth 1 and depth 3 are each a space with sub-spaces, so each has a parent. */
  for (const [parent, id] of [[[], 'auth'], [['auth'], 'login'], [['auth', 'login'], 'form'], [['auth', 'login', 'form'], 'field']] as const) {
    const made = editSpaces(project.path, { create: { parent: [...parent], name: id, id } })
    if (made.outcome !== 'changed') throw new Error(made.why)
  }
  records = new Map()
  closed = new Set()
  up = true
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const PLACES: { name: string; space: string[] }[] = [
  { name: 'Root', space: [] },
  { name: 'depth 1', space: ['auth'] },
  { name: 'depth 3', space: ['auth', 'login', 'form'] },
]

/** The module's record of a conversation placed in a space, as it says it (protocol 2.89.0, Root as `[]`). */
const recordAt = (conversation: string, space: string[]): Omit<Recorded, 'projectUid'> => ({
  conversation,
  epic: space[0] ?? null,
  parts: space.slice(1, 2),
  kehikko: null,
  space,
})

describe('a placed conversation keeps its place and its parent role across a host restart (#566)', () => {
  PLACES.forEach((at, n) => {
    test(`${at.name}: the restarted host answers from the token’s record, not a place it settled by itself`, async () => {
      const tok = token(n)
      const conversation = `conv-${n}`
      expect(issue(db, tok, MODULE, project.uid!)).toBe(true)
      records.set(tok, recordAt(conversation, at.space))

      const before = boot()
      const first = await before.desk.resolve(tok, openSession(db, 'Agent'), true)
      expect(first.here).toMatchObject({ via: 'token', module: MODULE, conversation })
      expect(before.orchestration.who(first.here)).toMatchObject({ role: 'parent', space: at.space })

      /* Restarted: the agent's client opens a new connection at once, before its module is up. */
      const after = restart()
      const again = await after.desk.resolve(tok, openSession(db, 'Agent'), true)
      expect(again.settled).toBeUndefined()
      expect(again.here).toMatchObject({ via: 'token', module: MODULE, conversation })
      expect(after.orchestration.who(again.here)).toMatchObject({ role: 'parent', space: at.space })
    })
  })

  /*
   * #629: after a restart the module was up and answered, but its record of the conversation was not read again yet
   * (its run not adopted), so it said a null place — without `closed`. The host took that as "no record", forgot the
   * place it was told when the conversation was filed, and settled the new connection at Root with no parent role.
   */
  PLACES.forEach((at, n) => {
    test(`${at.name}: a null place without closed, from a module up again after the restart, keeps the place and the parent role (#629)`, async () => {
      const tok = token(20 + n)
      const conversation = `conv-${20 + n}`
      expect(issue(db, tok, MODULE, project.uid!)).toBe(true)
      records.set(tok, recordAt(conversation, at.space))
      expect((await boot().desk.resolve(tok, openSession(db, 'Agent'), true)).here).toMatchObject({ via: 'token', conversation })

      const after = restart()
      up = true
      records.delete(tok)
      const again = await after.desk.resolve(tok, openSession(db, 'Agent'), true)
      expect(again.settled).toBeUndefined()
      expect(again.here).toMatchObject({ via: 'token', module: MODULE, conversation })
      expect(after.orchestration.who(again.here)).toMatchObject({ role: 'parent', space: at.space })
    })
  })

  test('a module that says the conversation is closed is believed, after a restart too', async () => {
    const tok = token(9)
    expect(issue(db, tok, MODULE, project.uid!)).toBe(true)
    records.set(tok, recordAt('conv-9', ['auth']))
    expect((await boot().desk.resolve(tok, null)).here).toMatchObject({ via: 'token' })
    records.delete(tok)
    closed.add(tok)
    expect((await boot().desk.resolve(tok, null)).here).toBeNull()
    expect((await restart().desk.resolve(tok, null)).here).toBeNull()
  })

  test('a module that moved the conversation is believed: the new place, not the one said before', async () => {
    const tok = token(11)
    expect(issue(db, tok, MODULE, project.uid!)).toBe(true)
    records.set(tok, recordAt('conv-11', ['auth']))
    await boot().desk.resolve(tok, null)
    records.set(tok, recordAt('conv-11', ['auth', 'login', 'form']))
    const after = restart()
    up = true
    expect((await after.desk.resolve(tok, null)).here).toMatchObject({ via: 'token', space: ['auth', 'login', 'form'] })
  })

  test('a token issued again for another project forgets what was said of it', async () => {
    const tok = token(10)
    expect(issue(db, tok, MODULE, project.uid!)).toBe(true)
    records.set(tok, recordAt('conv-10', ['auth']))
    await boot().desk.resolve(tok, null)
    mkdirSync(epicsDir(join(folder, 'other')), { recursive: true })
    const made = addProject(db, join(folder, 'other'), 'other')
    if (!made.ok) throw new Error(made.why)
    expect(issue(db, tok, MODULE, made.project.uid!)).toBe(true)
    up = false
    expect((await boot().desk.resolve(tok, null)).here).toBeNull()
  })
})

/*
 * #629, the third fault: the agent named a place with set_my_place (no parent role), then the person typed their
 * agent module's command to place the conversation, which gave it a key. The parent tools still refused, and said
 * nothing of the key. The key, passed once, makes the module's record win on that connection from then on — and the
 * refusal says so.
 */
describe('the person’s placing wins over a place the connection named itself (#629)', () => {
  PLACES.forEach((at, n) => {
    test(`${at.name}: set_my_place gives no parent role; the key from the person’s placing, passed once, gives it back for good`, async () => {
      const { desk, orchestration } = boot()
      const session = openSession(db, 'Agent')
      const named = desk.places.bind(session, project, { epic: at.space[0] ?? null, parts: at.space.slice(1, 2), kehikko: null, ...(at.space.length > 2 ? { space: at.space } : {}) })
      expect(named).toMatchObject({ via: 'session', named: true })
      expect(orchestration.who(named)).toEqual({ role: 'none' })
      expect(PARENT_SAYS.named('read_orchestration')).toContain(`${PLACE_TOKEN_ARG} set to that key`)

      /* The person's command: the module files the conversation and issues its key to the host. */
      const tok = token(30 + n)
      records.set(tok, recordAt(`conv-${30 + n}`, at.space))
      expect(issue(db, tok, MODULE, project.uid!)).toBe(true)

      const keyed = doorToken(db, null, session, { [PLACE_TOKEN_ARG]: tok })
      expect(keyed).toBe(tok)
      const now = await desk.resolve(keyed, session, true)
      expect(now.here).toMatchObject({ via: 'token', module: MODULE })
      expect(orchestration.who(now.here)).toMatchObject({ role: 'parent', space: at.space })

      /* The next call on the same connection carries no key: it is bound. */
      const later = doorToken(db, null, session, {})
      expect(later).toBe(tok)
      expect(orchestration.who((await desk.resolve(later, session, true)).here)).toMatchObject({ role: 'parent', space: at.space })
    })
  })
})
