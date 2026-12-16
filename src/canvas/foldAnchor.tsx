import type { RefObject } from 'react'

import { PopoverAnchor } from '@/components/ui/popover.tsx'

/*
 * What a panel opened from the bar's "⋯" (`BarFold.tsx`, a narrow window: `host/barFold.ts`) is placed against, and
 * where it gives the keyboard back, in place of its own button.
 */

/** Where a folded control's panel is placed and where it gives the keyboard back: the bar's "⋯". */
export interface FoldedAt {
  returnTo: RefObject<HTMLElement | null>
}

/** What a panel opened from the "⋯" is placed against, in place of its own button: the "⋯"'s corner. */
export function FoldAnchor() {
  return (
    <PopoverAnchor asChild>
      <span aria-hidden="true" data-bar-fold-anchor="" className="pointer-events-none absolute top-0 right-0 h-6 w-0" />
    </PopoverAnchor>
  )
}

/** A panel opened from the "⋯" has no button to return to: the "⋯" takes the keyboard back, unless focus went elsewhere. */
export function backTo(folded: FoldedAt) {
  return (event: Event) => {
    event.preventDefault()
    const at = document.activeElement
    if (!at || at === document.body) folded.returnTo.current?.focus()
  }
}
