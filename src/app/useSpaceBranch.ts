import { useEffect, useState } from 'react'

import { fetchCheckouts } from '../host/checkoutsClient.ts'
import { onSpacesChanged } from '../host/spacesNews.ts'
import { spaceBranchOf } from '../shared/checkouts.ts'

/**
 * The branch the open space works on (protocol 2.166.0, `context.space.branch`): its own worktree's branch, read from
 * the project's checkouts (`GET /host/checkouts`) when the space or project changes and when the host says the
 * spaces changed (`spacesNews.ts`). Never on a timer; null while unread, for no space, and where it has none.
 */
export function useSpaceBranch(project: number | null, space: string | null): string | null {
  const [branch, setBranch] = useState<string | null>(null)
  useEffect(() => {
    setBranch(null)
    if (project === null || !space) return
    let current: AbortController | null = null
    const read = () => {
      current?.abort()
      const control = new AbortController()
      current = control
      fetchCheckouts(project, control.signal)
        .then((checkouts) => {
          if (!control.signal.aborted) setBranch(spaceBranchOf(checkouts, space))
        })
        .catch(() => undefined)
    }
    read()
    const stop = onSpacesChanged((changed) => {
      if (changed === project) read()
    })
    return () => {
      stop()
      current?.abort()
    }
  }, [project, space])
  return branch
}
