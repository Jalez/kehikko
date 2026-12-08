import { useCallback, useEffect, useRef } from 'react'

import type { Canvas } from '@/shared/canvases.ts'
import { placeSpaceKey, rememberedIn, spaceKeyOf } from '@/shared/spaceKehikot.ts'
import type { Place } from '@/shared/jump.ts'
import { subjectOf, withEdit, type ProjectSubject, type SubjectEdit, type Subjects } from '@/shared/subject.ts'
import { loadSpaceKehikot, rememberSpaceKehikko, spaceKehikotNow } from '@/host/spaceKehikotStore.ts'
import { chooseOpen } from '@/host/canvasesClient.ts'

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

/**
 * The name of the kehikko in use in each space of a project (by space key; the root space is ''), for the space
 * picker's rows: read from the memory as the list draws. Null where no project is open.
 */
export function kehikkoNamesIn(project: number | null, canvases: readonly Canvas[]): ((space: string) => string | null) | null {
  if (project === null) return null
  return (space) => rememberedIn(spaceKehikotNow(), project, space, canvases)?.name ?? null
}

/** The same for a place a go is made to: the key of the kehikko remembered in its space, or null. */
export function kehikkoKeyForPlace(place: Pick<Place, 'project' | 'epic' | 'scope' | 'parts' | 'space' | 'spacePicked'>, canvases: readonly Canvas[]): string | null {
  return rememberedIn(spaceKehikotNow(), place.project, placeSpaceKey(place), canvases)?.key ?? null
}

/** A place to go to with its kehikko filled from its space's memory when it names none (and there is one). */
export function withSpaceKehikko(place: Place, canvases: readonly Canvas[]): Place {
  return place.kehikko === null ? { ...place, kehikko: kehikkoKeyForPlace(place, canvases) } : place
}

/**
 * The first kehikko of a load: the one last looked at in the space the project stands in, else the
 * browser's within the project (`chooseOpen`), else its first.
 */
export function firstOpen(canvases: readonly Canvas[], subjects: Subjects, remembered: number | null, project: number | null): number | null {
  const spaces = project === null ? null : kehikkoForSpace(project, subjectOf(subjects, project), canvases)
  return spaces?.id ?? chooseOpen(canvases, remembered, project)
}

/**
 * The person's own moves to a space, as `App.tsx` hands them to its pickers (`toSpace`), and the
 * kehikko a switch into a project opens (`kehikkoFor`, for `useProjectActions`). `toSpace` opens the
 * space's kehikko in the same breath as the space: one switch. `setOpenId` goes first, so the still
 * copy is of what was on screen; the space's own `leaving` is then the same switch, still preparing.
 * No memory, or its kehikko gone: the kehikko stays, as it always did.
 */
export function useSpaceMoves({
  projectId,
  subjects,
  canvasesRef,
  setOpenId,
  changeSubject,
}: {
  projectId: number | null
  subjects: Subjects
  canvasesRef: { readonly current: readonly Canvas[] }
  setOpenId: (next: number | null) => void
  changeSubject: (edit: SubjectEdit) => void
}) {
  const subjectsRef = useRef(subjects)
  subjectsRef.current = subjects
  const toSpace = useCallback(
    (edit: SubjectEdit) => {
      const there = projectId === null ? null : kehikkoForEdit(projectId, subjectsRef.current, edit, canvasesRef.current)
      if (there) setOpenId(there.id)
      changeSubject(edit)
    },
    [projectId, changeSubject],
  )
  const kehikkoFor = useCallback(
    (project: number) => kehikkoForSpace(project, subjectOf(subjectsRef.current, project), canvasesRef.current)?.id ?? null,
    [],
  )
  return { toSpace, kehikkoFor }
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
