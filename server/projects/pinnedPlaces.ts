import type { Database } from 'bun:sqlite'

import type { SpaceNode } from 'kehikot-module-protocol'

import {
  followPin,
  normalTarget,
  PINNED_MAX,
  sameTarget,
  type PinFacts,
  type PinNames,
  type PinnedPlace,
  type PinTarget,
  type StoredPin,
} from '../../src/shared/pinnedPlaces.ts'
import type { PinEdit } from '../../src/shared/pageEdits.ts'
import { listCanvases } from './canvases.ts'
import { listProjects, type Project } from './projects.ts'
import { spaceTreeView } from './spaces.ts'
import { readSpaces } from './spacesFile.ts'

/**
 * The person's pinned places (`src/shared/pinnedPlaces.ts` has the shape and
 * every rule): one table in `frame.sqlite`, this machine's alone, because a
 * pin spans projects and is the person's, never a project's. `GET
 * /host/pinned-places` reads them, resolved against what is there now; `POST`
 * makes one change and is in `PAGE_ONLY`. The door's `my_place` lists them
 * read-only; no door tool writes here.
 *
 * A pin keeps its project by the row id and the project's permanent id, so a
 * project forgotten and added again is still found; and the names it was made
 * with, so one whose project, kehikko, epic or parts are gone still says what
 * it was.
 *
 * A pin is resolved against the project's tree of spaces as it stands, the one
 * the picker shows (`spaceTreeView`), and follows its space by id when it was
 * moved or renamed: the new place and names are written back here. Never
 * against the list of epic records, which a space moved up from a part is not
 * in (`followPin`).
 */

export function ensurePinnedPlaces(db: Database): void {
  db.exec(`
    create table if not exists pinned_places (
      id          integer primary key autoincrement,
      project     integer not null,
      project_uid text,
      kehikko     text,
      epic        text,
      scope       text not null default 'epic',
      parts       text not null default '[]',
      names       text not null default '{}',
      position    integer not null,
      made_at     integer not null
    );
  `)
  /* The path of a space deeper than epic and parts say (JSON), added after the table was first made. */
  const columns = db.query<{ name: string }, []>('pragma table_info(pinned_places)').all()
  if (!columns.some((one) => one.name === 'space')) db.exec('alter table pinned_places add column space text')
}

type Row = {
  id: number
  project: number
  project_uid: string | null
  kehikko: string | null
  epic: string | null
  scope: string
  parts: string
  names: string
  space: string | null
}

function parsed<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

function stored(row: Row): StoredPin & { uid: string | null } {
  const parts = parsed<unknown>(row.parts, [])
  const names = parsed<Partial<PinNames>>(row.names, {})
  const space = row.space ? parsed<unknown>(row.space, null) : null
  const path = Array.isArray(space) ? space.filter((one): one is string => typeof one === 'string') : []
  return {
    id: row.id,
    uid: row.project_uid,
    target: normalTarget({
      project: row.project,
      kehikko: row.kehikko,
      epic: row.epic,
      scope: row.scope === 'project' ? 'project' : 'epic',
      parts: Array.isArray(parts) ? parts.filter((one): one is string => typeof one === 'string') : [],
      ...(path.length ? { space: path } : {}),
    }),
    names: {
      project: typeof names.project === 'string' ? names.project : `project ${row.project}`,
      kehikko: typeof names.kehikko === 'string' ? names.kehikko : null,
      epic: typeof names.epic === 'string' ? names.epic : null,
      parts: names.parts && typeof names.parts === 'object' ? names.parts : {},
      ...(names.spaces && typeof names.spaces === 'object' ? { spaces: names.spaces } : {}),
    },
  }
}

function rows(db: Database): Row[] {
  return db
    .query<Row, []>('select id, project, project_uid, kehikko, epic, scope, parts, names, space from pinned_places order by position, id')
    .all()
}

/** A project's tree of spaces as the picker shows it, or null when it cannot be read (then nothing is said gone). */
function treeOf(project: Project): readonly SpaceNode[] | null {
  if (project.missing) return null
  return readSpaces(project.path).state === 'unreadable' ? null : spaceTreeView(project.path)
}

/** What is there now for one target, read from the database and the project's tree of spaces. */
function factsFor(db: Database, target: PinTarget, uid: string | null, projects: readonly Project[], trees: Map<number, readonly SpaceNode[] | null> = new Map()): PinFacts {
  const project = projects.find((one) => one.id === target.project) ?? (uid ? projects.find((one) => one.uid === uid) : undefined)
  if (!project) return { project: null, kehikot: new Map(), tree: null }
  const kehikot = new Map(
    listCanvases(db).flatMap((one) => (one.project === project.id && one.key ? [[one.key, one.name] as [string, string]] : [])),
  )
  if (!trees.has(project.id)) trees.set(project.id, treeOf(project))
  return { project: { id: project.id, name: project.name, missing: Boolean(project.missing) }, kehikot, tree: trees.get(project.id)! }
}

/** Store a pin's place and names as they now stand: its space moved, was renamed, or its project has a new id. */
function rewrite(db: Database, pin: StoredPin, uid: string | null): void {
  const t = pin.target
  db.query('update pinned_places set project = ?, project_uid = coalesce(?, project_uid), kehikko = ?, epic = ?, scope = ?, parts = ?, space = ?, names = ? where id = ?').run(
    t.project,
    uid,
    t.kehikko,
    t.epic,
    t.scope,
    JSON.stringify(t.parts),
    t.space ? JSON.stringify(t.space) : null,
    JSON.stringify(pin.names),
    pin.id,
  )
}

/** Every pin, first first, as it resolves now; one whose space moved is followed there and stored so. */
export function readPinnedPlaces(db: Database): PinnedPlace[] {
  const projects = listProjects(db)
  const trees = new Map<number, readonly SpaceNode[] | null>()
  return rows(db).map((row) => {
    const pin = stored(row)
    const { place, follow } = followPin(pin, factsFor(db, pin.target, pin.uid, projects, trees))
    if (follow) rewrite(db, follow, projects.find((one) => one.id === follow.target.project)?.uid ?? null)
    return place
  })
}

export type PinEdited = { ok: true; pinned: PinnedPlace[] } | { ok: false; why: string; status: number }

/** One change: pin (newest first; the same place twice is one pin), unpin, or order. */
export function editPinnedPlaces(db: Database, edit: PinEdit, now: number = Date.now()): PinEdited {
  if ('pin' in edit) {
    const target = normalTarget(edit.pin)
    const all = rows(db).map(stored)
    if (!all.some((one) => sameTarget(one.target, target))) {
      if (all.length >= PINNED_MAX) return { ok: false, why: `At most ${PINNED_MAX} places can be pinned. Unpin one first.`, status: 409 }
      const projects = listProjects(db)
      const facts = factsFor(db, target, null, projects)
      if (!facts.project) return { ok: false, why: 'This host has no such project, so nothing was pinned.', status: 404 }
      /* The names as the tree says them now (`followPin` reads them in), kept for when the space is gone. */
      const blank: PinNames = { project: facts.project.name, kehikko: null, epic: null, parts: {} }
      const names = followPin({ id: 0, target, names: blank }, facts).follow?.names ?? blank
      const uid = projects.find((one) => one.id === target.project)?.uid ?? null
      const first = db.query<{ least: number | null }, []>('select min(position) as least from pinned_places').get()?.least ?? 0
      db.query(
        'insert into pinned_places (project, project_uid, kehikko, epic, scope, parts, names, position, made_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(target.project, uid, target.kehikko, target.epic, target.scope, JSON.stringify(target.parts), JSON.stringify(names), first - 1, now)
      if (target.space) db.query('update pinned_places set space = ? where id = last_insert_rowid()').run(JSON.stringify(target.space))
    }
  } else if ('unpin' in edit) {
    db.query('delete from pinned_places where id = ?').run(edit.unpin)
  } else if ('repin' in edit) {
    /* A pin that cannot be gone to, moved to the nearest place that stands (`instead`); the same place pinned already is that pin. */
    const pin = readPinnedPlaces(db).find((one) => one.id === edit.repin)
    if (!pin) return { ok: false, why: 'That pin is no longer there.', status: 404 }
    if (!pin.stale) return { ok: true, pinned: readPinnedPlaces(db) }
    if (!pin.instead) return { ok: false, why: 'Nothing near that place stands any more; unpin it instead.', status: 409 }
    const to = normalTarget(pin.instead.target)
    const all = rows(db).map(stored)
    if (all.some((one) => one.id !== pin.id && sameTarget(one.target, to))) db.query('delete from pinned_places where id = ?').run(pin.id)
    else {
      const was = all.find((one) => one.id === pin.id)!
      const projects = listProjects(db)
      const blank: PinNames = { ...was.names, parts: {}, spaces: {} }
      const names = followPin({ id: pin.id, target: to, names: blank }, factsFor(db, to, null, projects)).follow?.names ?? blank
      rewrite(db, { id: pin.id, target: to, names }, projects.find((one) => one.id === to.project)?.uid ?? null)
    }
  } else {
    const held = rows(db).map((row) => row.id)
    const asked = [...new Set(edit.order)].filter((id) => held.includes(id))
    const order = [...asked, ...held.filter((id) => !asked.includes(id))]
    const move = db.query('update pinned_places set position = ? where id = ?')
    db.transaction(() => order.forEach((id, i) => move.run(i, id)))()
  }
  return { ok: true, pinned: readPinnedPlaces(db) }
}
