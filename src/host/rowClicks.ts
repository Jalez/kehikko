import type { ClickEvent } from '../shared/rows.ts'

/** Which row of a container a click was on, read from the document. The rules of the rows are `rows.ts`. */

/** The container whose page the keyboard is in: the active element is the frame of `[data-frame]`. */
export function frameFocused(doc: Pick<Document, 'activeElement'>): string | null {
  const active = doc.activeElement
  if (!active || active.tagName !== 'IFRAME') return null
  return active.closest('[data-frame]')?.getAttribute('data-frame') ?? null
}

/** How often the active element is read while a module's page has the keyboard: see `watchClicks`. */
export const FRAME_POLL_MS = 120

/** Overlays a press may land in without being "outside": a menu, a dialog, a list a container opened. */
const OVERLAY = '[data-radix-popper-content-wrapper], [role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="tooltip"]'

/**
 * What a pointerdown in the host's own document means for the click: on a
 * container's chrome (`[data-module]`), on an overlay (nothing), or outside.
 */
export function pressedAt(target: EventTarget | null): ClickEvent | null {
  const element = target && typeof (target as Element).closest === 'function' ? (target as Element) : null
  if (!element) return { kind: 'outside' }
  const container = element.closest('[data-module]')
  const id = container?.getAttribute('data-module')
  if (id) return { kind: 'chrome', id }
  if (element.closest(OVERLAY)) return null
  return { kind: 'outside' }
}

/**
 * Listen for what moves the click, on this document and window, and hand each
 * move to `move`. Returns the cleanup.
 *
 * A press inside a module's page is no event here — the page is another
 * document. A page that speaks protocol 2.49.0 says it (`kehikot.pointer`,
 * handed to `Reveals` by the page as `press` and `release`); for one that
 * does not, the press is read from where the keyboard went:
 *
 *   - the window's `blur` with a container's frame left as the active element
 *     (and `focusin` on the frame, for an engine that tells the parent): a
 *     press from the host's own document into a page;
 *   - and, while the window stays blurred, the active element read every
 *     `FRAME_POLL_MS`: a press from one page into ANOTHER blurs nothing here,
 *     the window having no focus to lose, and the active element changing is
 *     all there is to see. Stopped when the window has the keyboard again.
 *
 * A press on the host's own chrome is a `pointerdown` here, and its end a
 * `pointerup` or `pointercancel` (`release`, for a press held on the chrome).
 * Escape is the host document's; a page that has the keyboard keeps its own
 * Escape.
 */
export function watchClicks(doc: Document, win: Window, move: (event: ClickEvent) => void, pollMs = FRAME_POLL_MS): () => void {
  let seen: string | null = null
  let poll: ReturnType<typeof setInterval> | null = null
  const fromFrame = () => {
    const id = frameFocused(doc)
    if (id === seen) return
    seen = id
    if (id) move({ kind: 'frame', id })
  }
  const stopPolling = () => {
    if (poll) clearInterval(poll)
    poll = null
  }
  const onBlur = (event: Event) => {
    if (event.target !== win && event.target !== null && typeof (event.target as Element).tagName === 'string') return
    /* A fresh blur is a fresh press into a page: the same page as last time is news again. */
    seen = null
    setTimeout(fromFrame, 0)
    // kehikot-polling: allow reads which frame has focus while the window is blurred, a press between pages shows nothing else
    if (!poll) poll = setInterval(fromFrame, pollMs)
  }
  const onFocus = (event: Event) => {
    if (event.target !== win && event.target !== null && typeof (event.target as Element).tagName === 'string') return
    stopPolling()
    seen = null
  }
  const onFocusIn = (event: Event) => {
    if ((event.target as Element | null)?.tagName === 'IFRAME') fromFrame()
  }
  const onDown = (event: Event) => {
    const moved = pressedAt(event.target)
    if (moved) move(moved)
  }
  const onUp = () => move({ kind: 'release' })
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented) move({ kind: 'escape' })
  }
  win.addEventListener('blur', onBlur)
  win.addEventListener('focus', onFocus)
  doc.addEventListener('focusin', onFocusIn)
  doc.addEventListener('pointerdown', onDown, true)
  doc.addEventListener('pointerup', onUp, true)
  doc.addEventListener('pointercancel', onUp, true)
  doc.addEventListener('keydown', onKey)
  return () => {
    stopPolling()
    win.removeEventListener('blur', onBlur)
    win.removeEventListener('focus', onFocus)
    doc.removeEventListener('focusin', onFocusIn)
    doc.removeEventListener('pointerdown', onDown, true)
    doc.removeEventListener('pointerup', onUp, true)
    doc.removeEventListener('pointercancel', onUp, true)
    doc.removeEventListener('keydown', onKey)
  }
}
