import { useLayoutEffect, useRef, useState } from 'react'

import { asksForStillness } from '@/host/coverMotion.ts'
import type { Standing } from '@/host/coverFit.ts'
import type { Showing } from '@/host/standing.ts'

/** A cover as it was last drawn: what is faded out over the page when it gives way. */
export interface LastCover {
  showing: Extract<Showing, { kind: 'cover' }>
  standing: Standing
}

/**
 * The cover that is giving way to the page, for one cross-fade (`.cover-leaving`, `src/waiting.css`).
 *
 * The page is shown beneath at once, the moment `showing` says so — nothing here holds it back — and
 * the cover last drawn stays over it while it fades, then goes on the fade's own `animationend`, never a
 * timer. Only a cover gives way like this: a notice is replaced at once, and so is everything under
 * `prefers-reduced-motion`, where the hand-over is a cut.
 *
 * `cover` is what covers the page now — the cover a container shows while its page is on its way, or
 * the loading veil over a page that is fetching what a new context asks for — or null.
 */
export function useCoverLeaving(cover: LastCover | null, page: boolean): { leaving: LastCover | null; gone(): void } {
  const [leaving, setLeaving] = useState<LastCover | null>(null)
  const last = useRef<LastCover | null>(null)
  const covered = cover !== null
  if (cover) last.current = cover
  useLayoutEffect(() => {
    if (covered) {
      setLeaving(null)
      return
    }
    const was = last.current
    last.current = null
    if (page && was && !asksForStillness()) setLeaving(was)
    else setLeaving(null)
  }, [covered, page])
  return { leaving: page ? leaving : null, gone: () => setLeaving(null) }
}
