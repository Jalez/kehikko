import type { Database } from 'bun:sqlite'
import type { TaskStep } from 'kehikot-module-protocol'

import { keyOf } from '../../src/shared/spaces.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * Which space was made for which step (`step_spaces` in `frame.sqlite`): a start on a step works in a space of its
 * own under the step's space (`server/agents/stepFolders.ts`), and a second start on the same step works in the same
 * one. Machine-level beside `space_checkouts`, whose rows it leads to by the space's path.
 *
 * A row says the step (the module whose plan it is, the epic, the step's id) and the space's path of ids. Whether
 * that space is there is read from the project's tree each time: a space the person removed is not used again, and
 * the next start makes another. It follows a space's move and removal (`spaceChanged`), as `space_checkouts` does.
 * A host from before this ignores the table.
 */

export function ensureStepSpaces(db: Database): void {
  db.exec(`
    -- The space made for a step of a module's plan (stepSpaces.ts).
    create table if not exists step_spaces (
      project text    not null,
      module  text    not null,
      epic    text    not null,
      step    text    not null,
      space   text    not null,
      at      integer not null,
      primary key (project, module, epic, step)
    );
  `)
}

export class StepSpaces {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
  ) {
    ensureStepSpaces(db)
  }

  /** The path of the space made for a step in a project (`projects.uid`), or null. */
  get(project: string, step: TaskStep): string[] | null {
    const row = this.db
      .query<{ space: string }, [string, string, string, string]>('select space from step_spaces where project = ? and module = ? and epic = ? and step = ?')
      .get(project, step.module, step.epic, step.id)
    return row ? row.space.split('/') : null
  }

  /** The space made for a step now: the one it had, if any, is not its any more. */
  set(project: string, step: TaskStep, space: readonly string[]): void {
    this.db
      .query('insert into step_spaces (project, module, epic, step, space, at) values (?, ?, ?, ?, ?, ?) on conflict (project, module, epic, step) do update set space = excluded.space, at = excluded.at')
      .run(project, step.module, step.epic, step.id, keyOf(space), this.clock())
  }

  /** A space's edit, followed: a move rewrites the path of it and of the spaces under it, a removal forgets them. */
  follow(root: string, change: SpaceChange): void {
    const uid = this.db.query<{ uid: string | null }, [string]>('select uid from projects where path = ?').get(root)?.uid
    if (!uid) return
    const rows = this.db.query<{ rowid: number; space: string }, [string]>('select rowid, space from step_spaces where project = ?').all(uid)
    const within = (space: string, above: string): boolean => space === above || space.startsWith(`${above}/`)
    this.db.transaction(() => {
      if ('removed' in change) {
        for (const row of rows) if (within(row.space, keyOf(change.removed))) this.db.query('delete from step_spaces where rowid = ?').run(row.rowid)
        return
      }
      const from = keyOf(change.moved.from)
      const to = keyOf(change.moved.to)
      /* What is kept under the path it goes to is of a space that went without a word (a file edited by hand). */
      for (const row of rows) if (within(row.space, to)) this.db.query('delete from step_spaces where rowid = ?').run(row.rowid)
      for (const row of rows) if (within(row.space, from)) this.db.query('update step_spaces set space = ? where rowid = ?').run(to + row.space.slice(from.length), row.rowid)
    })()
  }
}
