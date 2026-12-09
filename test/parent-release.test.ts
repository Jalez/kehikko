import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { Orchestration } from '../server/agents/orchestrator/orchestration.ts'
import { ParentStore } from '../server/agents/orchestrator/store.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { ensureDoorPlaces, hereOf as hereOfRecord, openSession, record, type Here } from '../server/messages/doorPlaces.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'
import { ensureSettings } from '../server/settings/agentSettings.ts'

/*
 * #566's follow-up: a conversation Kehikot placed at Root and then moved (by a restart, or by naming a place itself
 * with set_my_place) was still woken as Root's parent — the parent record kept naming it — while the door refused it
 * the parent tools. One rule now: a conversation is the parent of its ONE space, and a place it names makes it no
 * space's parent. Root, depth 1 and depth 3 alike.
 */

const MODULE = 'stand.agent'
const token = (n: number) => `token-${String(n).padStart(26, '0')}`

let folder: string
let db: Database
let project: Project
let store: ParentStore
let orchestration: Orchestration
let changed: number[]

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'parent-release-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  ensureSettings(db)
  const dir = join(folder, 'thesis')
  mkdirSync(epicsDir(dir), { recursive: true })
  const added = addProject(db, dir, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  createCanvas(db, 'Main', project.id)
  for (const [parent, id] of [[[], 'auth'], [['auth'], 'login'], [['auth', 'login'], 'form'], [['auth', 'login', 'form'], 'field'], [[], 'ci']] as const) {
    const made = editSpaces(project.path, { create: { parent: [...parent], name: id, id } })
    if (made.outcome !== 'changed') throw new Error(made.why)
  }
  store = new ParentStore(db)
  changed = []
  orchestration = new Orchestration({
    store,
    starts: new AgentStarts(db),
    calls: { parent: () => null, stopTree: () => {}, unstopTree: () => {} } as never,
    projectById: (id) => projectById(db, id),
    rule: () => 'limits',
    tree: spaceTree,
    entries: () => [],
    nameOf: () => 'Agent',
    changed: (id) => void changed.push(id),
  })
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const placedAt = (tok: string, conversation: string, space: string[]): Here => ({
  token: tok,
  via: 'token',
  module: MODULE,
  conversation,
  project,
  epic: space[0] ?? null,
  parts: space.slice(1, 2),
  key: null,
  canvas: null,
  space,
})

const named = (row: ReturnType<ParentStore['find']>) => (row ? { module: row.module, session: row.session, token: row.token } : null)
const NOBODY = { module: null, session: null, token: null }

const PLACES: { name: string; space: string[] }[] = [
  { name: 'Root', space: [] },
  { name: 'depth 1', space: ['auth'] },
  { name: 'depth 3', space: ['auth', 'login', 'form'] },
]
/** Another parent space for each: where the conversation goes next. */
const ELSEWHERE: Record<string, string[]> = { Root: ['ci'], 'depth 1': [], 'depth 3': ['auth', 'login'] }

describe('a conversation is the parent of its one space (#566)', () => {
  for (const at of PLACES) {
    test(`${at.name}: claiming another space lets the one it left go`, () => {
      const tok = token(1)
      expect(orchestration.who(placedAt(tok, 'conv-1', at.space))).toMatchObject({ role: 'parent', space: at.space })
      expect(named(store.find(project.id, at.space))).toEqual({ module: MODULE, session: 'conv-1', token: tok })
      const next = ELSEWHERE[at.name]!
      expect(orchestration.who(placedAt(tok, 'conv-1', next))).toMatchObject({ role: 'parent', space: next })
      expect(named(store.find(project.id, at.space))).toEqual(NOBODY)
      expect(named(store.find(project.id, next))).toEqual({ module: MODULE, session: 'conv-1', token: tok })
    })

    test(`${at.name}: set_my_place lets every parent record that names its token go`, async () => {
      const tok = token(2)
      orchestration.who(placedAt(tok, 'conv-2', at.space))
      /* Another conversation's record is left as it is. */
      orchestration.who(placedAt(token(3), 'conv-3', ELSEWHERE[at.name]!))
      const session = openSession(db, 'Agent')
      const door = {
        db,
        which: () => ({ ok: false, why: 'none' }),
        wake: () => {},
        epicsChanged: () => {},
        dispositionsChanged: () => {},
        seen: async () => [],
        here: null,
        unrecorded: { token: tok, module: MODULE, why: `${MODULE} has no record for it, or did not answer` },
        session,
        orchestration,
        places: {
          open: (client: string) => openSession(db, client),
          bind: (id: string, where: Project, place: { epic: string | null; parts: string[]; kehikko: string | null; space?: string[] | null }) => {
            const stored = { projectUid: where.uid!, ...place, named: true }
            return record(db, id, stored) ? hereOfRecord(db, stored, 'session') : null
          },
        },
      } as unknown as Door
      const done = await call('set_my_place', { project: project.path, space: at.space.length ? at.space : ['auth'] }, door)
      expect(done.failed).toBe(false)
      expect(named(store.find(project.id, at.space))).toEqual(NOBODY)
      expect(named(store.find(project.id, ELSEWHERE[at.name]!))).toEqual({ module: MODULE, session: 'conv-3', token: token(3) })
      expect(orchestration.parentConversation(project.id, at.space)).toBeNull()
      expect(changed).toContain(project.id)
    })
  }

  test('a set_my_place whose call carried no token names nobody, and lets nothing go', () => {
    orchestration.who(placedAt(token(4), 'conv-4', []))
    orchestration.released('')
    expect(named(store.find(project.id, []))).toEqual({ module: MODULE, session: 'conv-4', token: token(4) })
  })
})
