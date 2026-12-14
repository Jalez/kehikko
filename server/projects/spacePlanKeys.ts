import type { Database } from 'bun:sqlite'
import type { TaskStep } from 'kehikot-module-protocol'

import { keyOf } from '../../src/shared/spaces.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * Each space's PLAN KEY (`space_plan_keys` in `frame.sqlite`): a step is a child space, and the space a start on a
 * step made says which step of whose plan it is — the module whose plan it is, the plan's epic, the step's id. Keyed
 * by the space, one key per space, at any depth: what a later start on the same step works in, what a step's record
 * is filed under, and where the Map puts a step. Machine-level beside `space_checkouts`, whose rows it leads to by
 * the space's path.
 *
 * Whether the space is there is read from the project's tree each time: a space the person removed is not used
 * again, and the next start makes another. It follows a space's move and removal (`follow`), as `space_checkouts`
 * does.
 *
 * The older `step_spaces` table (a row per step naming its space) is retired: each of its rows is this space's plan
 * key, copied here lazily, once per project per run, the first time a project is asked about. Nothing is deleted
 * from it, and nothing writes it any more; a host from before reads it as it was.
 */

/* The databases the table was made in by this process: every `SpacePlanKeys` made per read asked again (#611). */
const ensured = new WeakSet<Database>()

export function ensureSpacePlanKeys(db: Database): void {
  if (ensured.has(db)) return
  db.exec(`
    -- A space's plan key: which step of whose plan it is (spacePlanKeys.ts).
    create table if not exists space_plan_keys (
      project text    not null,
      space   text    not null,
      module  text    not null,
      epic    text    not null,
      step    text    not null,
      at      integer not null,
      primary key (project, space)
    );
    create unique index if not exists space_plan_keys_step on space_plan_keys (project, module, epic, step);
  `)
  ensured.add(db)
}

/*
 * Each project's plan keys, by step, read in one query and kept until this module writes them (`set`, `follow`, a copy
 * of the retired rows): every write to the table is here. The spaces' states and links ask one key per step of every
 * plan on every read — some 1600 queries a read on a project of 200 epics (big-projects).
 */
const KEYS = new WeakMap<Database, Map<string, Map<string, string>>>()
const stepKey = (step: TaskStep): string => `${step.module}\n${step.epic}\n${step.id}`

function keysOf(db: Database, project: string): Map<string, string> {
  let byProject = KEYS.get(db)
  if (!byProject) KEYS.set(db, (byProject = new Map()))
  let keys = byProject.get(project)
  if (!keys) {
    keys = new Map()
    for (const row of db.query<{ space: string; module: string; epic: string; step: string }, [string]>('select space, module, epic, step from space_plan_keys where project = ?').all(project))
      keys.set(stepKey({ module: row.module, epic: row.epic, id: row.step }), row.space)
    byProject.set(project, keys)
  }
  return keys
}

/** What is kept of a project's keys is read again at the next ask. */
const forgetKeys = (db: Database, project: string): void => void KEYS.get(db)?.delete(project)

/* The projects whose `step_spaces` rows were copied in this run, per database: not per `SpacePlanKeys`, which a read
   makes one of per epic (big-projects). */
const MIGRATED = new WeakMap<Database, Set<string>>()

export class SpacePlanKeys {
  /** The projects whose `step_spaces` rows were copied in this run. */
  readonly #migrated: Set<string>

  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureSpacePlanKeys(db)
    let migrated = MIGRATED.get(db)
    if (!migrated) MIGRATED.set(db, (migrated = new Set()))
    this.#migrated = migrated
  }

  /** The retired `step_spaces` rows of a project, copied once as plan keys; a key already there wins. Never deletes. */
  #migrate(project: string): void {
    if (this.#migrated.has(project)) return
    this.#migrated.add(project)
    const had = this.db.query<{ n: number }, []>("select count(*) as n from sqlite_master where type = 'table' and name = 'step_spaces'").get()
    if (!had?.n) return
    this.db
      .query(
        `insert or ignore into space_plan_keys (project, space, module, epic, step, at)
         select project, space, module, epic, step, at from step_spaces where project = ?`,
      )
      .run(project)
    forgetKeys(this.db, project)
  }

  /** The path of the space whose plan key is this step, in a project (`projects.uid`), or null. */
  get(project: string, step: TaskStep): string[] | null {
    this.#migrate(project)
    const space = keysOf(this.db, project).get(stepKey(step))
    return space === undefined ? null : spaceOf(space)
  }

  /** The step a space is, by its plan key, or null for a space no start on a step made. */
  stepOf(project: string, space: readonly string[]): TaskStep | null {
    this.#migrate(project)
    const row = this.db
      .query<{ module: string; epic: string; step: string }, [string, string]>('select module, epic, step from space_plan_keys where project = ? and space = ?')
      .get(project, keyOf(space))
    return row ? { module: row.module, epic: row.epic, id: row.step } : null
  }

  /** The space made for a step now is that step's: a key the space had, or the step had elsewhere, is replaced. */
  set(project: string, step: TaskStep, space: readonly string[]): void {
    this.#migrate(project)
    this.db.transaction(() => {
      this.db.query('delete from space_plan_keys where project = ? and module = ? and epic = ? and step = ?').run(project, step.module, step.epic, step.id)
      this.db
        .query('insert into space_plan_keys (project, space, module, epic, step, at) values (?, ?, ?, ?, ?, ?) on conflict (project, space) do update set module = excluded.module, epic = excluded.epic, step = excluded.step, at = excluded.at')
        .run(project, keyOf(space), step.module, step.epic, step.id, this.clock())
    })()
    forgetKeys(this.db, project)
  }

  /** A space's edit, followed: a move rewrites the path of it and of the spaces under it, a removal forgets their keys. */
  follow(root: string, change: SpaceChange): void {
    const uid = this.db.query<{ uid: string | null }, [string]>('select uid from projects where path = ?').get(root)?.uid
    if (!uid) return
    this.#migrate(uid)
    const rows = this.db.query<{ rowid: number; space: string }, [string]>('select rowid, space from space_plan_keys where project = ?').all(uid)
    const within = (space: string, above: string): boolean => above === '' || space === above || space.startsWith(`${above}/`)
    this.db.transaction(() => {
      if ('removed' in change) {
        for (const row of rows) if (within(row.space, keyOf(change.removed))) this.db.query('delete from space_plan_keys where rowid = ?').run(row.rowid)
        return
      }
      const from = keyOf(change.moved.from)
      const to = keyOf(change.moved.to)
      /* What is kept under the path it goes to is of a space that went without a word (a file edited by hand). */
      for (const row of rows) if (within(row.space, to)) this.db.query('delete from space_plan_keys where rowid = ?').run(row.rowid)
      for (const row of rows) if (within(row.space, from)) this.db.query('update space_plan_keys set space = ? where rowid = ?').run(to + row.space.slice(from.length), row.rowid)
    })()
    forgetKeys(this.db, uid)
  }
}

/** A stored path as ids: `''` is Root, `[]`. */
const spaceOf = (key: string): string[] => (key === '' ? [] : key.split('/'))
