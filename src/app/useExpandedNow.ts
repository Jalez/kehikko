import { useEffect, type Dispatch, type SetStateAction } from 'react'

import { shrinksOn, type Expanded as ExpandedOne } from '../host/expand.ts'
import type { Framing } from '../host/framing.ts'
import type { Canvas } from '../shared/canvases.ts'

/**
 * The container shown large now: on the open kehikko and showing its page. One that is not
 * (folded, removed, another kehikko, its page gone to a cover) is put back.
 */
export function useExpandedNow(
  expanded: ExpandedOne | null,
  setExpanded: Dispatch<SetStateAction<ExpandedOne | null>>,
  open: Pick<Canvas, 'id'> | null,
  framings: readonly Framing[],
): Framing | null {
  const expandedNow = expanded !== null && open !== null && expanded.kehikko === open.id ? (framings.find((one) => one.module.id === expanded.id && one.shown) ?? null) : null
  useEffect(() => {
    if (expanded !== null && expandedNow === null) setExpanded(null)
  }, [expanded, expandedNow])
  /* Escape on the host's own page puts it back. One pressed inside the module's page is the module's
     (a terminal's Escape is its own), and one a dialog or menu took is not this. */
  useEffect(() => {
    if (!expandedNow) return
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !shrinksOn(event.key)) return
      if (document.querySelector('[role=dialog]:not([data-expanded]), [role=menu]')) return
      setExpanded(null)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [expandedNow !== null])
  return expandedNow
}
