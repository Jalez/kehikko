import { useEffect, type MutableRefObject } from 'react'
import { navigatesOf, type ShowingManifest } from 'kehikot-module-protocol'

import type { CanvasControls, GotoAnswer, HereCall } from '../host/ask.ts'
import type { Presence } from '../host/registry.ts'
import type { Canvas } from '../shared/canvases.ts'
import { ARRIVAL_WAIT_MS, NAVIGATE_SAYS, planJump } from '../shared/navigate.ts'
import type { Epics as HeldEpics, Project } from '../shared/projects.ts'
import type { useCanvasControls } from './useCanvasControls.ts'

export interface GotoDeps {
  gotoRef: MutableRefObject<CanvasControls['goto']>
  gotoHereRef: MutableRefObject<(call: HereCall, from?: string) => GotoAnswer>
  /** The `view.goto` waiting for the project it switched to, from `useCanvasControls`. */
  jumping: ReturnType<typeof useCanvasControls>['jumping']
  epic: string | null
  byIdRef: MutableRefObject<ReadonlyMap<string, Presence>>
  projects: readonly Project[]
  projectId: number | null
  open: Pick<Canvas, 'placements'> | null
  agentPressedAt: MutableRefObject<Map<string, number>>
  gotoHere: (call: HereCall, from?: string) => GotoAnswer
  onProject: (id: number) => void
  held: HeldEpics | null
}

/**
 * `view.goto`, as a module asks it (protocol 2.28.0 adds `project` and
 * `show`; `shared/navigate.ts` holds every rule). Another project is switched
 * to as the person's own switch does (`onProject`, the calm switch), and the
 * rest of the call is gone to there once its epics are read; the answer waits
 * for that.
 */
export function useGoto({ gotoRef, gotoHereRef, jumping, epic, byIdRef, projects, projectId, open, agentPressedAt, gotoHere, onProject, held }: GotoDeps): void {
  gotoRef.current = (call, from) => {
    const decline = (why: string): GotoAnswer => ({ outcome: 'declined', epic, why })
    const presence = from ? byIdRef.current.get(from) : undefined
    const plan = planJump(call, {
      name: presence?.name ?? presence?.module?.name ?? from ?? 'This module',
      navigates: navigatesOf(presence?.module as ShowingManifest | undefined),
      projects,
      open: projectId,
      press: {
        onScreen: from !== undefined && (open?.placements ?? []).some((placement) => placement.i === from),
        focused: document.visibilityState === 'visible' && document.hasFocus(),
        agentPressedAt: from ? (agentPressedAt.current.get(from) ?? null) : null,
        now: Date.now(),
      },
    })
    if (plan.kind === 'decline') return decline(plan.why)
    if (plan.kind === 'here') return gotoHere(plan.call, from)
    const { project: target, call: rest } = plan
    return new Promise<GotoAnswer>((resolve) => {
      jumping.current?.resolve(decline(NAVIGATE_SAYS.notArrived(target.name)))
      const timer = window.setTimeout(() => {
        if (jumping.current?.timer !== timer) return
        jumping.current = null
        resolve({ outcome: 'declined', epic: null, why: NAVIGATE_SAYS.notArrived(target.name) })
      }, ARRIVAL_WAIT_MS)
      jumping.current = { project: target.id, call: rest, from, cleared: false, timer, resolve }
      onProject(target.id)
    })
  }

  /* A module's `view.goto` into another project, gone to once that project's
     epics are read there — `goElsewhere`'s rule. */
  useEffect(() => {
    const pending = jumping.current
    if (!pending || pending.project !== projectId) return
    if (held === null) {
      pending.cleared = true
      return
    }
    if (!pending.cleared) return
    jumping.current = null
    window.clearTimeout(pending.timer)
    pending.resolve(gotoHereRef.current(pending.call, pending.from))
  }, [projectId, held])
}
