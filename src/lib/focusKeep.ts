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

const CONTROLS =
  'button,a[href],input:not([type="hidden"]),select,textarea,summary,' +
  ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'checkbox', 'switch', 'radio', 'option', 'combobox', 'slider', 'textbox', 'searchbox', 'spinbutton', 'treeitem']
    .map((role) => `[role="${role}"]`)
    .join(',')

/** What may be given focus in a container that is still there: what Tab would reach. */
const REACHABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[role="menuitem"]:not([aria-disabled="true"])',
  '[role="option"]:not([aria-disabled="true"])',
]
  .map((one) => `${one}:not([tabindex="-1"])`)
  .join(',')

/** What a press was made in that has a trigger of its own. */
const OPENED = '[role="menu"],[role="dialog"],[role="alertdialog"],[role="listbox"]'

/** The keys `watchUi` counts as a press. */
export const PRESS_KEYS: readonly string[] = ['Enter', ' ', 'Escape', 'ArrowDown', 'ArrowUp', 'Tab']

/** What one press left behind to go back to. */
export interface Press {
  control: Element
  keyboard: boolean
  /** `data-focus-return` of the control or the nearest container that says one. */
  declared: string | null
  /** The triggers of the menus, popovers and dialogs the control was in, nearest first. */
  triggers: Element[]
  /** The control's containers, nearest first, below the body. */
  containers: Element[]
}

/** Note a press on `target`, or null when it was not on a control. */
export function notePress(target: EventTarget | null, keyboard: boolean, doc: Document = document): Press | null {
  if (!target || typeof (target as Element).closest !== 'function') return null
  const control = (target as Element).closest(CONTROLS)
  if (!control) return null
  const declaring = control.closest('[data-focus-return]')
  const triggers: Element[] = []
  for (let box = control.closest(OPENED); box; box = box.parentElement?.closest(OPENED) ?? null) {
    const id = box.id
    const byControls = id ? doc.querySelector(`[aria-controls="${cssEscape(id)}"]`) : null
    const labelledBy = box.getAttribute('role') === 'menu' ? box.getAttribute('aria-labelledby') : null
    const trigger = byControls ?? (labelledBy ? doc.getElementById(labelledBy) : null)
    if (trigger && trigger !== control && !box.contains(trigger)) triggers.push(trigger)
  }
  const containers: Element[] = []
  for (let up = control.parentElement; up && up !== doc.body && up !== doc.documentElement; up = up.parentElement) containers.push(up)
  return { control, keyboard, declared: declaring?.getAttribute('data-focus-return') || null, triggers, containers }
}

/** Whether focus is lost: on the body, nowhere, or on a control gone disabled (which takes no key), while this document has the focus. */
export function focusLost(doc: Document = document): boolean {
  const active = doc.activeElement
  const disabled = !!active && ((active as HTMLButtonElement).disabled === true || active.hasAttribute('disabled'))
  if (active && active !== doc.body && active !== doc.documentElement && !disabled) return false
  return typeof doc.hasFocus === 'function' ? doc.hasFocus() : true
}

/** Whether this press is one after which focus has to be put somewhere. */
export function needsKeeping(press: Press): boolean {
  return press.keyboard || !press.control.isConnected
}

function tryFocus(el: Element | null | undefined, doc: Document): boolean {
  if (!el || !el.isConnected || typeof (el as HTMLElement).focus !== 'function') return false
  if ((el as HTMLButtonElement).disabled === true || el.hasAttribute('disabled') || el.closest('[inert],[hidden],[aria-hidden="true"]')) return false
  /* Quiet (`data-quiet-focus`, `Hint.tsx`): focus put back raises no tooltip — nobody asked what this control is. */
  const quiet = !el.hasAttribute('data-quiet-focus')
  if (quiet) el.setAttribute('data-quiet-focus', '')
  ;(el as HTMLElement).focus({ preventScroll: true })
  if (quiet) el.removeAttribute('data-quiet-focus')
  return doc.activeElement === el
}

/** The page's home: focusable for as long as it holds focus, and not a stop for Tab. */
function focusHome(doc: Document): boolean {
  const home = doc.querySelector<HTMLElement>('[data-focus-home]')
  if (!home) return false
  if (!home.hasAttribute('tabindex')) {
    home.setAttribute('tabindex', '-1')
    home.addEventListener('blur', () => home.removeAttribute('tabindex'), { once: true })
  }
  home.focus({ preventScroll: true })
  return doc.activeElement === home
}

/** Put focus where `press` says it goes back to (see the file's comment). Answers whether something took it. */
export function keepFrom(press: Press, doc: Document = document): boolean {
  if (press.declared) {
    let declared: Element | null = null
    try {
      declared = doc.querySelector(press.declared)
    } catch {
      declared = null
    }
    if (tryFocus(declared, doc)) return true
  }
  if (tryFocus(press.control, doc)) return true
  for (const trigger of press.triggers) if (tryFocus(trigger, doc)) return true
  const home = doc.querySelector('[data-focus-home]')
  for (const box of press.containers) {
    if (!box.isConnected) continue
    /* As wide as the page: its first control is the top of the page, which is the body's answer again. */
    if (home && box.contains(home)) break
    let tried = 0
    for (const one of box.querySelectorAll(REACHABLE)) {
      if (tryFocus(one, doc)) return true
      if (++tried > 40) break
    }
  }
  return focusHome(doc)
}

/** How long after a press focus is watched: from `start`, every `every`, until `until` (ms). */
export interface KeepTimes {
  start: number
  every: number
  until: number
}

const TIMES: KeepTimes = { start: 250, every: 100, until: 1500 }

/**
 * Keep focus off the body after every press on `doc`, for as long as the page lives. Answers the call that stops.
 * Installed once, in `main.tsx`.
 */
export function keepFocus(doc: Document = document, times: KeepTimes = TIMES): () => void {
  let pending: Press | null = null
  let watching: { press: Press; timers: ReturnType<typeof setTimeout>[] } | null = null
  const stop = () => {
    if (watching) for (const one of watching.timers) clearTimeout(one)
    watching = null
  }
  const before = (target: EventTarget | null, keyboard: boolean) => {
    stop()
    pending = notePress(target, keyboard, doc)
  }
  const after = () => {
    const press = pending
    pending = null
    if (!press) return
    const timers: ReturnType<typeof setTimeout>[] = []
    watching = { press, timers }
    for (let at = times.start; at <= times.until; at += times.every) {
      timers.push(
        setTimeout(() => {
          if (watching?.press !== press) return
          if (needsKeeping(press) && focusLost(doc)) keepFrom(press, doc)
        }, at),
      )
    }
  }
  const onPointer = (event: Event) => before(event.target, false)
  const onKeyDown = (event: Event) => {
    if (PRESS_KEYS.includes((event as KeyboardEvent).key)) before(event.target, true)
  }
  doc.addEventListener('pointerdown', onPointer, true)
  doc.addEventListener('keydown', onKeyDown, true)
  doc.addEventListener('click', after, true)
  doc.addEventListener('keyup', after, true)
  return () => {
    stop()
    doc.removeEventListener('pointerdown', onPointer, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    doc.removeEventListener('click', after, true)
    doc.removeEventListener('keyup', after, true)
  }
}

function cssEscape(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value.replace(/["\\]/g, '\\$&')
}
