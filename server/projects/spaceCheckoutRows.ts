import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import type { SpaceChange } from './spaceChanges.ts'

/**
 * Which worktree is which space's (`space_checkouts` in `frame.sqlite`): one row for each this host made or is
 * making, machine-level because a folder is this computer's and nothing a pulled branch could say.
 *
 * A row says whose it is, its repository, branch and folder, who had it made and when. Whether it is there,
 * what is checked out in it, what is changed: read from git each time, never here. At most one for a space and
 * a repository, and one for a folder, held by the database.
 *
 * `space` is null once the space was removed: the folder is nobody's then, stays where it is, and is still known
 * as one this host made. A host from before this ignores the table.
 */

export interface CheckoutRow {
  id: number
  /** The project's id that travels (`projects.uid`). */
  project: string
  /** The space's path of ids (`keyOf`); null: its space was removed. */
  space: string | null
  /** `.`, or the name of the repository's folder in the project. */
  repository: string
  branch: string
  folder: string
  /** `person`, or the module whose call had it made. */
  by: string
  at: number
}

export type NewRow = Omit<CheckoutRow, 'id' | 'at' | 'space'> & { space: string }

export function ensureSpaceCheckouts(db: Database): void {
  db.exec(`
    -- The worktree each space has in a repository (spaceCheckoutRows.ts).
    create table if not exists space_checkouts (
      id         integer primary key autoincrement,
      project    text    not null,
      space      text,
      repository text    not null,
      branch     text    not null,
      folder     text    not null collate nocase,
      made_by    text    not null,
      at         integer not null
    );
    create unique index if not exists space_checkouts_one on space_checkouts (project, space, repository);
    create unique index if not exists space_checkouts_folder on space_checkouts (folder);
    -- Who is making a worktree of a repository now, by where git keeps it: one at a time, whatever host.
    create table if not exists space_checkout_making (
      common text    primary key,
      holder text    not null,
      pid    integer not null,
      until  integer not null
    );
  `)
}

const COLUMNS = 'id, project, space, repository, branch, folder, made_by as "by", at'

/** How long a hold lasts that nobody lets go of: more than the longest making, for a process whose number another has now. */
export const HOLD_MS = 300_000

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export class SpaceCheckoutRows {
  constructor(
    private readonly db: Database,
    private readonly clock: () => number = Date.now,
    private readonly isAlive: (pid: number) => boolean = alive,
  ) {
    ensureSpaceCheckouts(db)
  }

  now(): number {
    return this.clock()
  }

  get(project: string, space: readonly string[], repository: string): CheckoutRow | null {
    return this.db.query<CheckoutRow, [string, string, string]>(`select ${COLUMNS} from space_checkouts where project = ? and space = ? and repository = ?`).get(project, keyOf(space), repository)
  }

  /** A project's, those of removed spaces too. */
  of(project: string): CheckoutRow[] {
    return this.db.query<CheckoutRow, [string]>(`select ${COLUMNS} from space_checkouts where project = ? order by id`).all(project)
  }

  /** Whether a folder is one this host made, whoever it is for. */
  knows(folder: string): boolean {
    return this.db.query<{ n: number }, [string]>('select count(*) as n from space_checkouts where folder = ?').get(folder)!.n > 0
  }

  /** Every branch this host made in a folder's neighbours: another space's, though its branch be gone. */
  branchesIn(container: string): string[] {
    return this.db
      .query<{ branch: string; folder: string }, []>('select branch, folder from space_checkouts')
      .all()
      .flatMap(({ branch, folder }) => (folder.slice(0, folder.lastIndexOf('/')) === container ? [branch.toLowerCase()] : []))
  }

  /** A row before anything is made, so that what a stop leaves is known. Null: the space has one, or the folder is another's. */
  claim(row: NewRow): CheckoutRow | null {
    const { changes, lastInsertRowid } = this.db
      .query('insert into space_checkouts (project, space, repository, branch, folder, made_by, at) values (?, ?, ?, ?, ?, ?, ?) on conflict do nothing')
      .run(row.project, row.space, row.repository, row.branch, row.folder, row.by, this.clock())
    return changes ? { ...row, id: Number(lastInsertRowid), at: this.now() } : null
  }

  /** A row whose making left nothing. */
  drop(id: number): void {
    this.db.query('delete from space_checkouts where id = ?').run(id)
  }

  /** Where its folder is now. False: another row's folder is there. */
  movedTo(id: number, folder: string): boolean {
    return this.db.query('update or ignore space_checkouts set folder = ? where id = ?').run(folder, id).changes > 0
  }

  /** The branch its next piece of work is on: the one before is gone. */
  onBranch(id: number, branch: string): void {
    this.db.query('update space_checkouts set branch = ? where id = ?').run(branch, id)
  }

  /** A space's edit, followed: every row of it and of the spaces under it. No folder and no branch is touched. */
  follow(root: string, change: SpaceChange): void {
    const uid = this.db.query<{ uid: string | null }, [string]>('select uid from projects where path = ?').get(root)?.uid
    if (!uid) return
    const within = (space: string | null, above: string): boolean => space !== null && (space === above || space.startsWith(`${above}/`))
    this.db.transaction(() => {
      const rows = this.of(uid)
      const free = this.db.query('update space_checkouts set space = null where id = ?')
      if ('removed' in change) {
        for (const row of rows) if (within(row.space, keyOf(change.removed))) free.run(row.id)
        return
      }
      const from = keyOf(change.moved.from)
      const to = keyOf(change.moved.to)
      /* What is kept under the path it goes to is of a space that went without a word (a file edited by hand). */
      for (const row of rows) if (within(row.space, to)) free.run(row.id)
      for (const row of rows) if (within(row.space, from)) this.db.query('update space_checkouts set space = ? where id = ?').run(to + row.space!.slice(from.length), row.id)
    })()
  }

  /* ---- one at a time ---- */

  /** Take a repository for one making, or say no: another has it, is alive, and its time is not up. */
  hold(common: string, holder: string): boolean {
    return this.db
      .transaction((): boolean => {
        const held = this.db.query<{ holder: string; pid: number; until: number }, [string]>('select holder, pid, until from space_checkout_making where common = ?').get(common)
        const now = this.clock()
        if (held && held.holder !== holder && held.until > now && this.isAlive(held.pid)) return false
        this.db
          .query('insert into space_checkout_making (common, holder, pid, until) values (?, ?, ?, ?) on conflict (common) do update set holder = excluded.holder, pid = excluded.pid, until = excluded.until')
          .run(common, holder, process.pid, now + HOLD_MS)
        return true
      })
      .immediate()
  }

  letGo(common: string, holder: string): void {
    this.db.query('delete from space_checkout_making where common = ? and holder = ?').run(common, holder)
  }
}
