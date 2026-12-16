/**
 * Focus never comes to rest on the body after an action (`focus-not-lost`, `docs/ui-rules.md`).
 *
 * A press often takes away the control that was pressed: a menu item closes its menu, Go back takes down the
 * mark it stood in, a space row is deleted, the space picker goes into a space and draws another list, a dialog
 * that was opened by a module (not by a control of this page) closes. A key press can leave a control unable to
 * hold focus (Forward going disabled at the end of the history). The browser then puts focus on the body, and the
 * next Tab starts from the top of the page.
 *
 * So the page notes each press on a control — where it was, the menu or popover it was in and that menu's trigger
 * — and, once the press has played out, if focus is on the body, puts it on the first of these that takes it:
 *
 * 1. what the control or one of its containers declares with `data-focus-return` (a CSS selector),
 * 2. the control itself, still there and able to hold focus,
 * 3. the trigger of the menu, popover or dialog it was in (nearest first),
 * 4. the first control still in place in the nearest of its containers that is still there — the next row of a
 *    list after a row went away, Back after Forward went disabled — but never a container as wide as the page,
 * 5. the page's home, `[data-focus-home]` (the canvas), made focusable for the moment it holds focus.
 *
 * Whatever moves focus on purpose wins: this only ever acts while focus is on the body, and keeps looking for a
 * while after the press, so focus handed to a module's page late (`focusAfter`) or returned by a menu after its
 * exit animation is left where it went. A press is the same as `watchUi` counts one (`test/ui/invariants.js`):
 * a key press (Enter, Space, Escape, the arrows, Tab) on a control, or a press on a control that went away. Focus
 * that left the window altogether (the document has no focus) is not pulled back.
 */

/** What a press is on: the controls `watchUi` counts (`test/ui/invariants.js`). */
const CONTROLS =
  'button,a[href],input,select,textarea,summary,[role=button],[role=link],[role^=menuitem],[role=tab],[role$=box],[role=switch],[role=radio],[role=option],[role=slider],[role=spinbutton],[role=treeitem]'

type Press = { control: Element; keyboard: boolean; first: (Element | string)[]; boxes: Element[] }

/** Focus `el` if it can hold it, quietly (`data-quiet-focus`, `Hint.tsx`): focus put back raises no tooltip. */
function take(el: Element | null, doc: Document): boolean {
  const one = el as HTMLElement | null
  if (!one?.isConnected || !one.focus || one.hasAttribute('disabled') || one.closest('[inert],[hidden],[aria-hidden=true]')) return false
  one.setAttribute('data-quiet-focus', '')
  one.focus({ preventScroll: true })
  one.removeAttribute('data-quiet-focus')
  return doc.activeElement === one
}

/** Lost: on the body, or on a control gone disabled, while this document has the focus. */
function lost(doc: Document): boolean {
  const active = doc.activeElement
  return (!active || active === doc.body || active.hasAttribute('disabled')) && doc.hasFocus()
}

/** Where a press goes back to: what it declares, the control and the triggers of what it was in, then its containers. */
function note(target: EventTarget | null, keyboard: boolean, doc: Document): Press | null {
  const control = (target as Element | null)?.closest?.(CONTROLS)
  if (!control) return null
  const declared = control.closest('[data-focus-return]')?.getAttribute('data-focus-return')
  const first: (Element | string)[] = declared ? [declared, control] : [control]
  const OPENED = '[role=menu],[role=dialog],[role=listbox]'
  for (let box = control.closest(OPENED); box; box = box.parentElement?.closest(OPENED) ?? null) {
    const trigger = (box.id && doc.querySelector(`[aria-controls="${box.id}"]`)) || doc.getElementById(box.getAttribute('aria-labelledby') ?? '')
    if (trigger && !box.contains(trigger)) first.push(trigger)
  }
  const boxes: Element[] = []
  for (let up = control.parentElement; up && up !== doc.body; up = up.parentElement) boxes.push(up)
  return { control, keyboard, first, boxes }
}

function keep(press: Press, doc: Document): void {
  for (const one of press.first) if (take(typeof one === 'string' ? doc.querySelector(one) : one, doc)) return
  const home = doc.querySelector<HTMLElement>('[data-focus-home]')
  for (const box of press.boxes) {
    if (!box.isConnected) continue
    /* As wide as the page: its first control is the top of the page, the body's answer again. */
    if (home && box.contains(home)) break
    for (const inside of box.querySelectorAll<HTMLElement>(CONTROLS)) if (inside.getAttribute('tabindex') !== '-1' && take(inside, doc)) return
  }
  if (home && !home.hasAttribute('tabindex')) {
    home.tabIndex = -1
    home.addEventListener('blur', () => home.removeAttribute('tabindex'), { once: true })
  }
  take(home, doc)
}

/** Keep focus off the body after every press on `doc`. Watched from `start`, every `every`, until `until` (ms). */
export function keepFocus(doc: Document = document, times = { start: 250, every: 100, until: 1500 }): () => void {
  let pending: Press | null = null
  let watched: Press | null = null
  const before = (event: Event, keyboard: boolean) => {
    watched = null
    pending = note(event.target, keyboard, doc)
  }
  const after = () => {
    const press = pending
    if (!press) return
    watched = press
    pending = null
    for (let at = times.start; at <= times.until; at += times.every)
      setTimeout(() => watched === press && (press.keyboard || !press.control.isConnected) && lost(doc) && keep(press, doc), at)
  }
  const on: [string, (event: Event) => void][] = [
    ['pointerdown', (event) => before(event, false)],
    ['keydown', (event) => ['Enter', ' ', 'Escape', 'ArrowDown', 'ArrowUp', 'Tab'].includes((event as KeyboardEvent).key) && before(event, true)],
    ['click', after],
    ['keyup', after],
  ]
  for (const [name, listener] of on) doc.addEventListener(name, listener, true)
  return () => {
    watched = null
    for (const [name, listener] of on) doc.removeEventListener(name, listener, true)
  }
}
