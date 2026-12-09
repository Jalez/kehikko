import { ChevronDown, ChevronRight, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { spaceUnder, type SpaceNode } from 'kehikot-module-protocol'

import { foldFinished, type FinishedSpace } from '@/shared/checkoutCare.ts'
import { keyOf } from '@/shared/spaces.ts'
import type { FinishDoor } from '@/host/finishClient.ts'
import type { DeletedSpace, SpaceLifeDoor } from '@/host/spaceLifeClient.ts'
import { MenuRow } from './MenuRow.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * What was set aside in the space picker: the spaces finished and the spaces deleted, in ONE fold at the list's foot,
 * per space — the space the list shows lists what was set aside under it, at any depth, and Root lists all of it
 * (`spaceUnder`, the protocol's one rule for a space's subtree). Each is drawn with the row every list of the bar
 * draws (`MenuRow`).
 *
 *  - Finish space (`src/shared/checkoutCare.ts`): the space folds away with what is under it and its conversations,
 *    and its folder is asked to go (the module that keeps worktrees removes it when nothing would be lost). Reopen
 *    puts it back and makes its folder again; a press on its name goes there. What was kept is said under the list.
 *  - Delete space… (`server/projects/spaceLifecycle.ts`): the space is only marked, with everything filed under it
 *    kept. Restore is one press (back where it was, or under Root when the space it was in is gone). "Delete
 *    permanently…" is two: the first says what goes for good and which modules keep their own files, the second
 *    deletes it.
 *
 * What is done leaves the list at once.
 */

export interface SetAsideSpace {
  how: 'finished' | 'deleted'
  path: string[]
  name: string
  /** Said on hover. */
  title: string
  /** A deleted one's Restore, in words: where it goes back to. */
  back?: string
}

export interface SetAside {
  /** The tree less the finished spaces. */
  open: SpaceNode[]
  /** Whether Finish space is offered (there is a door, and the spaces may be edited). */
  canFinish: boolean
  /** Everything set aside in the project, finished first, in tree order. */
  spaces: SetAsideSpace[]
  /** The key of the one whose Delete permanently… was pressed once, and what that would take. */
  arming: { key: string; why: string } | null
  finish(path: string[]): void
  reopen(path: string[]): void
  restore(path: string[]): void
  purge(path: string[]): void
}

const NO_KEYS: ReadonlySet<string> = new Set()
const NO_DELETED: DeletedSpace[] = []

const finishedRow = (one: FinishedSpace): SetAsideSpace => ({ how: 'finished', path: one.ids, name: one.name, title: one.name })
const deletedRow = (one: DeletedSpace): SetAsideSpace => ({
  how: 'deleted',
  path: one.path,
  name: one.name,
  title: one.under ? `${one.name}, with ${one.under} space${one.under === 1 ? '' : 's'} under it` : one.name,
  back: one.parentGone ? 'Back under Root, as the space it was in is gone.' : 'Back where it was.',
})

/**
 * The open project's finished and deleted spaces, read each time the list opens (the deleted ones whenever the tree
 * changes too). With no door, or nothing editable, none of that kind.
 */
export function useSetAside(
  doors: { finishing: FinishDoor | null; deleting: SpaceLifeDoor | null },
  editable: boolean,
  project: number | null,
  isOpen: boolean,
  tree: readonly SpaceNode[],
  say: (line: string) => void,
): SetAside {
  const finishing = editable && project !== null ? doors.finishing : null
  const deleting = editable && project !== null ? doors.deleting : null
  const [finished, setFinished] = useState<ReadonlySet<string>>(NO_KEYS)
  const [deleted, setDeleted] = useState<DeletedSpace[]>(NO_DELETED)
  const [arming, setArming] = useState<{ key: string; why: string } | null>(null)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    if (!isOpen || !finishing || project === null) return
    let live = true
    void finishing.finished(project).then((read) => {
      if (live) setFinished(new Set(read))
    })
    return () => {
      live = false
    }
  }, [isOpen, finishing, project])
  useEffect(() => {
    if (!isOpen || !deleting || project === null) return
    let live = true
    void deleting.deleted(project).then((read) => {
      if (live) setDeleted(read)
    })
    return () => {
      live = false
    }
  }, [isOpen, deleting, project, tree, reads])
  useEffect(() => {
    if (!isOpen) setArming(null)
  }, [isOpen])
  const folded = useMemo(() => foldFinished(tree, finishing ? finished : NO_KEYS), [tree, finished, finishing])
  const spaces = useMemo(() => [...folded.finished.map(finishedRow), ...(deleting ? deleted : NO_DELETED).map(deletedRow)], [folded, deleted, deleting])

  const unfinished = (key: string) => (was: ReadonlySet<string>) => new Set([...was].filter((one) => one !== key))
  const gone = (key: string) => setDeleted((was) => was.filter((one) => keyOf(one.path) !== key))
  return {
    open: folded.open,
    canFinish: finishing !== null,
    spaces,
    arming,
    finish: (path) => {
      if (!finishing || project === null) return
      const key = keyOf(path)
      setFinished((was) => new Set([...was, key]))
      void finishing.finish(project, path).then((done) => {
        if (!done.ok) setFinished(unfinished(key))
        say(done.ok ? done.said.filter((line) => line.includes(' was kept: ')).join(' ') : done.why)
      })
    },
    reopen: (path) => {
      if (!finishing || project === null) return
      setFinished(unfinished(keyOf(path)))
      void finishing.reopen(project, path).then((done) => say(done.ok ? done.said.filter((line) => !line.endsWith(' was made again.')).join(' ') : done.why))
    },
    restore: (path) => {
      if (!deleting || project === null) return
      gone(keyOf(path))
      void deleting.restore(project, path).then((done) => {
        if (!done.ok) say(done.why)
        setReads((n) => n + 1)
      })
    },
    purge: (path) => {
      if (!deleting || project === null) return
      const key = keyOf(path)
      if (arming?.key !== key) {
        void deleting.purgePreview(project, path).then((why) => setArming({ key, why: why ?? 'Press again to delete it permanently.' }))
        return
      }
      setArming(null)
      gone(key)
      void deleting.purge(project, path).then((done) => {
        if (!done.ok) say(done.why)
        setReads((n) => n + 1)
      })
    },
  }
}

/**
 * "Set aside (n)" at the list's foot, folded until pressed: what was set aside under the space shown (`level`; Root,
 * the empty path, is everything), each with Reopen or Restore, and a deleted one's Delete permanently….
 */
export function SetAsideFold({ setAside, level, pick }: { setAside: SetAside; level: readonly string[]; pick(path: string[]): void }) {
  const [open, setOpen] = useState(false)
  const here = setAside.spaces.filter((one) => spaceUnder(level, one.path))
  if (!here.length) return null
  return (
    <div className="mt-1" data-space-set-aside>
      <button
        type="button"
        aria-expanded={open}
        className="hover:bg-accent text-muted-foreground flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs"
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} Set aside ({here.length})
      </button>
      {open
        ? here.map((one) => {
            const key = keyOf(one.path)
            const armed = one.how === 'deleted' && setAside.arming?.key === key
            return (
              <div key={`${one.how}:${key}`} className="pl-4">
                <MenuRow
                  kind="list"
                  current={false}
                  name={one.name}
                  said={one.title}
                  marks={<span className="text-muted-foreground shrink-0 text-[11px] font-normal">{one.how}</span>}
                  actions={
                    one.how === 'finished' ? (
                      <IconButton look="bare" label={`reopen ${one.name}`} about="Back in the list, its folder made again." data-space-reopen onClick={() => setAside.reopen(one.path)}>
                        <RotateCcw className="size-3" />
                      </IconButton>
                    ) : (
                      <>
                        <IconButton look="bare" label={`restore ${one.name}`} about={one.back} data-space-restore onClick={() => setAside.restore(one.path)}>
                          <RotateCcw className="size-3" />
                        </IconButton>
                        <IconButton
                          look="bare"
                          label={armed ? `really delete ${one.name} permanently` : `delete ${one.name} permanently`}
                          about={armed ? 'Press again to delete it permanently.' : undefined}
                          className={armed ? 'text-destructive' : ''}
                          data-space-purge
                          onClick={() => setAside.purge(one.path)}
                        >
                          <Trash2 className="size-3" />
                        </IconButton>
                      </>
                    )
                  }
                  pinned={armed}
                  onPick={one.how === 'finished' ? () => pick(one.path) : undefined}
                  attrs={{ 'data-space-set-aside-row': key, 'data-set-aside': one.how }}
                />
                {armed ? (
                  <p className="text-muted-foreground px-6 pb-1 text-[11px]" data-space-purge-why>
                    {setAside.arming!.why}
                  </p>
                ) : null}
              </div>
            )
          })
        : null}
    </div>
  )
}
