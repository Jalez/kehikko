import { Check, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { SpaceNode } from 'kehikot-module-protocol'

import { foldFinished, type FinishedSpace } from '@/shared/checkoutCare.ts'
import { keyOf } from '@/shared/spaces.ts'
import type { FinishDoor } from '@/host/finishClient.ts'

/**
 * Finish and Reopen in the space picker (`src/shared/checkoutCare.ts`): a finished space folds under "Finished" at
 * the list's foot, with what is under it and its conversations, and its folder is asked to go (the module that keeps
 * worktrees removes it when nothing would be lost). Reopen puts it back and makes its folder again. What was kept is
 * said under the list; everything else leaves the view at once.
 */

const NONE: ReadonlySet<string> = new Set()

export interface Finishing {
  /** The tree less the finished spaces, and the finished ones. */
  folded: { open: SpaceNode[]; finished: FinishedSpace[] }
  door: FinishDoor | null
  finish(ids: string[]): void
  reopen(ids: string[]): void
}

/** The finished spaces of the open project, read each time the list opens. With no door, or nothing editable, none. */
export function useFinishing(door: FinishDoor | null, editable: boolean, project: number | null, isOpen: boolean, tree: readonly SpaceNode[], say: (line: string) => void): Finishing {
  const usable = editable && project !== null ? door : null
  const [keys, setKeys] = useState<ReadonlySet<string>>(NONE)
  useEffect(() => {
    if (!isOpen || !usable || project === null) return
    let live = true
    void usable.finished(project).then((read) => {
      if (live) setKeys(new Set(read))
    })
    return () => {
      live = false
    }
  }, [isOpen, usable, project])
  const folded = useMemo(() => foldFinished(tree, usable ? keys : NONE), [tree, keys, usable])
  const without = (key: string) => (was: ReadonlySet<string>) => new Set([...was].filter((one) => one !== key))
  const finish = (ids: string[]) => {
    if (!usable || project === null) return
    setKeys((was) => new Set([...was, keyOf(ids)]))
    void usable.finish(project, ids).then((done) => {
      if (!done.ok) setKeys(without(keyOf(ids)))
      say(done.ok ? done.said.filter((line) => line.includes(' was kept: ')).join(' ') : done.why)
    })
  }
  const reopen = (ids: string[]) => {
    if (!usable || project === null) return
    setKeys(without(keyOf(ids)))
    void usable.reopen(project, ids).then((done) => say(done.ok ? done.said.filter((line) => !line.endsWith(' was made again.')).join(' ') : done.why))
  }
  return { folded, door: usable, finish, reopen }
}

/** A row's Finish: nothing where spaces cannot be finished. */
export function RowFinish({ finishing, ids, name }: { finishing: Finishing; ids: string[]; name: string }) {
  if (!finishing.door) return null
  return (
    <button type="button" tabIndex={-1} aria-label={`finish ${name}`} title="Finish: fold it away and remove its folder when nothing would be lost" data-space-finish onClick={() => finishing.finish(ids)}>
      <Check className="size-3" />
    </button>
  )
}

/** "Finished (n)" at the list's foot, folded until pressed: each finished space, a press to go there, and Reopen. */
export function FinishedFold({ finishing, pick }: { finishing: Finishing; pick(ids: string[]): void }) {
  const [open, setOpen] = useState(false)
  const { finished } = finishing.folded
  if (!finishing.door || !finished.length) return null
  return (
    <div className="mt-1" data-space-finished>
      <button
        type="button"
        aria-expanded={open}
        className="hover:bg-accent text-muted-foreground flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs"
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} Finished ({finished.length})
      </button>
      {open
        ? finished.map((one) => (
            <div key={keyOf(one.ids)} className="text-muted-foreground flex items-center gap-1 py-0.5 pr-1 pl-6 text-xs" data-space-finished-row={keyOf(one.ids)}>
              <button type="button" className="min-w-0 flex-1 truncate text-left" title={one.name} onClick={() => pick(one.ids)}>
                {one.name}
              </button>
              <button type="button" aria-label={`reopen ${one.name}`} title="Reopen: back in the list, its folder made again" data-space-reopen onClick={() => finishing.reopen(one.ids)}>
                <RotateCcw className="size-3" />
              </button>
            </div>
          ))
        : null}
    </div>
  )
}
