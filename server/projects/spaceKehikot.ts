import type { Database } from 'bun:sqlite'

import { keyOf } from '../../src/shared/spaces.ts'
import { kehikkoOfSpace, spaceKehikotFrom, type SpaceKehikot as Remembered } from '../../src/shared/spaceKehikot.ts'
import { listCanvases, type Canvas } from './canvases.ts'
import type { SpaceChange } from './spaceChanges.ts'
import { followInstances, settleSwap } from './instanceState.ts'

/**
 * Which kehikko each space uses (`src/shared/spaceKehikot.ts` has the rules): one space has one kehikko.
 * One row per project and space, the space by its path of ids (`keyOf`), `''` for the root space.
 *
 * ## Where it lives, and why there
 *
 * In `frame.sqlite`, beside `kehikko_settings`, never in the project: which kehikko a person uses in a
 * space is this computer's, and a file in the repository would be a teammate's pull moving their canvas.
 * One row a space, so two windows do not fight: each writes its own choice, and the row is the last one
 * made.
 *
 * ## Who writes
 *
 * The page, `POST /host/space-kehikot`, which is `pageOnly` (`kehikkoRoutes.ts`): the person's swap. And
 * the creation of a space, once, with the kehikko its creator chose (`newSpaceKehikko.ts`, reached by
 * `edit_space` create and the page's new space). A parent space's conversation swaps one of its sub-spaces'
 * through `edit_space` swap (`swapSpaceKehikko.ts`), by this same `remember`, logged as its act with Take back,
 * which puts back exactly the row that was there (`forget` when there was none). Any other agent offers a
 * jump, and the person takes it. A space moved or removed by whoever edits the spaces (`spaceChanges.ts`)
 * takes its row along, or away (`follow`).
 */

export function ensureSpaceKehikot(db: Database): void {
  db.exec(`
    -- The kehikko each space uses, per project: the person's (spaceKehikot.ts).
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

  /**
   * The kehikko a space uses (`kehikkoOfSpace`: its own, else the nearest space above it with one), among the
   * project's kehikot; null when none has one.
   */
  of(project: number, space: readonly string[]): Canvas | null {
    return kehikkoOfSpace(this.all(), project, keyOf(space), listCanvases(this.db).filter((one) => one.project === project))
  }

  /**
   * A space's kehikko, kept. False for a project this host does not know. The space's module instances are
   * settled first (`settleSwap`, protocol 2.133.0): a swap re-arranges them and loses none. A space just made
   * (`fresh`) has no instances to carry, and is not given the ones of the kehikko above it.
   */
  remember(project: number, space: string, kehikko: string, how: { fresh?: boolean } = {}): boolean {
    if (!this.db.query<{ id: number }, [number]>('select id from projects where id = ?').get(project)) return false
    const to = listCanvases(this.db).find((one) => one.project === project && one.key === kehikko)
    const from = how.fresh ? null : (this.of(project, space === '' ? [] : space.split('/'))?.id ?? null)
    /* A space that used no kehikko yet has nothing to carry: its modules read what the one it shows kept, until they keep their own. */
    if (to && (how.fresh || from !== null)) settleSwap(this.db, project, space, from, to.id, this.clock)
    this.db
      .query(
        `insert into space_kehikot (project, space, kehikko, at) values (?, ?, ?, ?)
         on conflict (project, space) do update set kehikko = excluded.kehikko, at = excluded.at`,
      )
      .run(project, space, kehikko, this.clock())
    return true
  }

  /** The key of the kehikko a space has as its OWN (its row), or null when it uses the one above it. */
  ownOf(project: number, space: string): string | null {
    return this.db.query<{ kehikko: string }, [number, string]>('select kehikko from space_kehikot where project = ? and space = ?').get(project, space)?.kehikko ?? null
  }

  /**
   * A space's own kehikko let go: it uses the one above it again. Its module instances are settled to that one, as
   * `remember` settles a swap. False when it had none of its own.
   */
  forget(project: number, space: string): boolean {
    if (this.ownOf(project, space) === null) return false
    const path = space === '' ? [] : space.split('/')
    const from = this.of(project, path)?.id ?? null
    this.db.query('delete from space_kehikot where project = ? and space = ?').run(project, space)
    const to = this.of(project, path)
    if (to && from !== null) settleSwap(this.db, project, space, from, to.id, this.clock)
    return true
  }

  /** A space's edit, followed: its row and those of the spaces under it go to the new path, or go; its instances move with it and stay when it goes. */
  follow(root: string, change: SpaceChange): void {
    followInstances(this.db, root, change)
    const project = this.db.query<{ id: number }, [string]>('select id from projects where path = ?').get(root)?.id
    if (project === undefined) return
    const rows = this.db.query<{ space: string }, [number]>('select space from space_kehikot where project = ?').all(project)
    const drop = this.db.query('delete from space_kehikot where project = ? and space = ?')
    this.db.transaction(() => {
      this.followAgents(project, change)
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

  private followAgents(project: number, change: SpaceChange): void {
    // Preserve displaced settings for review without letting a new space inherit them.
    if (this.db.query("select 1 from sqlite_master where type='table' and name='space_agents'").get()) {
      const old = 'removed' in change ? null : keyOf(change.moved.from)
      const dest = 'removed' in change ? keyOf(change.removed) : keyOf(change.moved.to)
      const records = this.db.query<{ key: string }, [number]>('select key from space_agents where project = ?').all(project)
      const update = this.db.query('update space_agents set key = ? where project = ? and key = ?')
      if (old !== dest) {
        for (const { key } of records) if (within(key, dest) && !(old && within(key, old))) {
          update.run('@archive/' + crypto.randomUUID(), project, key)
        }
        if (old) for (const { key } of records) if (within(key, old)) update.run(dest + key.slice(old.length), project, key)
      }
    }
  }
}

const within = (space: string, above: string): boolean => above !== '' && (space === above || space.startsWith(`${above}/`))
