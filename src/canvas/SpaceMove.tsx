import { useState, type ReactNode } from 'react'
import type { SpaceNode } from 'kehikot-module-protocol'

import { moveTargets } from '@/shared/spaceLifecycle.ts'
import { keyOf, ROOT_SPACE_NAME, type LevelRow } from '@/shared/spaces.ts'
import type { SpaceEditAnswer, SpaceEditAsked } from './spaceEdits.ts'
import { useListing } from './SpaceAlsoUnder.tsx'

/**
 * "Move to…" in the space picker, on the space gone into (beside Finish space and Delete space…): Root and every space
 * not inside it, each a press that moves it there through the one writer, as `edit_space move` does, with the same
 * refusals. The list then stays on the moved space where it now is; what the project stands on follows only when it
 * was in it (the server's `followSubjects`), so nothing moves the view unasked.
 */

export interface Moving {
  /**
   * The row actions for the space with this key: Move to… (`move`) and Also show under… (`also`, `SpaceAlsoUnder.tsx`),
   * each whether its list is open and the press that opens it.
   */
  actions(key: string): { move: { open: boolean; press(): void }; also: { open: boolean; press(): void } }
  /** The destinations, or the parents to choose, under a row, while its are open. */
  targets(row: LevelRow): ReactNode
  /** "Remove from here" (#675) for a space listed in the space shown, `at`, from its home elsewhere; nothing for one at its home. */
  listed(row: LevelRow, at: readonly string[]): { unlist?: () => void }
  close(): void
}

export function useMoving(
  onEdit: ((edit: SpaceEditAsked) => Promise<SpaceEditAnswer>) | null,
  tree: readonly SpaceNode[],
  say: (line: string) => void,
  stayOn: (path: string[]) => void,
): Moving {
  const [open, setOpen] = useState<string | null>(null)
  const listing = useListing(onEdit, tree, say)
  const moveTo = async (ids: string[], parent: string[]) => {
    if (!onEdit) return
    const answer = await onEdit({ move: { path: ids, parent } })
    if (answer.outcome !== 'changed') return say(answer.why)
    setOpen(null)
    say('')
    if (answer.path) stayOn(answer.path)
  }
  return {
    /* One list open at a time: opening one closes the other. */
    actions: (key) => ({
      move: {
        open: open === key,
        press: () => {
          listing.close()
          setOpen(open === key ? null : key)
        },
      },
      also: {
        open: listing.action(key).open,
        press: () => {
          setOpen(null)
          listing.action(key).press()
        },
      },
    }),
    targets: (row) => (
      <>
        {open === keyOf(row.ids) ? <MoveTargets tree={tree} ids={row.ids} name={row.name} onMove={(parent) => void moveTo(row.ids, parent)} /> : null}
        {listing.targets(row)}
      </>
    ),
    listed: (row, at) => (row.home ? { unlist: () => listing.unlist(row, at) } : {}),
    close: () => {
      setOpen(null)
      listing.close()
    },
  }
}

/** The destinations, under the space gone into. */
function MoveTargets({ tree, ids, name, onMove }: { tree: readonly SpaceNode[]; ids: readonly string[]; name: string; onMove(parent: string[]): void }) {
  const targets = moveTargets(tree, ids)
  return (
    <div role="group" aria-label={`move ${name} to`} data-space-move-targets className="max-h-40 overflow-auto py-0.5 pl-6">
      <p className="text-muted-foreground pb-0.5 text-[11px]">Move {name} to…</p>
      {targets.length ? (
        targets.map((one) => (
          <button
            key={one.ids.join('/') || '(root)'}
            type="button"
            className="hover:bg-accent flex w-full min-w-0 items-center rounded-sm px-1 py-0.5 text-left text-xs"
            data-space-move-to={one.ids.join('/')}
            onClick={() => onMove(one.ids)}
          >
            <span className="min-w-0 truncate">{one.ids.length ? one.names.join(' › ') : ROOT_SPACE_NAME}</span>
          </button>
        ))
      ) : (
        <p className="text-muted-foreground text-[11px]">There is nowhere else to move it.</p>
      )}
    </div>
  )
}
