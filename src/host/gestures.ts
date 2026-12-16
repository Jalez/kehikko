/**
 * A gesture never outlives itself, and nothing it leaves behind tints the canvas.
 *
 * `endsGesture` ends a drag the moment the page hears any sign that the hand let go or went away — the
 * pointer released or taken (`pointerup`, `pointercancel`), a native drag over (`dragend`, `drop`), the
 * window left (`blur`), the page hidden (`visibilitychange`), or Escape. A release over a module's page or
 * outside the window never reaches the element that started the drag, and a menu that closes mid-drag takes
 * that element with it, so its own `onDragEnd` is not enough.
 *
 * `clearStraySelection` is Escape's one-press way out of a text selection left on the page; a field's own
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
  takeAway(doc, selection)
  return true
}

/**
 * Take the page's selection away and leave the keyboard where it was. WebKit takes the focus off the focused
 * element with the selection, so Escape on a bar control (or on a trigger its menu just handed focus back to) left
 * focus on the body. It goes back to the element that had it, quietly: the focus is handed back, not arrived at,
 * so its tooltip stays down (`data-quiet-focus`, `Hint.tsx`).
 */
function takeAway(doc: Document, selection: Selection): void {
  const had = doc.activeElement as HTMLElement | null
  selection.removeAllRanges()
  if (!had || had === doc.body || doc.activeElement === had || !had.isConnected) return
  const marked = had.dataset.quietFocus !== undefined
  if (!marked) had.dataset.quietFocus = ''
  had.focus({ preventScroll: true })
  if (!marked) delete had.dataset.quietFocus
}

/**
 * Text a person reads in the host — a message, an error or trouble line, a notice, release notes, a path — is a
 * reading block: `data-reading`, or a `pre` or `code`. It can be selected and copied; the chrome around it (the
 * bar, menus, headers, container frames, buttons) cannot (`index.css`). A selection starts only inside a reading
 * block or a field and never leaves the block it started in, so it can never span the canvas or paint over a
 * module's page.
 */
export const READING = '[data-reading],pre,code'
const FIELD = 'input,textarea,[contenteditable]:not([contenteditable="false"])'

function elementOf(node: Node | null): Element | null {
  if (!node) return null
  return node.nodeType === 1 ? (node as Element) : node.parentElement
}

/** The outermost reading block `node` is in, or null. */
export function readingBlockOf(node: Node | null): Element | null {
  let found: Element | null = null
  for (let up = elementOf(node)?.closest(READING) ?? null; up; up = up.parentElement?.closest(READING) ?? null) found = up
  return found
}

function inField(node: Node | null): boolean {
  const el = elementOf(node)
  return Boolean(el && ((el as HTMLElement).isContentEditable || el.closest(FIELD)))
}

/** Whether a selection may start at `node`: inside a reading block or a field. */
export function mayStartSelection(node: Node | null): boolean {
  return inField(node) || readingBlockOf(node) !== null
}

/**
 * Keep the page's selection inside the one reading block it started in: a selection that reaches out of it is
 * cut back to the block's edge; one that started outside every block (select all, say) is taken away.
 */
export function confineSelection(doc: Document): 'none' | 'kept' | 'clamped' | 'cleared' {
  const selection = doc.getSelection()
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return 'none'
  const { anchorNode, anchorOffset, focusNode } = selection
  if (inField(anchorNode) && inField(focusNode)) return 'kept'
  const block = readingBlockOf(anchorNode)
  if (!block) {
    takeAway(doc, selection)
    return 'cleared'
  }
  if (focusNode && block.contains(focusNode)) return 'kept'
  const after = focusNode ? Boolean(block.compareDocumentPosition(focusNode) & 4) : true
  selection.setBaseAndExtent(anchorNode!, anchorOffset, block, after ? block.childNodes.length : 0)
  return 'clamped'
}

/**
 * Installed once, by `main.tsx`: a selection starts only in reading text or a field, stays in its block, is
 * cleared by a press anywhere outside one, and Escape takes it away.
 */
export function guardSelection(win: Window): () => void {
  const doc = win.document
  const start = (event: Event) => {
    if (!mayStartSelection(event.target as Node | null)) event.preventDefault()
  }
  const press = (event: Event) => {
    if (!mayStartSelection(event.target as Node | null)) clearStraySelection(doc)
  }
  const changed = () => confineSelection(doc)
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape') clearStraySelection(doc)
  }
  doc.addEventListener('selectstart', start, true)
  win.addEventListener('pointerdown', press, true)
  doc.addEventListener('selectionchange', changed)
  win.addEventListener('keydown', key)
  return () => {
    doc.removeEventListener('selectstart', start, true)
    win.removeEventListener('pointerdown', press, true)
    doc.removeEventListener('selectionchange', changed)
    win.removeEventListener('keydown', key)
  }
}
