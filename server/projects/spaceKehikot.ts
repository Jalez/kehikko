import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import { spaceKehikotFrom, type SpaceKehikot as Remembered } from '../../src/shared/spaceKehikot.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * Which kehikko the person last looked at in each space (`src/shared/spaceKehikot.ts` has the
 * rules): one row per project and space, the space by its path of ids (`keyOf`), `''` for no space.
 *
 * ## Where it lives, and why there
 *
 * In `frame.sqlite`, beside `kehikko_settings`, never in the project: what a person last looked at
 * is this computer's, and a file in the repository would be a teammate's pull moving their canvas.
 * One row a space, so two windows do not fight: each writes its own choice, and the row is the last
 * one made.
 *
 * ## Who writes
 *
 * The page, `POST /host/space-kehikot`, which is `pageOnly` (`kehikkoRoutes.ts`). No MCP tool writes
 * it; an agent's jump is carried out by the page, which reads it there. A space moved or removed by
 * whoever edits the spaces (`spaceChanges.ts`) takes its row along, or away (`follow`).
 */

export function ensureSpaceKehikot(db: Database): void {
  db.exec(`
    -- The kehikko last looked at in each space, per project: the person's (spaceKehikot.ts).
    create table if not exists space_kehikot (
      project integer not null references projects(id) on delete cascade,
      space   text    not null,
      kehikko text    not null,
      at      integer not null,
      primary key (project, space)
    );
  `)
}

export class SpaceKehikot {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureSpaceKehikot(db)
  }

  /** Every project's, as the page holds them. */
  all(): Remembered {
    const out: Record<string, Record<string, string>> = {}
    for (const row of this.db.query<{ project: number; space: string; kehikko: string }, []>('select project, space, kehikko from space_kehikot').all()) {
      ;(out[String(row.project)] ??= {})[row.space] = row.kehikko
    }
    return spaceKehikotFrom(out)
  }

  /** The kehikko shown in a space, kept. False for a project this host does not know. */
  remember(project: number, space: string, kehikko: string): boolean {
    if (!this.db.query<{ id: number }, [number]>('select id from projects where id = ?').get(project)) return false
    this.db
      .query(
        `insert into space_kehikot (project, space, kehikko, at) values (?, ?, ?, ?)
         on conflict (project, space) do update set kehikko = excluded.kehikko, at = excluded.at`,
      )
      .run(project, space, kehikko, this.clock())
    return true
  }

  /** A space's edit, followed: its row and those of the spaces under it go to the new path, or go. */
  follow(root: string, change: SpaceChange): void {
    const project = this.db.query<{ id: number }, [string]>('select id from projects where path = ?').get(root)?.id
    if (project === undefined) return
    const rows = this.db.query<{ space: string }, [number]>('select space from space_kehikot where project = ?').all(project)
    const within = (space: string, above: string): boolean => above !== '' && (space === above || space.startsWith(`${above}/`))
    const drop = this.db.query('delete from space_kehikot where project = ? and space = ?')
    this.db.transaction(() => {
      if ('removed' in change) {
        const gone = keyOf(change.removed)
        for (const row of rows) if (within(row.space, gone)) drop.run(project, row.space)
        return
      }
      const from = keyOf(change.moved.from)
      const to = keyOf(change.moved.to)
      if (from === to) return
      /* What is kept under the path it goes to is of a space that went without a word (a file edited by hand). */
      for (const row of rows) if (within(row.space, to) && !within(row.space, from)) drop.run(project, row.space)
      const move = this.db.query('update space_kehikot set space = ? where project = ? and space = ?')
      for (const row of rows) if (within(row.space, from)) move.run(to + row.space.slice(from.length), project, row.space)
    })()
  }
}
