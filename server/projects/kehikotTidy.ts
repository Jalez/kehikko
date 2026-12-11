import type { Database } from 'bun:sqlite'

import { kehikkoOfSpace } from '../../src/shared/spaceKehikot.ts'
import { createCanvas, deleteCanvas, editCanvas, listCanvases, type Canvas } from './canvases.ts'
import { keep } from './kehikot.ts'
import { SpaceKehikot } from './spaceKehikot.ts'
import { spaceTreeView } from './spaces.ts'
import { undoSwap } from './swapSpaceKehikko.ts'

/**
 * A project's kehikot, tidied by an agent (Jalez/kehikko#731): listed with the spaces that use each, renamed, and
 * removed. A removal is restorable, as `edit_space` remove marks a space deleted: what the kehikko held (its name,
 * key, containers with their places and settings, its connections, each container's kept state) is kept in
 * `removed_kehikot` in `frame.sqlite` — never in the project — and restoring makes it again under the same key. A
 * kehikko's own settings (`kehikko_settings`) and skills are kept by key and were never deleted, so they are its
 * again. Every act is a parent's logged act with Take back (`undoKehikkoAct`).
 */

/** One kehikko as the list says it. */
export interface KehikkoLine {
  id: number
  key: string
  name: string
  containers: string[]
  /** The spaces that use it, by path key (`''` is Root): their own row, inherited from the nearest above, or (none up to Root) the project's first. */
  spaces: string[]
}

/** The parent-log acts this file takes back, with the swap's (`swapSpaceKehikko.ts`). */
export const KEHIKOT_ACTS = ['kehikko', 'kehikko-name', 'kehikko-removed'] as const
export type KehikotAct = (typeof KEHIKOT_ACTS)[number]
export const isKehikotAct = (act: string): act is KehikotAct => (KEHIKOT_ACTS as readonly string[]).includes(act)

export const TIDY_SAYS = {
  name: 'A kehikko’s name is one line of 1 to 60 characters.',
  sameName: (name: string) => `It is called ${name} already; nothing was changed.`,
  last: 'It is the project’s only kehikko, so it stays.',
  gone: 'That act cannot be taken back: the record of it is incomplete.',
  renamedSince: (name: string) => `The kehikko was renamed again since (it is ${name} now), so its name was left as it is.`,
  notThere: 'That kehikko is not there any more, so nothing was renamed back.',
  restored: (name: string) => `The kehikko ${name} is back, with its containers.`,
  keyTaken: (key: string) => `A kehikko with the key ${key} was made since, so the removed one was not made again.`,
  noRecord: 'The removed kehikko is not kept any more.',
} as const

function ready(db: Database): void {
  db.exec(`
    create table if not exists removed_kehikot (
      id       integer primary key,
      project  integer not null,
      key      text    not null,
      name     text    not null,
      held     text    not null,
      at       integer not null
    )
  `)
}

/** Every space of a project by path key, Root (`''`) first. */
function spaceKeys(root: string): string[] {
  const out = ['']
  const walk = (nodes: readonly { id: string; children?: readonly unknown[] }[], above: string[]) => {
    for (const node of nodes) {
      const path = [...above, node.id]
      out.push(path.join('/'))
      walk((node.children ?? []) as { id: string; children?: readonly unknown[] }[], path)
    }
  }
  walk(spaceTreeView(root) as readonly { id: string; children?: readonly unknown[] }[], [])
  return out
}

/** The project's kehikot, in their order, each with its containers and the spaces that use it. */
export function kehikotLines(db: Database, project: number, root: string): KehikkoLine[] {
  const theirs = listCanvases(db).filter((one) => one.project === project)
  const remembered = new SpaceKehikot(db).all()
  const users = new Map<string, string[]>()
  for (const space of spaceKeys(root)) {
    /* None up to Root: the server's fallback, the project's first (`kehikkoOfSpace`). */
    const uses = kehikkoOfSpace(remembered, project, space, theirs) ?? theirs[0] ?? null
    if (uses) users.set(uses.key, [...(users.get(uses.key) ?? []), space])
  }
  return theirs.map((one) => ({ id: one.id, key: one.key, name: one.name, containers: one.placements.map((p) => p.i), spaces: users.get(one.key) ?? [] }))
}

/** A name for a kehikko, cleaned, or null when it is not one. */
export function kehikkoNameIn(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  return name && name.length <= 60 ? name : null
}

export type Done = { ok: true; said: string; undo: Record<string, unknown> } | { ok: false; why: string }

/** A kehikko renamed; the undo says the name it had and the one it was given. */
export function renameKehikko(db: Database, canvas: Canvas, raw: unknown): Done {
  const name = kehikkoNameIn(raw)
  if (!name) return { ok: false, why: TIDY_SAYS.name }
  if (name === canvas.name) return { ok: false, why: TIDY_SAYS.sameName(name) }
  const edited = editCanvas(db, canvas.id, { name })
  if (!edited) return { ok: false, why: TIDY_SAYS.notThere }
  keep(db, canvas.project)
  return { ok: true, said: `Renamed the kehikko ${canvas.name} to ${edited.name}.`, undo: { key: canvas.key, before: canvas.name, after: edited.name } }
}

/** A kehikko removed, what it held kept to restore it. The caller has checked no space uses it and no page shows it. */
export function removeKehikko(db: Database, canvas: Canvas, clock: () => number = Date.now): Done {
  if (canvas.project === null) return { ok: false, why: TIDY_SAYS.last }
  ready(db)
  const states = db.query<{ module: string; state: string }, [number]>('select module, state from container_state where canvas = ?').all(canvas.id)
  const held = JSON.stringify({ placements: canvas.placements, connections: canvas.connections, states })
  const row = db.transaction(() => {
    const kept = db.query<{ id: number }, [number, string, string, string, number]>('insert into removed_kehikot (project, key, name, held, at) values (?, ?, ?, ?, ?) returning id').get(canvas.project!, canvas.key, canvas.name, held, clock())
    const outcome = deleteCanvas(db, canvas.id)
    if (outcome !== 'deleted') throw new Error(outcome)
    return kept
  })
  try {
    const kept = row()
    keep(db, canvas.project)
    return { ok: true, said: `Removed the kehikko ${canvas.name}; what it held is kept, and Take back restores it.`, undo: { removed: kept?.id ?? 0, key: canvas.key, name: canvas.name } }
  } catch (error) {
    return { ok: false, why: String((error as Error).message) === 'the-last-one' ? TIDY_SAYS.last : TIDY_SAYS.notThere }
  }
}

/** A removed kehikko made again under its key, with what it held. */
export function restoreKehikko(db: Database, project: number, removed: number): string {
  ready(db)
  const row = db.query<{ key: string; name: string; held: string }, [number, number]>('select key, name, held from removed_kehikot where id = ? and project = ?').get(removed, project)
  if (!row) return TIDY_SAYS.noRecord
  if (listCanvases(db).some((one) => one.project === project && one.key === row.key)) return TIDY_SAYS.keyTaken(row.key)
  const held = JSON.parse(row.held) as { placements: Canvas['placements']; connections: Canvas['connections']; states: { module: string; state: string }[] }
  const made = createCanvas(db, row.name, project, row.key)
  editCanvas(db, made.id, { placements: held.placements, connections: held.connections } as Parameters<typeof editCanvas>[2])
  const put = db.query('insert or replace into container_state (canvas, module, state) values (?, ?, ?)')
  for (const one of held.states) put.run(made.id, one.module, one.state)
  db.query('delete from removed_kehikot where id = ?').run(removed)
  keep(db, project)
  return TIDY_SAYS.restored(row.name)
}

/** The person's Take back of a kehikko act of a parent's: a swap, a rename or a removal, each put back exactly. */
export function undoKehikkoAct(db: Database, project: number, act: KehikotAct, undo: Record<string, unknown> | null | undefined): string {
  if (act === 'kehikko') return undoSwap(db, project, undo)
  if (act === 'kehikko-removed' && Array.isArray(undo?.many)) {
    const ids = undo.many.map((one) => (one && typeof one === 'object' ? (one as { removed?: unknown }).removed : null))
    return ids.every((one) => typeof one === 'number') ? ids.map((one) => restoreKehikko(db, project, one as number)).join(' ') : TIDY_SAYS.gone
  }
  if (act === 'kehikko-removed') return typeof undo?.removed === 'number' ? restoreKehikko(db, project, undo.removed) : TIDY_SAYS.gone
  if (typeof undo?.key !== 'string' || typeof undo.before !== 'string' || typeof undo.after !== 'string') return TIDY_SAYS.gone
  const canvas = listCanvases(db).find((one) => one.project === project && one.key === undo.key)
  if (!canvas) return TIDY_SAYS.notThere
  if (canvas.name !== undo.after) return TIDY_SAYS.renamedSince(canvas.name)
  editCanvas(db, canvas.id, { name: undo.before })
  keep(db, project)
  return `The kehikko is called ${undo.before} again.`
}
