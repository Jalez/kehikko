import { startTransition, useCallback, useEffect, useRef } from 'react'

import type { Canvas } from '@/shared/canvases.ts'
import { kehikkoOfSpace, placeSpaceKey, spaceKeyOf } from '@/shared/spaceKehikot.ts'
import type { Place } from '@/shared/jump.ts'
import { placeOf, type PinnedPlace } from '@/shared/pinnedPlaces.ts'
import type { RowKehikko } from '@/canvas/KehikkoMark.tsx'
import { subjectOf, withEdit, type ProjectSubject, type SubjectEdit, type Subjects } from '@/shared/subject.ts'
import { loadSpaceKehikot, rememberSpaceKehikko, spaceKehikotNow } from '@/host/spaceKehikotStore.ts'
import { openSpaceSettings } from '@/host/openSettings.ts'
import { chooseOpen } from '@/host/canvasesClient.ts'

/**
 * The kehikko of the space a subject stands in, among `canvases` (`kehikkoOfSpace`: its own, else the nearest
 * space above it with one); null when none has one: the kehikko stays. See `shared/spaceKehikot.ts`.
 */
export function kehikkoForSpace(project: number, subject: Parameters<typeof spaceKeyOf>[0], canvases: readonly Canvas[]): Canvas | null {
  return kehikkoOfSpace(spaceKehikotNow(), project, spaceKeyOf(subject), canvases)
}

/**
 * The kehikko a person's own move to a space opens with it: that space's kehikko, when it is another space
 * than now. Null: the kehikko stays.
 */
export function kehikkoForEdit(project: number, subjects: Subjects, edit: SubjectEdit, canvases: readonly Canvas[]): Canvas | null {
  const next = subjectOf(withEdit(subjects, project, edit), project)
  if (spaceKeyOf(next) === spaceKeyOf(subjectOf(subjects, project))) return null
  return kehikkoForSpace(project, next, canvases)
}

/**
 * The kehikko each space of a project uses (by space key; the root space is ''), as the space picker's rows mark it:
 * the space's own, and whether it is the one on screen (`KehikkoMark.tsx`). Read as the list draws; null where no
 * project is open.
 */
export function kehikkoNamesIn(project: number | null, canvases: readonly Canvas[], open: Canvas | null): ((space: string) => RowKehikko | null) | null {
  if (project === null) return null
  return (space) => {
    const found = kehikkoOfSpace(spaceKehikotNow(), project, space, canvases)
    return found ? { name: found.name, own: true, current: found.id === open?.id } : null
  }
}

// Resolve the same inherited layout that the picker shows without making a visit.
export function pickerLayouts(project: { id: number; missing?: boolean } | null, here: readonly Canvas[], open: Canvas | null) {
  return {
    kehikkoOf: kehikkoNamesIn(project?.id ?? null, here, open),
    kehikot: kehikkoChoices(here),
    onSpaceSettings: project && !project.missing ? (path: string[]) => {
      const layout = kehikkoOfSpace(spaceKehikotNow(), project.id, path.join('/'), here) ?? open
      if (layout?.project === project.id) openSpaceSettings({ project: project.id, layout: layout.id, path })
    } : undefined,
  }
}

/**
 * What the bar's kehikko marks read (`KehikkoMark.tsx`): the key of the kehikko a pin's space uses now — a pin onto it
 * is drawn as that space's own — and the key of the kehikko on screen, marked apart from that border.
 */
export function pinKehikot(canvases: readonly Canvas[], open: Canvas | null): { spaceKehikko(pin: PinnedPlace): string | null; kehikkoHere: string | null } {
  return { spaceKehikko: (pin) => kehikkoKeyForPlace(placeOf(pin.target), canvases), kehikkoHere: open?.key ?? null }
}

/** The same for a place a go is made to: the key of its space's kehikko, or null. */
export function kehikkoKeyForPlace(place: Pick<Place, 'project' | 'epic' | 'scope' | 'parts' | 'space' | 'spacePicked'>, canvases: readonly Canvas[]): string | null {
  return kehikkoOfSpace(spaceKehikotNow(), place.project, placeSpaceKey(place), canvases)?.key ?? null
}

/** The project's kehikot a new space's kehikko may be chosen from (the space picker's), by key and name. */
export function kehikkoChoices(canvases: readonly Canvas[]): { key: string; name: string }[] {
  return canvases.flatMap((one) => (one.key ? [{ key: one.key, name: one.name }] : []))
}

/** A place to go to with its kehikko filled from its space's when it names none (and there is one). */
export function withSpaceKehikko(place: Place, canvases: readonly Canvas[]): Place {
  return place.kehikko === null ? { ...place, kehikko: kehikkoKeyForPlace(place, canvases) } : place
}

/**
 * The first kehikko of a load: the kehikko of the space the project stands in, else the browser's within the
 * project (`chooseOpen`), else its first.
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
 * No kehikko for the space or above it: the kehikko stays.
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
      /* A transition: the press paints at once (the list closes), and the switch is drawn right after it. */
      startTransition(() => {
        if (there) setOpenId(there.id)
        changeSubject(edit)
      })
    },
    [projectId, changeSubject],
  )
  const kehikkoFor = useCallback(
    (project: number) => kehikkoForSpace(project, subjectOf(subjectsRef.current, project), canvasesRef.current)?.id ?? null,
    [],
  )
  /* The footer reel's switch, as a transition too: the press paints at once, the kehikko is drawn right after it. */
  const openKehikko = useCallback((id: number) => startTransition(() => setOpenId(id)), [setOpenId])
  return { toSpace, kehikkoFor, openKehikko }
}

/** Whether showing kehikko `key` in a space makes it the space's own: it is not the kehikko the space uses now. */
export function swapsSpace(project: number, space: string, key: string, canvases: readonly Canvas[]): boolean {
  return kehikkoOfSpace(spaceKehikotNow(), project, space, canvases)?.key !== key
}

/**
 * Keeps each space's kehikko: the kehikko shown in the space the project stands in, once the switch to it
 * has been shown (`shown`) — a place held out of sight for a moment on the way somewhere else is not one the
 * person looked at — when it is not the one the space already uses (`kehikkoOfSpace`). So a swap (the
 * header, or a jump, pin or Inbox item the person took that names another kehikko) becomes the space's, and
 * a space that only uses the kehikko of a space above it is not given a row of its own by being looked at.
 * And reads them again whenever this window comes back to the person, so a choice made in another window is
 * the one this one goes by next.
 */
export function useSpaceKehikot({
  projectId,
  about,
  open,
  shown,
  canvasesRef,
}: {
  projectId: number | null
  about: Pick<ProjectSubject, 'epic' | 'scope' | 'parts' | 'space'>
  open: Pick<Canvas, 'project' | 'key'> | null
  shown: boolean
  /** The kehikot this page has, to tell which one the space already uses. Read when the switch is shown. */
  canvasesRef: { readonly current: readonly Canvas[] }
}): void {
  const space = spaceKeyOf(about)
  const key = open && projectId !== null && open.project === projectId ? (open.key ?? null) : null
  useEffect(() => {
    if (!shown || projectId === null || key === null) return
    if (!swapsSpace(projectId, space, key, canvasesRef.current)) return
    rememberSpaceKehikko(projectId, space, key)
  }, [shown, projectId, space, key]) // eslint-disable-line react-hooks/exhaustive-deps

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
