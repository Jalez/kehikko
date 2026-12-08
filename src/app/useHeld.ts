import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react'

import { fetchEpics } from '@/host/projectsClient.ts'
import type { Epics as HeldEpics } from '@/shared/projects.ts'

/**
 * What the open project holds — its spaces tree among it — and the ONE way it is read (`readHeld`).
 *
 * Several things read it again: a project switch, an edit from the space picker, the host's news that the spaces
 * or their material changed. Each read used to write what it found whenever it finished, so a read that went out
 * before an edit and came back after it put back the tree from before the edit — the moved space jumped back, and
 * the picker needed holds to stay on it. Now every read is numbered, and an answer older than the latest read (or
 * than a write the page made itself, `setHeld`) is dropped. The latest read wins, whatever order they finish in.
 * A read that finds what the page already has keeps the same object, so nothing downstream moves.
 */
export interface Held {
  held: HeldEpics | null
  /**
   * The project the last kept read was of: what `held` is about. Whichever read is kept says it, so a project
   * switch whose own read was overtaken by a later read of the same project still knows it holds that project.
   */
  heldFor: number | null
  /** Put what the page knows itself (null while reading, a row an answer carried): any read still out is dropped. */
  setHeld: Dispatch<SetStateAction<HeldEpics | null>>
  /**
   * Read the project's holdings and keep them, unless a later read or write came first, `signal` aborted, or
   * `still()` says the answer is no longer wanted (the page left that project). Answers whether it was kept. Throws
   * what the read threw.
   */
  readHeld(project: number, options?: { signal?: AbortSignal; still?: () => boolean }): Promise<boolean>
}

export function useHeld(initial: HeldEpics | null = null): Held {
  const [held, put] = useState<HeldEpics | null>(initial)
  const [heldFor, setFor] = useState<number | null>(null)
  const latest = useRef(0)
  const setHeld = useCallback<Dispatch<SetStateAction<HeldEpics | null>>>((next) => {
    latest.current += 1
    put(next)
  }, [])
  const readHeld = useCallback(async (project: number, options: { signal?: AbortSignal; still?: () => boolean } = {}) => {
    latest.current += 1
    const asked = latest.current
    const found = await fetchEpics(project, options.signal)
    if (asked !== latest.current || options.signal?.aborted || (options.still && !options.still())) return false
    put((was) => (was && JSON.stringify(was) === JSON.stringify(found) ? was : found))
    setFor(project)
    return true
  }, [])
  return { held, heldFor, setHeld, readHeld }
}
