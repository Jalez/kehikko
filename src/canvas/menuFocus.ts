import { useRef, useState, type MutableRefObject } from 'react'
import type { Closing } from '@/shared/header.ts'
import { focusIsInModule } from '@/host/headerFocus.ts'

/*
 * Focus for the header's menus — the module's menus, its pinned runs, the
 * Container menu and the "?" — so every trigger in the row takes focus, rings
 * and gives it back the same way.
 */

/**
 * Whether the focus ring shows is keyboard only. A menu hands focus back to
 * its trigger when it closes, and a browser may count that return as
 * "focus-visible" even though a pointer opened the menu; the ring stood on the
 * trigger after every click. The last input is noted once for the document,
 * and a trigger takes it when it is focused.
 */
let lastInput: 'key' | 'pointer' = 'pointer'
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { lastInput = 'key' }, true)
  window.addEventListener('pointerdown', () => { lastInput = 'pointer' }, true)
}
export const modal = {
  'data-input': 'pointer',
  onFocus: (event: { currentTarget: HTMLElement }) => {
    event.currentTarget.dataset.input = lastInput
  },
}
/** Classes that pair with `modal`: no ring unless the last input was the keyboard. */
export const KEYBOARD_RING =
  'focus-visible:ring-0 focus-visible:border-transparent data-[input=key]:focus-visible:border-ring data-[input=key]:focus-visible:ring-[3px]'

/**
 * Whether a menu is open, and how it came to close, for `focusAfter`.
 *
 * Radix closes a menu on a press outside it and on Escape. A press INSIDE A
 * MODULE'S PAGE is neither, as far as this document can tell: the page is
 * another origin's iframe, and a pointer that goes down in one raises no
 * event here at all — the fact `Hint.tsx` and `Frames.tsx` each had to work
 * around. What this document does get is `blur` on its window, when focus
 * leaves for the frame, and that closes the menu in the menu root itself
 * (`useCloseOnFrameBlur`, `src/lib/menus.ts`), so every menu in the app closes
 * the same way. What stays here is the REASON a close happened: a menu closed
 * while the keyboard is already in a module's page is 'away', not a dismissal
 * — the content's own blur can close the menu a moment before the window's,
 * as `focusAfter` in `shared/header.ts` says.
 *
 * A drag needs nothing here. It starts with a press on the header, which is
 * outside the menu, and Radix has closed it before the grid moves anything.
 */
export function useOpen(onClosed: () => void, closing: MutableRefObject<Closing>): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false)
  const closed = useRef(onClosed)
  closed.current = onClosed
  const set = (next: boolean) => {
    /* A menu that opens has not been closed by anything yet. */
    if (next) closing.current = 'dismissed'
    /* Closed while the keyboard is already in a module's page is 'away'. */
    else if (focusIsInModule(document.activeElement)) closing.current = 'away'
    setOpen(next)
    if (!next) closed.current()
  }
  return [open, set]
}

/**
 * Mark the focus a closing menu is about to return to its trigger, so its tooltip
 * (`Hint`'s `quiet`) does not open for it. The return is made in the same task, right after the
 * handler this is called from, so the mark is taken down in the next one.
 */
export function returning(quiet: MutableRefObject<boolean>): void {
  quiet.current = true
  window.setTimeout(() => {
    quiet.current = false
  }, 0)
}
