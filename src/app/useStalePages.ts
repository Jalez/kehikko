import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import type { Placement } from '../shared/canvases.ts'
import type { Presence } from '../host/registry.ts'
import { registryBehind, Replacing } from '../host/standing.ts'
import type { Live } from './live.ts'

export interface StalePagesDeps {
  placements: readonly Placement[]
  live: Readonly<Record<string, Live>>
  byId: ReadonlyMap<string, Presence>
  setGenerations: Dispatch<SetStateAction<Record<string, number>>>
  lookRef: MutableRefObject<(() => Promise<void>) | null>
}

/*
 * A page older than its server: the page said which process served it, and
 * the module's server now states another, later one — it was restarted under
 * a frame that stayed mounted, by somebody other than this host (`Runs` sees
 * the host's own restarts). The page's writes would all be refused. It gets
 * a new document, once per server process, and is covered as restarting
 * until that answers. See `isStale` and `Replacing` in `host/standing.ts`.
 *
 * Only for a container on the module's own checkout: one pinned to a version
 * is framed from another process, which `live` does not tell apart.
 */
export function useStalePages({ placements, live, byId, setGenerations, lookRef }: StalePagesDeps) {
  const replacing = useRef(new Replacing())
  const lookedFor = useRef(new Map<string, string>())
  const pinnedHere = useMemo(() => new Set(placements.filter((p) => p.version).map((p) => p.i)), [placements])
  const staleOf = useCallback(
    (id: string, found: Live | undefined): boolean =>
      !pinnedHere.has(id) && found?.condition === 'ready' && replacing.current.stale(id, found.build, byId.get(id)?.module?.build),
    [pinnedHere, byId],
  )
  useEffect(() => {
    const again: string[] = []
    let behind = false
    for (const [id, found] of Object.entries(live)) {
      if (pinnedHere.has(id) || found.condition !== 'ready') continue
      const server = byId.get(id)?.module?.build
      if (replacing.current.take(id, found.build, server)) again.push(id)
      /* The page is AHEAD of what the last sweep read: it reloaded itself onto
         a restarted server before this page heard of it. Look, once per page. */
      else if (registryBehind(found.build, server) && lookedFor.current.get(id) !== found.build!.started) {
        lookedFor.current.set(id, found.build!.started)
        behind = true
      }
    }
    if (again.length) {
      setGenerations((was) => {
        const next = { ...was }
        for (const id of again) next[id] = (next[id] ?? 0) + 1
        return next
      })
    }
    if (behind) void lookRef.current?.()
  }, [live, byId, pinnedHere])
  return staleOf
}
