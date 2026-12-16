import type { Database } from 'bun:sqlite'

import type { SpaceChange } from './spaceChanges.ts'

/**
 * A space's move, followed by a table that keeps rows by a space's path (ids joined by `/`): the rows of the moved
 * space and of every space under it take the path it has now. Rows already under the path it goes to are of a space
 * that went without a word (a file edited by hand) and give way first when `unique`. A removal is not followed here:
 * what such a table keeps of a removed space is its owner's to drop. Never throws past the caller's transaction.
 */
export function followPaths(db: Database, table: 'space_parents' | 'agent_starts', project: number, change: SpaceChange, unique: boolean): number {
  if (!('moved' in change)) return 0
  const from = change.moved.from.join('/')
  const to = change.moved.to.join('/')
  if (!from || from === to) return 0
  const rows = db.query<{ rid: number; space: string }, [number]>(`select rowid as rid, space from ${table} where project = ? and space is not null`).all(project)
  const within = (space: string, above: string): boolean => space === above || space.startsWith(`${above}/`)
  /* A start's place (which places its conversation before the module records it, `startedPlace`) goes too, where the
     table keeps one. */
  const places = table === 'agent_starts' && db.query<{ name: string }, []>('pragma table_info(agent_starts)').all().some((one) => one.name === 'place')
  let moved = 0
  db.transaction(() => {
    if (unique) for (const row of rows) if (within(row.space, to) && !within(row.space, from)) db.query(`delete from ${table} where rowid = ?`).run(row.rid)
    for (const row of rows) {
      if (!within(row.space, from)) continue
      const space = to + row.space.slice(from.length)
      db.query(`update ${table} set space = ? where rowid = ?`).run(space, row.rid)
      if (places) {
        const had = db.query<{ place: string | null }, [number]>('select place from agent_starts where rowid = ?').get(row.rid)?.place
        const place = had ? placeAt(had, space.split('/')) : null
        if (place) db.query('update agent_starts set place = ? where rowid = ?').run(place, row.rid)
      }
      moved += 1
    }
  })()
  return moved
}

/** A recorded place (JSON) put at `space`: its epic and part are the path's first two ids. Null when it is not one. */
function placeAt(text: string, space: string[]): string | null {
  try {
    const place = JSON.parse(text) as Record<string, unknown> | null
    if (!place || typeof place !== 'object') return null
    return JSON.stringify({ ...place, epic: space[0] ?? null, parts: space.slice(1, 2), space })
  } catch {
    return null
  }
}

/**
 * A space's move, followed by what a parent space ASKED about a sub-space by its path: its watches (`watch`, about a
 * space) and the starts it queued (`start_in_space` past the limit). A watch kept at the old path never fires — its
 * space's state is read where the path no longer is — and a queued start would start where nothing stands. A removal
 * is not followed: the watch says so when it is read, and the queued start is refused when it comes up.
 */
export function followParentAsks(db: Database, project: number, change: SpaceChange): number {
  if (!('moved' in change)) return 0
  const from = change.moved.from
  const to = change.moved.to
  if (!from.length || from.join('/') === to.join('/')) return 0
  const within = (space: unknown): space is string[] =>
    Array.isArray(space) && space.length >= from.length && from.every((id, at) => space[at] === id)
  const moved = (space: string[]): string[] => [...to, ...space.slice(from.length)]
  const json = (text: string): Record<string, unknown> | null => {
    try {
      const value = JSON.parse(text) as unknown
      return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  let count = 0
  db.transaction(() => {
    const watches = db
      .query<{ rid: number; about: string }, [number]>('select w.rowid as rid, w.about from parent_watches w join space_parents p on p.id = w.parent where p.project = ?')
      .all(project)
    for (const row of watches) {
      const about = json(row.about)
      if (!about || !within(about.space)) continue
      db.query('update parent_watches set about = ? where rowid = ?').run(JSON.stringify({ ...about, space: moved(about.space) }), row.rid)
      count += 1
    }
    const queued = db
      .query<{ rid: number; body: string }, [number]>("select e.rowid as rid, e.body from parent_events e join space_parents p on p.id = e.parent where p.project = ? and e.kind = 'queued'")
      .all(project)
    for (const row of queued) {
      const body = json(row.body)
      if (!body || !within(body.space)) continue
      db.query('update parent_events set body = ? where rowid = ?').run(JSON.stringify({ ...body, space: moved(body.space) }), row.rid)
      count += 1
    }
  })()
  return count
}

/**
 * A space's edit, followed by the Keeps the person said to a quiet folder of its checkout (`checkout_quiet`, keyed by
 * the project's uid and the space's path; `checkoutCare.ts`): moved with it and what is under it, gone with its removal.
 */
export function followQuiet(db: Database, uid: string, change: SpaceChange): void {
  const within = (space: string, above: string): boolean => space === above || space.startsWith(`${above}/`)
  const spaces = db.query<{ space: string }, [string]>('select distinct space from checkout_quiet where project = ?').all(uid).map((one) => one.space)
  const drop = db.query('delete from checkout_quiet where project = ? and space = ?')
  db.transaction(() => {
    if ('removed' in change) {
      for (const space of spaces) if (within(space, change.removed.join('/'))) drop.run(uid, space)
      return
    }
    const from = change.moved.from.join('/')
    const to = change.moved.to.join('/')
    if (!from || from === to) return
    for (const space of spaces) if (within(space, to) && !within(space, from)) drop.run(uid, space)
    for (const space of spaces) if (within(space, from)) db.query('update checkout_quiet set space = ? where project = ? and space = ?').run(to + space.slice(from.length), uid, space)
  })()
}
