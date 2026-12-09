import type { Database } from 'bun:sqlite'

import { LIMITS } from 'kehikot-module-protocol'

import { instanceView, type InstanceView, type InstancesOf } from '../../src/shared/instances.ts'
import type { SpaceChange } from './spaceChanges.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import { changedOnly } from '../base/quietWrites.ts'

/**
 * Module instances belong to the SPACE, not the kehikko (protocol 2.133.0).
 *
 * A kehikko is an arrangement — which modules, where, how large, folded. Everything else a container had
 * is the instance's, and an instance is (project, space, module): what the module kept (`state.set`) and
 * how the person set its container up (filters, scope, version, refresh). So a space that swaps its
 * kehikko shows every module as it was, a module only on the new kehikko starts afresh, and one the swap
 * dropped finds its instance when it comes back.
 *
 * ## Where it lives
 *
 * `frame.sqlite`, `instance_state`, beside `container_state` and as local as it: never written into the
 * project. One row per project, space (`keyOf`, `''` for the root) and module, so a row moves with its space
 * by one update — which is also what moving it into the project's own folder for the space later is.
 *
 * ## Nothing deleted, seeded lazily
 *
 * `container_state` and the placements' fields stay where they are and are still read: a space with no row
 * for a module is shown what the kehikko it shows kept, as before. A row is written the first time the
 * module keeps something for the instance or the person sets its container up, and — so a swap loses
 * nothing — when the space's kehikko is swapped: then every module on the kehikko it had gets a row seeded
 * from that kehikko's container, and every module only on the new one a fresh row (`settleSwap`).
 */

export function ensureInstanceState(db: Database): void {
  db.exec(`
    -- What a module holds in a space, whatever kehikko shows it (instanceState.ts).
    create table if not exists instance_state (
      project integer not null references projects(id) on delete cascade,
      space   text    not null,
      module  text    not null,
      state   text,
      view    text,
      at      integer not null,
      primary key (project, space, module)
    );
  `)
}

const ensured = new WeakSet<Database>()
const ready = (db: Database): Database => {
  if (!ensured.has(db)) {
    ensureInstanceState(db)
    ensured.add(db)
  }
  return db
}

/** One module's instances, by `project|space`, as the page carries them with its presence. */
export function readInstances(db: Database, module: string): InstancesOf {
  const out: Record<string, { state: string | null; view: InstanceView | null }> = {}
  for (const row of ready(db)
    .query<{ project: number; space: string; state: string | null; view: string | null }, [string]>('select project, space, state, view from instance_state where module = ?')
    .all(module)) {
    out[`${row.project}|${row.space}`] = { state: row.state, view: parsedView(row.view) }
  }
  return out
}

function parsedView(text: string | null): InstanceView | null {
  if (text === null) return null
  try {
    return instanceView(JSON.parse(text))
  } catch {
    return null
  }
}

const known = (db: Database, project: number): boolean => db.query<{ id: number }, [number]>('select id from projects where id = ?').get(project) !== null

/** Keep a module's string for its instance in a space. False for a project this host does not know. */
export function keepInstance(db: Database, project: number, space: string, module: string, state: string, clock: () => number = Date.now): boolean {
  if (!known(ready(db), project)) return false
  db.query(
    `insert into instance_state (project, space, module, state, at) values (?, ?, ?, ?, ?)
     on conflict (project, space, module) do update set state = excluded.state, at = excluded.at ${changedOnly('instance_state', ['state'])}`,
  ).run(project, space, module, state.slice(0, LIMITS.MODULE_STATE), clock())
  return true
}

/** Keep how the person set up a module's container in a space. False for a project this host does not know. */
export function keepInstanceView(db: Database, project: number, space: string, module: string, view: InstanceView, clock: () => number = Date.now): boolean {
  if (!known(ready(db), project)) return false
  db.query(
    `insert into instance_state (project, space, module, view, at) values (?, ?, ?, ?, ?)
     on conflict (project, space, module) do update set view = excluded.view, at = excluded.at ${changedOnly('instance_state', ['view'])}`,
  ).run(project, space, module, JSON.stringify(instanceView(view)), clock())
  return true
}

interface PlacedRow {
  module: string
  filters: string
  refresh_every: number | null
  version: string | null
  scope: string | null
}

/**
 * A space's kehikko swapped from `from` to `to` (canvas ids; `from` null when it had none): every module
 * on either without a row gets one — seeded from `from`'s container (what it kept, how it was set up) when
 * it was there, fresh otherwise. A row already there is the instance's and is never overwritten.
 */
export function settleSwap(db: Database, project: number, space: string, from: number | null, to: number, clock: () => number = Date.now): void {
  if (from === to || !known(ready(db), project)) return
  const placed = (canvas: number) =>
    db.query<PlacedRow, [number]>('select module, filters, refresh_every, version, scope from placements where canvas = ?').all(canvas)
  const old = from === null ? [] : placed(from)
  const kept = new Map<string, string>()
  if (from !== null) {
    for (const row of db.query<{ module: string; state: string }, [number]>('select module, state from container_state where canvas = ?').all(from)) kept.set(row.module, row.state)
  }
  const insert = db.query('insert or ignore into instance_state (project, space, module, state, view, at) values (?, ?, ?, ?, ?, ?)')
  const at = clock()
  db.transaction(() => {
    for (const row of old) insert.run(project, space, row.module, kept.get(row.module) ?? null, JSON.stringify(viewOfPlacement(row)), at)
    const there = new Set(old.map((row) => row.module))
    for (const row of placed(to)) if (!there.has(row.module)) insert.run(project, space, row.module, null, JSON.stringify(instanceView({})), at)
  })()
}

function viewOfPlacement(row: PlacedRow): InstanceView {
  let filters: unknown = {}
  try {
    filters = JSON.parse(row.filters)
  } catch {
    filters = {}
  }
  return instanceView({ filters, refreshEvery: row.refresh_every, version: row.version, scope: row.scope })
}

/** A space's edit, followed: its rows and those of the spaces under it go to the new path. A removed space's stay. */
export function followInstances(db: Database, root: string, change: SpaceChange): void {
  if ('removed' in change) return
  const project = ready(db).query<{ id: number }, [string]>('select id from projects where path = ?').get(root)?.id
  if (project === undefined) return
  const from = keyOf(change.moved.from)
  const to = keyOf(change.moved.to)
  if (from === to || from === '') return
  const within = (space: string, above: string): boolean => space === above || space.startsWith(`${above}/`)
  const rows = db.query<{ space: string }, [number]>('select distinct space from instance_state where project = ?').all(project)
  db.transaction(() => {
    /* Rows under the path it goes to are of a space that went without a word (a file edited by hand): the moving space's win. */
    const move = db.query('update or replace instance_state set space = ? where project = ? and space = ?')
    for (const row of rows) if (within(row.space, from)) move.run(to + row.space.slice(from.length), project, row.space)
  })()
}
