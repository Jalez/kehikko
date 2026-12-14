import type { Database } from 'bun:sqlite'

import type { ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { worksWithSaid, type WorksWith } from '../../src/shared/worksWith.ts'
import type { InstalledModule, Position } from '../../src/shared/whatsNew.ts'

/**
 * "What's new", the host's side: each installed module as the dialog lists it (`src/shared/whatsNew.ts`), read
 * from its copy, nothing asked of the network. `GET /host/whats-new` answers it.
 *
 * Nothing is kept: "What's new" used to remember what the person last acknowledged, and whether they wanted the
 * dialog after updates, in a row of `settings` in `frame.sqlite`. The person asked for the header's "What's new"
 * out, and with it went the news that row kept; `forgetWhatsNew` deletes the row on start, once and for all.
 */

const KEY = 'whats-new'

/** The row "What's new" kept, gone: nothing reads it any more. A missing table or row is nothing to do. */
export function forgetWhatsNew(db: Database): void {
  try {
    db.query('delete from settings where key = ?').run(KEY)
  } catch {
    /* No `settings` table yet: there is no row to forget. */
  }
}

/** Where an installed copy is, from what `readCheckout` found. */
export function positionOf(release: ModuleRelease | undefined, commit: string): Position {
  return { release: release?.installed ?? null, commit: release?.installed ? null : commit }
}

/** One installed module, as "What's new" needs it. `works` is read for its installed release. */
export async function installedModule(input: {
  id: string
  name: string
  release: ModuleRelease | undefined
  commit: string
  works(tags: readonly string[]): Promise<Record<string, WorksWith>>
}): Promise<InstalledModule> {
  const position = positionOf(input.release, input.commit)
  const works: Record<string, string> = {}
  if (position.release) {
    for (const [tag, one] of Object.entries(await input.works([position.release]).catch(() => ({}) as Record<string, WorksWith>))) works[tag] = worksWithSaid(one)
  }
  return {
    id: input.id,
    name: input.name,
    repo: input.release?.repo ?? null,
    follows: input.release?.follows ?? 'main',
    position,
    works,
  }
}
