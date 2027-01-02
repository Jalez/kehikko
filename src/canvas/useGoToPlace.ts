import { useCallback, useRef, useState } from 'react'

import { planGo, type GoStep, type Here, type Target } from '@/host/goToPlace.ts'
import type { Entry } from '@/shared/inbox.ts'

/** What a move by `view.goto` answered: `moved`, or why it did not. */
export interface Moved {
  outcome: string
  why: string
}

export interface GoToPlaceDeps {
  /** Where the person is now. */
  here: Here
  /** What is known of a project: its kehikot (with the modules on them) and, when read, its epics. */
  targetOf(project: number): Target
  /** Open another project; the page calls `go` again for the entry once that project's epics are read. */
  switchProject(project: number, entry: Entry): void
  /** Open a kehikko of this project by its key, as its tab does. */
  openKehikko(key: string): void
  /** `view.goto`: the epic, its parts and (optionally) a kehikko, checked before anything changes. */
  /** `view.goto` within the project; Root is `space: []` with no epic. */
  goto(call: { epic: string | null; parts: string[]; kehikko?: string; space?: string[] }): Moved
  /** Light a module's container on the open kehikko; `later` when the screen is still changing. */
  highlight(module: string, later: boolean): void
  /**
   * The host has come to the place of `entry` and its module's container is
   * on the open kehikko: the module is told which item (`kehikot.opened`).
   * `later` as for `highlight`. Not called when the plan stopped short.
   */
  arrived?(entry: Entry, later: boolean, project: number, at: Here, stillThere: () => boolean): void
  /** What a module reacts to, by its manifest (`reacts`): where a tracker notice's ref can be picked. */
  reactsOf?(module: string): readonly string[] | undefined
  /** Pick refs as the open project's selection, after the move (`pick`). */
  pick?(refs: readonly string[]): void
  /** No kehikko takes the item's ref: show its page — a module that shows pages, or an offer (`outside`). */
  outside?(entry: Entry, project: number): void
  /**
   * The go is done moving, all the way or short of it (`note`): the page leaves its Go back mark.
   * `clearNote` takes the line away when the mark says it. Not called on the way to another project.
   */
  landed?(note: string | null, clearNote: () => void): void
}

/** A short line the page shows after a press; `n` makes the same words said twice a new line. */
export interface WentNote {
  text: string
  n: number
}

/**
 * Pressing an Inbox item (and Next, Alt+Shift+N): go to where it happened.
 * The decision is `planGo`; this carries it out with the page's own pickers'
 * functions and says, in `note`, where it stopped short.
 */
export function useGoToPlace(deps: GoToPlaceDeps) {
  const depsRef = useRef(deps)
  depsRef.current = deps
  const [note, setNote] = useState<WentNote | null>(null)
  const say = useCallback((text: string | null) => {
    setNote((was) => (text === null ? null : { text, n: (was?.n ?? 0) + 1 }))
  }, [])

  const go = useCallback(
    (entry: Entry, project: number) => {
      const d = depsRef.current
      const finish = (said: string | null) => {
        say(said)
        d.landed?.(said, () => say(null))
      }
      const plan = planGo(entry, d.here, d.targetOf(project), d.reactsOf)
      const first = plan.steps[0]
      if (first?.kind === 'project') {
        /* The rest is planned again on arrival, against what is read there. */
        say(null)
        d.switchProject(first.project, entry)
        return
      }
      const of = <K extends GoStep['kind']>(kind: K) =>
        plan.steps.find((step): step is Extract<GoStep, { kind: K }> => step.kind === kind)
      const kehikko = of('kehikko')
      const epic = of('epic')
      const lit = of('highlight')
      const pick = of('pick')
      const outside = of('outside')
      if (epic) {
        const moved = d.goto({ epic: epic.epic, parts: epic.parts, ...(epic.space ? { space: epic.space } : {}), ...(kehikko ? { kehikko: kehikko.key } : {}) })
        if (moved.outcome !== 'moved') {
          finish([plan.note, moved.why].filter(Boolean).join(' ') || 'This notice could not be gone to.')
          return
        }
      } else if (kehikko) {
        d.openKehikko(kehikko.key)
      }
      if (lit) {
        d.highlight(lit.module, Boolean(kehikko || epic))
        const key = kehikko?.key ?? d.here.kehikko
        const at: Here = epic
          ? { project, kehikko: key, epic: epic.epic, parts: epic.parts, space: epic.space, scope: epic.epic === null ? 'project' : 'epic' }
          : { ...d.here, kehikko: key }
        d.arrived?.(entry, Boolean(kehikko || epic), project, at, () => {
          const now = depsRef.current
          if (now.here.project !== project || now.here.kehikko !== key) return false
          const current = planGo(entry, now.here, now.targetOf(project), now.reactsOf)
          return current.steps.length === 1 && current.steps[0]?.kind === 'highlight'
        })
      }
      /* After the move: a different epic clears the selection, so the pick comes last. */
      if (pick) d.pick?.(pick.refs)
      if (outside) d.outside?.(entry, project)
      finish(plan.note)
    },
    [say],
  )

  const clearNote = useCallback(() => say(null), [say])
  return { go, note, say, clearNote }
}
