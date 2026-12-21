import type { Database } from 'bun:sqlite'
import { type ServiceProvider, type SpaceNode } from 'kehikot-module-protocol'

import { type EpicForAdoption, type RowForAdoption } from '../../src/shared/adoption.ts'
import { type Seen } from '../../src/shared/trackerNotices.ts'
import { kehikkoOfSpace, NO_SPACES, type SpaceKehikot } from '../../src/shared/spaceKehikot.ts'

export interface AdoptionDeps {
  db: Database
  /** The tracker notices' record: the item, and "Don't track this". */
  notices: {
    seen(project: number, id: string): Seen | null
    track(project: number, id: string, track: boolean): { rev: number } | null
  }
  /** The Inbox's entry for an item, whoever wrote it: what is acted on is only one the host wrote (`isHostQuestion`). */
  entry(project: number, module: string, id: string): { module: string; id: string; origin: string } | null
  /** The Inbox's open entries of a project: where the items no space holds are read from (`unadopted`). */
  open?(project: number): readonly { module: string; id: string; origin: string; place?: { epic?: string } | null }[]
  /** The folder of a project. */
  pathOf(project: number): string | null
  /** The project's epics, with their parts, refs and the repository their file names. */
  epics(root: string): (EpicForAdoption & { parts: { id: string; name: string }[] })[]
  /** The project's tree of spaces (`spaceTreeView`): where a space is found, at any depth, with or without an epic record. */
  tree?(root: string): readonly SpaceNode[]
  /** The tracker reading's rows for the project now. */
  rows(root: string): readonly RowForAdoption[]
  /** Write or take back a ref (`editEpicRef`). */
  editRef(root: string, epic: string, ref: string, parts: readonly string[], add: boolean): { outcome: 'changed' | 'unchanged' | 'declined'; why: string }
  /** The modules providing a service now. */
  providers(service: string, root: string): ServiceProvider[]
  /** A module's registered origin. */
  originOf(module: string): Promise<string | null>
  /**
   * The kehikko a key names; with none, the kehikko of `space` (by its path of ids; none: the root space, the project),
   * else `prefer` (the kehikko the adopter is on), else the project's own first one (`kehikkoOf`).
   */
  kehikkoAt?(project: number, key: string | null, space?: readonly string[], prefer?: string | null): { id: number; key: string; name: string } | null
  /** An epic named one of the project's refs, or stopped: notices again, pages told. */
  changed(project: number, adopted?: { id: string; space: string[] }): void
  fetch?: typeof fetch
  clock?: () => number
  /** For tests: the time limits (`ADOPTION_LIMITS`). */
  limits?: Partial<typeof ADOPTION_LIMITS>
}

/**
 * How long the finders may take when an item is adopted and the conversations that worked on it are
 * brought along (`adopt`).
 *
 *  - `findMs`: each finder is asked in parallel with the others, and one that has not answered by then
 *    finds nothing.
 *  - `freshMs`: how long a scan's answer is used as it is.
 */
export const ADOPTION_LIMITS = { findMs: 6000, freshMs: 20_000 }

/**
 * The kehikko work in `project` is done on: the one named, when it is that project's; with none named, the
 * kehikko of `space` (one space has one kehikko: `kehikkoOfSpace` in `src/shared/spaceKehikot.ts`, by its key;
 * '' is the root space, the project); when no space up to the root remembers one, the one `shown` names — the
 * kehikko the person's page has open, or the one the asker is on — when it names exactly one of this project's
 * (the page stays where it is, so that is the kehikko the space shows); else the project's own first one, in the
 * person's order. Never a kehikko of another project: its key means nothing there.
 */
export function kehikkoOf(
  canvases: readonly { id: number; key: string | null; name: string; project: number | null }[],
  project: number,
  key: string | null,
  space = '',
  memory: SpaceKehikot = NO_SPACES,
  shown: readonly string[] = [],
): { id: number; key: string; name: string } | null {
  const own = canvases.filter((one) => one.project === project)
  const keyed = own.map((one) => ({ ...one, key: one.key ?? undefined }))
  const showing = keyed.filter((one) => one.key !== undefined && shown.includes(one.key))
  const found = key === null ? (kehikkoOfSpace(memory, project, space, keyed) ?? (showing.length === 1 ? showing[0] : undefined) ?? keyed[0]) : keyed.find((one) => one.key === key)
  return found?.key ? { id: found.id, key: found.key, name: found.name } : null
}
