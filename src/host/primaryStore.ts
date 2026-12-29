import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'

import { fetchKehikkoSettings, onKehikkoSettingsChanged, postKehikkoSettings } from './kehikkoSettingsClient.ts'
import type { KehikkoSettingsAnswer } from '../shared/kehikkoSettings.ts'

export const AgentSpace = createContext('')

/**
 * A kehikko's agents and its primary, read ONCE for the page and shared by everything that shows it: the kehikko menu
 * (`useOpenPrimary` in `Canvases.tsx`) and the crown in each container's header (`PrimaryCrown.tsx`). The reading is
 * `fetchKehikkoSettings` (`space_agents` in `frame.sqlite`, per project and space, with placement availability per layout); there is no second one.
 *
 * It is read again when the kehikko is opened, when what is placed on it changes (`placed`, said by the kehikko menu,
 * which knows the placements), and set at once from the answer when its settings change on this page — so the crown
 * moves the moment a press makes another agent primary, with no reload. A read that fails keeps what was known.
 */

interface Entry {
  users: number
  answer: KehikkoSettingsAnswer | null
  /** What was placed on the kehikko when it was last read; a new value reads it again. */
  placed: string | null
  reading: AbortController | null
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()

function tell(): void {
  for (const listener of listeners) listener()
}

function entryOf(kehikko: number, space: string): Entry {
  let entry = entries.get(kehikko + "/" + space)
  if (!entry) {
    entry = { users: 0, answer: null, placed: null, reading: null }
    entries.set(kehikko + "/" + space, entry)
  }
  return entry
}

function read(kehikko: number, space: string): void {
  const entry = entryOf(kehikko, space)
  entry.reading?.abort()
  const stop = new AbortController()
  entry.reading = stop
  fetchKehikkoSettings(kehikko, stop.signal, space).then(
    (answer) => {
      if (stop.signal.aborted || entry.reading !== stop) return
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
export function ensurePrimary(kehikko: number, placed?: string, space = ''): void {
  const entry = entryOf(kehikko, space)
  if (placed !== undefined && entry.placed !== placed) {
    entry.placed = placed
    read(kehikko, space)
    return
  }
  if (entry.answer === null && entry.reading === null) read(kehikko, space)
}

/* A change made on this page answers with the new settings: every crown follows at once. */
onKehikkoSettingsChanged((kehikko, answer, space) => {
  const entry = entryOf(kehikko, space)
  // The same space may have cached answers for other layouts. Their visible agents
  // differ, so re-read those answers on the next visit instead of copying this one.
  for (const [key, other] of entries) {
    if (other !== entry && key.slice(key.indexOf('/') + 1) === space) {
      other.reading?.abort()
      other.answer = null
      other.reading = null
      if (other.users) read(Number(key.split('/')[0]), space)
      else entries.delete(key)
    }
  }
  /* A read started before the press can still answer with the previous primary. */
  entry.reading?.abort()
  entry.reading = null
  entry.answer = answer
  tell()
})

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** The kehikko's settings answer (its agents, its primary), or null before the first one. */
export function usePrimaryAnswer(kehikko: number | null | undefined, placed?: string): KehikkoSettingsAnswer | null {
  const space = useContext(AgentSpace)
  // Never reuse a previous visit's roles after another page or layout changed them.
  useEffect(() => {
    if (kehikko == null) return
    const entry = entryOf(kehikko, space)
    entry.users++
    return () => {
      if (--entry.users) return
      entry.reading?.abort()
      entries.delete(kehikko + '/' + space)
    }
  }, [kehikko, space])
  useEffect(() => {
    if (kehikko !== null && kehikko !== undefined) ensurePrimary(kehikko, placed, space)
  }, [kehikko, placed, space])
  return useSyncExternalStore(
    subscribe,
    () => (kehikko === null || kehikko === undefined ? null : (entries.get(kehikko + "/" + space)?.answer ?? null)),
    () => null,
  )
}

/** Make `module` this kehikko's primary agent: the person's press, through the one writer (`POST /host/kehikko-settings`). */
export function makePrimary(kehikko: number, module: string, space = ''): Promise<KehikkoSettingsAnswer> {
  return postKehikkoSettings(kehikko, { primary: module }, space)
}
