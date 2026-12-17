import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ensureAgentStarts } from '../server/agents/agentStarts.ts'
import { ensureParents } from '../server/agents/orchestrator/store.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { open } from '../server/projects/canvases.ts'
import { ensureCheckoutCare, FinishedSpaces } from '../server/projects/checkoutCare.ts'
import { spaceFollowers } from '../server/projects/followSpaces.ts'
import { ensureInstanceState } from '../server/projects/instanceState.ts'
import { LinkMarks } from '../server/projects/linkMarks.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { setSpaceChanges } from '../server/projects/spaceChanges.ts'
import { SpaceCheckoutRows } from '../server/projects/spaceCheckoutRows.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { SpacePlanKeys } from '../server/projects/spacePlanKeys.ts'
import { editSpaces } from '../server/projects/spaces.ts'

/*
 * Nothing is left at a path a space no longer has: the class of "stale after a move or rename". What this host keeps
 * of a space BY ITS PATH — its kehikko, its worktree, its plan key, its finished mark, a parent's row, a start, a
 * parent's watch and queued start — is told of each move (`spaceFollowers`). A store that is not, keeps the old path:
 * a watch that never fires, a worktree nobody's, a kehikko the space no longer opens on.
 *
 * So one row of EVERY table that keeps a space's path is put at a space and one under it, the space is moved through
 * the one writer with the server's real followers wired, and then every text cell of every table is searched for the
 * old path, as `a/b` and as `["a","b"]`. A new table that keeps a path is found by the scan of the sources below and
 * fails until it is seeded here (and so followed) or listed in `RESOLVED_WHEN_READ` with its reason.
 */

/** Tables that keep a space's path and follow it here; each is seeded below. */
const SEEDED = ['space_kehikot', 'space_finished', 'checkout_quiet', 'instance_state', 'space_checkouts', 'space_plan_keys', 'space_parents', 'agent_starts', 'parent_watches', 'parent_events']

/** Tables that keep a place or a path and do not follow a move, because they resolve it by id each time they are read, or are history. */
const RESOLVED_WHEN_READ: Record<string, string> = {
  pinned_places: 'a pin follows its space by id when read, and writes back where it found it (`followPin`)',
  inbox_items: "an item's place is relocated by id when read (`spaceOfPlace`, `placeGone`; `space-resolution.test.ts`)",
  door_sessions: "a conversation's place is relocated by id when read (`spaceOfRecord`; `space-resolution.test.ts`)",
  door_tokens: "a token's last said place, relocated by id when read (`spaceOfRecord`)",
  notices: 'a notice is said to the place it was posted at, relocated when read',
  agent_messages: 'a message is history: where it was sent from, then',
  parent_log: "the parent's log is history: what was done, where it was then",
  canvases: "a kehikko's subject follows by `followSubjects` (`canvases.ts`), tested in `canvas-subject` tests",
  link_marks: "a link's mark follows by `followSpaceLinks` with the links file (`spaceLinks.ts`)",
  connect_items: "a connected app's item finds its space by id each time its list is said (`spaceNow` in `connect/deliver.ts`)",
  connect_routes: "a connected app's route finds its spaces by id each time it is read (`placing` in `connect/deliver.ts`, `shown` in `connect/routing.ts`)",
}

const OLD = ['billing', 'invoices']
const UNDER = [...OLD, 'pdf']
const NEW = ['draft', 'invoices']

let db: Database
let outer: string
let root: string
let project: Project

beforeEach(() => {
  outer = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-followers-')))
  root = join(outer, 'Followed')
  mkdirSync(epicsDir(root), { recursive: true })
  writeFileSync(join(epicsDir(root), 'billing.json'), JSON.stringify({ slug: 'billing', title: 'Billing', steps: [] }))
  writeFileSync(join(epicsDir(root), 'draft.json'), JSON.stringify({ slug: 'draft', title: 'Draft', steps: [] }))
  db = open(':memory:')
  const added = addProject(db, root, 'Followed')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  editSpaces(root, { create: { parent: ['billing'], name: 'Invoices', id: 'invoices' } })
  editSpaces(root, { create: { parent: OLD, name: 'PDF', id: 'pdf' } })
  ensureInstanceState(db)
  ensureCheckoutCare(db)
  ensureAgentStarts(db)
  ensureParents(db)
  setSpaceChanges(
    spaceFollowers(db, {
      checkouts: new SpaceCheckoutRows(db),
      kehikot: new SpaceKehikot(db),
      planKeys: new SpacePlanKeys(db),
      linkMarks: new LinkMarks(db),
      finished: new FinishedSpaces(db),
    }),
  )
})
afterEach(() => {
  setSpaceChanges(null)
  db.close()
  rmSync(outer, { recursive: true, force: true })
})

/** One row in a table: the values given, and anything else it needs filled in plainly. */
function seed(table: string, values: Record<string, unknown>): number {
  const columns = db.query<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }, []>(`pragma table_info(${table})`).all()
  const row: Record<string, unknown> = {}
  for (const column of columns) {
    if (column.name in values) row[column.name] = values[column.name]
    else if ((column.notnull || column.pk) && column.dflt_value === null && !(column.pk && /int/i.test(column.type))) row[column.name] = /int/i.test(column.type) ? 1 : `x-${table}-${column.name}-${Math.random().toString(36).slice(2, 8)}`
  }
  const names = Object.keys(row)
  const done = db.query(`insert into ${table} (${names.join(', ')}) values (${names.map(() => '?').join(', ')})`).run(...(names.map((name) => row[name]) as never[]))
  return Number(done.lastInsertRowid)
}

/** A row of every seeded table, at `path`. */
function seedAt(path: string[]): void {
  const key = path.join('/')
  const uid = project.uid!
  seed('space_kehikot', { project: project.id, space: key })
  seed('space_finished', { project: uid, space: key })
  seed('checkout_quiet', { project: uid, space: key })
  seed('instance_state', { project: project.id, space: key })
  seed('space_checkouts', { project: uid, space: key })
  seed('space_plan_keys', { project: uid, space: key })
  const parent = seed('space_parents', { project: project.id, space: key })
  seed('agent_starts', { project: project.id, space: key, place: JSON.stringify({ epic: path[0], parts: [path[1]], space: path }) })
  seed('parent_watches', { parent, about: JSON.stringify({ space: path }), condition: 'done' })
  seed('parent_events', { parent, kind: 'queued', body: JSON.stringify({ space: path, title: 't', brief: 'b' }) })
}

/** Every text cell, in every table, that still names `path`. */
function stillAt(path: string[]): string[] {
  const slash = path.join('/')
  const json = JSON.stringify(path).slice(0, -1)
  const found: string[] = []
  for (const { name } of db.query<{ name: string }, []>("select name from sqlite_master where type = 'table'").all()) {
    if (name in RESOLVED_WHEN_READ) continue
    for (const row of db.query<Record<string, unknown>, []>(`select * from ${name}`).all()) {
      for (const [column, value] of Object.entries(row)) {
        if (typeof value !== 'string') continue
        const hit = value === slash || value.startsWith(`${slash}/`) || value.includes(json + ']') || value.includes(json + ',')
        if (hit) found.push(`${name}.${column} = ${value.slice(0, 120)}`)
      }
    }
  }
  return found
}

test('a moved space leaves nothing at its old path, nor at the old path of a space under it', () => {
  seedAt(OLD)
  seedAt(UNDER)
  expect(stillAt(OLD).length).toBeGreaterThan(SEEDED.length)
  expect(editSpaces(root, { move: { path: OLD, parent: ['draft'] } }).path).toEqual(NEW)
  expect(stillAt(OLD)).toEqual([])
  /* And it is all where the space is now. */
  expect(stillAt(NEW).length).toBeGreaterThan(SEEDED.length)
})

test('every table the sources make with a space or place column is seeded here or said to resolve when read', () => {
  const tables = new Set<string>()
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name.endsWith('.ts')) {
        const text = readFileSync(path, 'utf8')
        for (const made of text.matchAll(/create table if not exists (\w+)\s*\(([^;]*?)\)\s*;/g)) {
          if (/^\s*(space|place|from_place|about|space_path)\s+text/m.test(made[2]!)) tables.add(made[1]!)
        }
        for (const added of text.matchAll(/alter table (\w+) add column (space|place)\b/g)) tables.add(added[1]!)
      }
    }
  }
  walk(join(import.meta.dir, '..', 'server'))
  const unknown = [...tables].filter((one) => !SEEDED.includes(one) && !(one in RESOLVED_WHEN_READ)).sort()
  expect(unknown).toEqual([])
})
