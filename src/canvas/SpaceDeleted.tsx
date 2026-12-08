import { ChevronDown, ChevronRight, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { SpaceNode } from 'kehikot-module-protocol'

import { keyOf } from '@/shared/spaces.ts'
import type { DeletedSpace, SpaceLifeDoor } from '@/host/spaceLifeClient.ts'

/**
 * "Deleted" in the space picker, beside "Finished" (`server/projects/spaceLifecycle.ts`): a space deleted with "Delete
 * space…" is only marked, and folds here with everything filed under it kept. Restore is one press (back where it was,
 * or under Root when the space it was in is gone). "Delete permanently…" is two: the first says what goes for good and
 * which modules keep their own files, the second deletes it. What is done leaves the list at once.
 */

export interface Deleting {
  door: SpaceLifeDoor | null
  deleted: DeletedSpace[]
  /** The key of the one whose Delete permanently… was pressed once, and what that would take. */
  arming: { key: string; why: string } | null
  restore(path: string[]): void
  purge(path: string[]): void
}

const NONE: DeletedSpace[] = []

/** The deleted spaces of the open project, read when the list opens and whenever the tree changes. With no door, or nothing editable, none. */
export function useDeleting(door: SpaceLifeDoor | null, editable: boolean, project: number | null, isOpen: boolean, tree: readonly SpaceNode[], say: (line: string) => void): Deleting {
  const usable = editable && project !== null ? door : null
  const [deleted, setDeleted] = useState<DeletedSpace[]>(NONE)
  const [arming, setArming] = useState<{ key: string; why: string } | null>(null)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    if (!isOpen || !usable || project === null) return
    let live = true
    void usable.deleted(project).then((read) => {
      if (live) setDeleted(read)
    })
    return () => {
      live = false
    }
  }, [isOpen, usable, project, tree, reads])
  useEffect(() => {
    if (!isOpen) setArming(null)
  }, [isOpen])
  const gone = (key: string) => setDeleted((was) => was.filter((one) => keyOf(one.path) !== key))
  const restore = (path: string[]) => {
    if (!usable || project === null) return
    gone(keyOf(path))
    void usable.restore(project, path).then((done) => {
      if (!done.ok) say(done.why)
      setReads((n) => n + 1)
    })
  }
  const purge = (path: string[]) => {
    if (!usable || project === null) return
    const key = keyOf(path)
    if (arming?.key !== key) {
      void usable.purgePreview(project, path).then((why) => setArming({ key, why: why ?? 'Press again to delete it permanently.' }))
      return
    }
    setArming(null)
    gone(key)
    void usable.purge(project, path).then((done) => {
      if (!done.ok) say(done.why)
      setReads((n) => n + 1)
    })
  }
  return { door: usable, deleted: usable ? deleted : NONE, arming, restore, purge }
}

/** "Deleted (n)" at the list's foot, folded until pressed: each deleted space, Restore, and Delete permanently…. */
export function DeletedFold({ deleting }: { deleting: Deleting }) {
  const [open, setOpen] = useState(false)
  const { deleted, arming } = deleting
  if (!deleting.door || !deleted.length) return null
  return (
    <div className="mt-1" data-space-deleted>
      <button
        type="button"
        aria-expanded={open}
        className="hover:bg-accent text-muted-foreground flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs"
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} Deleted ({deleted.length})
      </button>
      {open
        ? deleted.map((one) => {
            const key = keyOf(one.path)
            const armed = arming?.key === key
            return (
              <div key={key} data-space-deleted-row={key}>
                <div className="text-muted-foreground flex items-center gap-1 py-0.5 pr-1 pl-6 text-xs">
                  <span className="min-w-0 flex-1 truncate" title={one.under ? `${one.name}, with ${one.under} space${one.under === 1 ? '' : 's'} under it` : one.name}>
                    {one.name}
                  </span>
                  <button
                    type="button"
                    aria-label={`restore ${one.name}`}
                    title={one.parentGone ? 'Restore: back under Root, as the space it was in is gone' : 'Restore: back where it was'}
                    data-space-restore
                    onClick={() => deleting.restore(one.path)}
                  >
                    <RotateCcw className="size-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={armed ? `really delete ${one.name} permanently` : `delete ${one.name} permanently`}
                    title={armed ? 'Press again to delete it permanently' : 'Delete permanently…'}
                    className={armed ? 'text-destructive' : ''}
                    data-space-purge
                    onClick={() => deleting.purge(one.path)}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </div>
                {armed ? <p className="text-muted-foreground px-6 pb-1 text-[11px]" data-space-purge-why>{arming!.why}</p> : null}
              </div>
            )
          })
        : null}
    </div>
  )
}
