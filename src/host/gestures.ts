/**
 * A gesture never outlives itself, and nothing it leaves behind tints the canvas.
 *
 * `endsGesture` ends a drag the moment the page hears any sign that the hand let go or went away — the
 * pointer released or taken (`pointerup`, `pointercancel`), a native drag over (`dragend`, `drop`), the
 * window left (`blur`), the page hidden (`visibilitychange`), or Escape. A release over a module's page or
 * outside the window never reaches the element that started the drag, and a menu that closes mid-drag takes
 * that element with it, so its own `onDragEnd` is not enough.
 *
 * `clearStraySelection` is Escape's one-press way out of a text selection left on the page: the host's chrome is
 * `user-select: none` (`index.css`), so one can only come from a field or quoted text, and a field's own
 * selection is left alone.
 */
export function endsGesture(win: Window, end: () => void): () => void {
  const stop = () => end()
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') end()
  }
  const kinds = ['pointerup', 'pointercancel', 'dragend', 'drop', 'blur'] as const
  for (const kind of kinds) win.addEventListener(kind, stop, true)
  win.addEventListener('keydown', key, true)
  win.document.addEventListener('visibilitychange', stop)
  return () => {
    for (const kind of kinds) win.removeEventListener(kind, stop, true)
    win.removeEventListener('keydown', key, true)
    win.document.removeEventListener('visibilitychange', stop)
  }
}

/** Take away a selection that is not a field's own; says whether there was one. */
export function clearStraySelection(doc: Document): boolean {
  const selection = doc.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false
  const start = selection.getRangeAt(0).commonAncestorContainer
  const home = start.nodeType === 1 ? (start as Element) : start.parentElement
  if (home && ((home as HTMLElement).isContentEditable || home.closest('input,textarea'))) return false
  selection.removeAllRanges()
  return true
}

/** Escape clears a stray selection, page-wide. Installed once, by `main.tsx`. */
export function clearSelectionOnEscape(win: Window): () => void {
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') clearStraySelection(win.document)
  }
  win.addEventListener('keydown', key)
  return () => win.removeEventListener('keydown', key)
}
