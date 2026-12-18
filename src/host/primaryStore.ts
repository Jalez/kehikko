import { useEffect, useSyncExternalStore } from 'react'

import { fetchKehikkoSettings, onKehikkoSettingsChanged, postKehikkoSettings } from './kehikkoSettingsClient.ts'
import type { KehikkoSettingsAnswer } from '../shared/kehikkoSettings.ts'

/**
 * A kehikko's agents and its primary, read ONCE for the page and shared by everything that shows it: the kehikko menu
 * (`useOpenPrimary` in `Canvases.tsx`) and the crown in each container's header (`PrimaryCrown.tsx`). The reading is
 * `fetchKehikkoSettings` (`kehikko_settings` in `frame.sqlite`, per project and kehikko key); there is no second one.
 *
 * It is read again when the kehikko is opened, when what is placed on it changes (`placed`, said by the kehikko menu,
 * which knows the placements), and set at once from the answer when its settings change on this page — so the crown
 * moves the moment a press makes another agent primary, with no reload. A read that fails keeps what was known.
 */

interface Entry {
  answer: KehikkoSettingsAnswer | null
  /** What was placed on the kehikko when it was last read; a new value reads it again. */
  placed: string | null
  reading: AbortController | null
}

const entries = new Map<number, Entry>()
const listeners = new Set<() => void>()

function tell(): void {
  for (const listener of listeners) listener()
}

function entryOf(kehikko: number): Entry {
  let entry = entries.get(kehikko)
  if (!entry) {
    entry = { answer: null, placed: null, reading: null }
    entries.set(kehikko, entry)
  }
  return entry
}

function read(kehikko: number): void {
  const entry = entryOf(kehikko)
  entry.reading?.abort()
  const stop = new AbortController()
  entry.reading = stop
  fetchKehikkoSettings(kehikko, stop.signal).then(
    (answer) => {
      if (entry.reading !== stop) return
      entry.reading = null
      entry.answer = answer
      tell()
    },
    () => {
      if (entry.reading === stop) entry.reading = null
    },
  )
}

/**
 * Make sure the kehikko has been read: once with no `placed`, again whenever `placed` (its placements, in any stable
 * spelling) differs from the last reading's.
 */
export function ensurePrimary(kehikko: number, placed?: string): void {
  const entry = entryOf(kehikko)
  if (placed !== undefined && entry.placed !== placed) {
    entry.placed = placed
    read(kehikko)
    return
  }
  if (entry.answer === null && entry.reading === null) read(kehikko)
}

/* A change made on this page answers with the new settings: every crown follows at once. */
onKehikkoSettingsChanged((kehikko, answer) => {
  entryOf(kehikko).answer = answer
  tell()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The kehikko's settings answer (its agents, its primary), or null before the first one. */
export function usePrimaryAnswer(kehikko: number | null | undefined, placed?: string): KehikkoSettingsAnswer | null {
  useEffect(() => {
    if (kehikko !== null && kehikko !== undefined) ensurePrimary(kehikko, placed)
  }, [kehikko, placed])
  return useSyncExternalStore(
    subscribe,
    () => (kehikko === null || kehikko === undefined ? null : (entries.get(kehikko)?.answer ?? null)),
    () => null,
  )
}

/** Make `module` this kehikko's primary agent: the person's press, through the one writer (`POST /host/kehikko-settings`). */
export function makePrimary(kehikko: number, module: string): Promise<KehikkoSettingsAnswer> {
  return postKehikkoSettings(kehikko, { primary: module })
}

/** Forget every reading: for tests. */
export function resetPrimaryStore(): void {
  for (const entry of entries.values()) entry.reading?.abort()
  entries.clear()
}
