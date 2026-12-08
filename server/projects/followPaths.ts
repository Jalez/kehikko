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
  let moved = 0
  db.transaction(() => {
    if (unique) for (const row of rows) if (within(row.space, to) && !within(row.space, from)) db.query(`delete from ${table} where rowid = ?`).run(row.rid)
    for (const row of rows) {
      if (!within(row.space, from)) continue
      db.query(`update ${table} set space = ? where rowid = ?`).run(to + row.space.slice(from.length), row.rid)
      moved += 1
    }
  })()
  return moved
}
