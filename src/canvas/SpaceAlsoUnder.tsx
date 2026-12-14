import { useState, type ReactNode } from 'react'
import type { SpaceNode } from 'kehikot-module-protocol'

import { alsoUnderTargets } from '@/shared/spaceParents.ts'
import { keyOf, type LevelRow } from '@/shared/spaces.ts'
import type { SpaceEditAnswer, SpaceEditAsked } from './spaceEdits.ts'

/**
 * "Also show under…" in the space picker, on the space gone into (beside Move to…), and "Remove from here" on a space
 * listed in the space shown from its home elsewhere (protocol 2.159.0, #675). Each press is one edit through the one
 * writer, as `edit_space addParent` / `removeParent` do, with the same refusals said in the list. The list stays where
 * it is: listing a space somewhere else, or unlisting it here, moves nobody's view.
 */

export interface Listing {
  /** The row action for the space with this key: whether its parents to choose from are open, and the press that opens them. */
  action(key: string): { open: boolean; press(): void }
  /** The parents to choose from, under a row, while its are open. */
  targets(row: LevelRow): ReactNode
  /** "Remove from here": unlist `row` from the space shown, `at`. */
  unlist(row: LevelRow, at: readonly string[]): void
  close(): void
}

export function useListing(onEdit: ((edit: SpaceEditAsked) => Promise<SpaceEditAnswer>) | null, tree: readonly SpaceNode[], say: (line: string) => void): Listing {
  const [open, setOpen] = useState<string | null>(null)
  const edit = async (asked: SpaceEditAsked) => {
    if (!onEdit) return
    const answer = await onEdit(asked)
    if (answer.outcome !== 'changed' && answer.outcome !== 'unchanged') return say(answer.why)
    setOpen(null)
    say('')
  }
  return {
    action: (key) => ({ open: open === key, press: () => setOpen(open === key ? null : key) }),
    targets: (row) =>
      open === keyOf(row.ids) ? <AlsoUnderTargets tree={tree} ids={row.ids} name={row.name} onList={(parent) => void edit({ addParent: { path: row.ids, parent } })} /> : null,
    unlist: (row, at) => void edit({ removeParent: { path: row.ids, parent: [...at] } }),
    close: () => setOpen(null),
  }
}

/** The parents it may also be listed under, under the space gone into. */
function AlsoUnderTargets({ tree, ids, name, onList }: { tree: readonly SpaceNode[]; ids: readonly string[]; name: string; onList(parent: string[]): void }) {
  const targets = alsoUnderTargets(tree, ids)
  return (
    <div role="group" aria-label={`also show ${name} under`} data-space-also-targets className="max-h-40 overflow-auto py-0.5 pl-6">
      <p className="text-muted-foreground pb-0.5 text-[11px]">Also show {name} under…</p>
      {targets.length ? (
        targets.map((one) => (
          <button
            key={one.ids.join('/')}
            type="button"
            className="hover:bg-accent flex w-full min-w-0 items-center rounded-sm px-1 py-0.5 text-left text-xs"
            data-space-also-to={one.ids.join('/')}
            onClick={() => onList(one.ids)}
          >
            <span className="min-w-0 truncate">{one.names.join(' › ')}</span>
          </button>
        ))
      ) : (
        <p className="text-muted-foreground text-[11px]">There is no other space to show it under.</p>
      )}
    </div>
  )
}
