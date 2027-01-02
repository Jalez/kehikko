import { LIMITS } from 'kehikot-module-protocol'
import type { EntryAnswer, EntryEvent, EntryGo } from '../../src/shared/inbox.ts'

export function parseJson<T>(text: string | null, fallback: T): T {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

/** The stored event (protocol 2.31.0), read leniently: anything not an `{ id, says }` is no event. */
export function eventOf(text: string | null): { named?: EntryEvent } {
  const value = parseJson<unknown>(text, null)
  if (typeof value !== 'object' || value === null) return {}
  const { id, says } = value as Record<string, unknown>
  return typeof id === 'string' && id && typeof says === 'string' && says ? { named: { id, says } } : {}
}


/** The stored answer, read leniently: anything but `{ entered, at, text }` is no answer. */
export function answeredOf(text: string | null): { answered?: EntryAnswer } {
  const value = parseJson<unknown>(text, null)
  if (typeof value !== 'object' || value === null) return {}
  const { entered, at, text: said, by, space } = value as Record<string, unknown>
  /* `orchestrator`: an answer the chosen orchestrator of protocol 2.122.0 gave, read as a space's. `session`: #694. */
  const who = by === 'space' || by === 'orchestrator' ? ('space' as const) : by === 'session' ? ('session' as const) : null
  return typeof entered === 'number' && typeof at === 'number' && typeof said === 'string' && said
    ? { answered: { entered, at, text: said, ...(who ? { by: who, ...(typeof space === 'string' && space ? { space: space.slice(0, LIMITS.TITLE) } : {}) } : {}) } }
    : {}
}

/** Where an offer goes beyond its place (protocol 2.87.0), read leniently: a whole step from 1, a title as text. */
export function goOf(text: string | null | undefined): { go?: EntryGo } {
  const value = parseJson<unknown>(text ?? null, null)
  if (typeof value !== 'object' || value === null) return {}
  const { step, title } = value as Record<string, unknown>
  return {
    go: {
      ...(typeof step === 'number' && Number.isInteger(step) && step >= 1 ? { step } : {}),
      ...(typeof title === 'string' && title ? { title } : {}),
    },
  }
}

/** What is said of an open entry beside what is stored (protocol 2.113.0). */
export interface Freshness {
  /** The host knows the module is not running (`moduleQuiet.ts`). */
  quiet(module: string): boolean
  /** When a project's trackers were last read, in ms; null when never, or not known. */
  trackersRead(project: number): number | null
}
