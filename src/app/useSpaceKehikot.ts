import { useEffect } from 'react'

import type { Canvas } from '@/shared/canvases.ts'
import { placeSpaceKey, rememberedIn, spaceKeyOf } from '@/shared/spaceKehikot.ts'
import type { Place } from '@/shared/jump.ts'
import { subjectOf, withEdit, type ProjectSubject, type SubjectEdit, type Subjects } from '@/shared/subject.ts'
import { loadSpaceKehikot, rememberSpaceKehikko, spaceKehikotNow } from '@/host/spaceKehikotStore.ts'

/**
 * The kehikko remembered for the space a subject stands in, among `canvases`; null when there is
 * none, or it is gone: then today's rule. See `shared/spaceKehikot.ts`.
 */
export function kehikkoForSpace(project: number, subject: Parameters<typeof spaceKeyOf>[0], canvases: readonly Canvas[]): Canvas | null {
  return rememberedIn(spaceKehikotNow(), project, spaceKeyOf(subject), canvases)
}

/**
 * The kehikko a person's own move to a space opens with it: the one remembered in the space the edit
 * stands the project in, when that is another space than now and the kehikko is still there. Null:
 * the kehikko stays.
 */
export function kehikkoForEdit(project: number, subjects: Subjects, edit: SubjectEdit, canvases: readonly Canvas[]): Canvas | null {
  const next = subjectOf(withEdit(subjects, project, edit), project)
  if (spaceKeyOf(next) === spaceKeyOf(subjectOf(subjects, project))) return null
  return kehikkoForSpace(project, next, canvases)
}

/** The same for a place a go is made to: the key of the kehikko remembered in its space, or null. */
export function kehikkoKeyForPlace(place: Pick<Place, 'project' | 'epic' | 'scope' | 'parts' | 'space' | 'spacePicked'>, canvases: readonly Canvas[]): string | null {
  return rememberedIn(spaceKehikotNow(), place.project, placeSpaceKey(place), canvases)?.key ?? null
}

/**
 * Keeps the memory: the kehikko shown in the space the project stands in, once the switch to it has
 * been shown (`shown`) — a place held out of sight for a moment on the way somewhere else is not one
 * the person looked at. And reads the memory again whenever this window comes back to the person, so
 * a choice made in another window is the one this one goes by next.
 */
export function useSpaceKehikot({
  projectId,
  about,
  open,
  shown,
}: {
  projectId: number | null
  about: Pick<ProjectSubject, 'epic' | 'scope' | 'parts' | 'space'>
  open: Pick<Canvas, 'project' | 'key'> | null
  shown: boolean
}): void {
  const space = spaceKeyOf(about)
  const key = open && projectId !== null && open.project === projectId ? (open.key ?? null) : null
  useEffect(() => {
    if (!shown || projectId === null || key === null) return
    rememberSpaceKehikko(projectId, space, key)
  }, [shown, projectId, space, key])

  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') void loadSpaceKehikot()
    }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
}
