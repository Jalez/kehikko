import { useEffect, useRef } from 'react'

import type { Canvas } from '../shared/canvases.ts'
import { visitFor, type Here } from '../shared/pickerOrder.ts'
import { heldSpaceOf } from '../shared/spaces.ts'
import type { ProjectSubject } from '../shared/subject.ts'
import { noteVisit } from '../host/pickerStore.ts'

/**
 * The pickers' "Recent": every place the page arrives at is a visit to its
 * project, its epic and its kehikko, whichever way it was reached — a picker,
 * a pinned place, Inbox Open, an agent's jump, Go back, a jump into another
 * project all end in the screen showing a different place, and this is asked
 * of that (`visitFor`, `shared/pickerOrder.ts`). The host stamps and keeps it
 * (`server/projects/pickerOrder.ts`). A kehikko of another project, which shows for a
 * moment while a switch settles, is not this project's visit.
 */
export function useVisits(projectId: number | null, about: ProjectSubject, open: Pick<Canvas, 'project' | 'key'> | null): void {
  const visitedHere: Here | null =
    projectId === null
      ? null
      : {
          project: projectId,
          epic: about.scope === 'project' ? null : about.epic,
          kehikko: open && open.project === projectId ? (open.key ?? null) : null,
          /* The space stood in, as a path: a part picked alone is the child space it became. */
          space: about.scope === 'project' ? null : (heldSpaceOf(about)?.ids ?? null),
        }
  const visitedSpace = visitedHere?.space?.join('/') ?? ''
  const visitedBefore = useRef<Here | null>(null)
  useEffect(() => {
    const visit = visitFor(visitedBefore.current, visitedHere)
    visitedBefore.current = visitedHere
    if (visit) noteVisit(visit)
  }, [visitedHere?.project, visitedHere?.epic, visitedHere?.kehikko, visitedSpace])
}
