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
 * 1. the control itself, still there and able to hold focus,
 * 2. the trigger of the menu, popover or dialog it was in (its `aria-controls`, nearest first),
 * 3. the first control still in place in the nearest of its containers that is still there — the next row of a
 *    list after a row went away, Back after Forward went disabled — but never a container as wide as the page,
 * 4. the page's home, `[data-focus-home]` (the canvas), made focusable for the moment it holds focus.
 *
 * Whatever moves focus on purpose wins: this only ever acts while focus is on the body, and keeps looking for a
 * while after the press, so focus handed to a module's page late (`focusAfter`) or returned by a menu after its
 * exit animation is left where it went. A press is the same as `watchUi` counts one (`test/ui/invariants.js`):
 * a key press (Enter, Space, Escape, the arrows, Tab) on a control, or a press on a control that went away. Focus
 * that left the window altogether (the document has no focus) is not pulled back.
 */

/** What a press is on: the controls `watchUi` counts (`test/ui/invariants.js`) that the page draws (no slider, spin
    button or tree item is). */
const CONTROLS = 'button,a[href],input,select,textarea,summary,[role=button],[role=link],[role^=menuitem],[role=tab],[role$=box],[role=switch],[role=radio],[role=option]'

/**
 * Focus `el` if it can hold it, quietly: focus handed back, not arrived at, raises no tooltip (`data-quiet-focus`,
 * which `Hint.tsx` reads). A mark the element carries of its own stays. The one way the page hands focus back:
 * here, Escape's selection (`host/gestures.ts`) and the release notes' opener (`ReleaseNotes.tsx`).
 */
export function quietFocus(el: Element | null | undefined): boolean {
  const one = el as HTMLElement | null | undefined
  if (!one?.isConnected || one.closest('[disabled],[inert],[aria-hidden=true]')) return false
  const own = one.dataset.quietFocus
  one.dataset.quietFocus = own ?? ''
  one.focus({ preventScroll: true })
  if (own === undefined) delete one.dataset.quietFocus
  return one.ownerDocument.activeElement === one
}

type Press = { control: Element; keyboard: boolean; first: (Element | null)[]; boxes: Element[] }

/** Keep focus off the body after every press on `doc`, for as long as it lives. Watched from `start`, every `every`,
    until `until` (ms). */
export function keepFocus(doc: Document = document, times = { start: 250, every: 100, until: 1500 }): void {
  let pending: Press | null = null
  let watched: Press | null = null
  /* Where a press goes back to: the control, the triggers of what it was in, then its containers. */
  const before = (event: Event, keyboard: boolean) => {
    watched = pending = null
    const control = (event.target as Element | null)?.closest?.(CONTROLS)
    if (!control) return
    const first: Press['first'] = [control]
    const boxes: Element[] = []
    for (let up = control.parentElement; up && up !== doc.body; up = up.parentElement) {
      boxes.push(up)
      /* The trigger of a menu, popover or dialog it was in: what names it in `aria-controls`. */
      if (up.id) first.push(doc.querySelector(`[aria-controls="${up.id}"]`))
    }
    pending = { control, keyboard, first, boxes }
  }
  const keep = ({ first, boxes }: Press) => {
    for (const one of first) if (quietFocus(one)) return
    const home = doc.querySelector<HTMLElement>('[data-focus-home]')
    for (const box of boxes) {
      /* As wide as the page: its first control is the top of the page, the body's answer again. */
      if (home && box.contains(home)) break
      if (box.isConnected) for (const inside of box.querySelectorAll<HTMLElement>(CONTROLS)) if (inside.tabIndex >= 0 && quietFocus(inside)) return
    }
    if (home && !home.hasAttribute('tabindex')) {
      home.tabIndex = -1
      home.addEventListener('blur', () => home.removeAttribute('tabindex'), { once: true })
    }
    quietFocus(home)
  }
  const after = () => {
    const press = pending
    if (!press) return
    watched = press
    pending = null
    for (let at = times.start; at <= times.until; at += times.every)
      setTimeout(() => {
        /* Lost: on the body, or on a control gone disabled, while this document has the focus. */
        const active = doc.activeElement
        if (watched === press && (press.keyboard || !press.control.isConnected) && (!active || active === doc.body || active.hasAttribute('disabled')) && doc.hasFocus()) keep(press)
      }, at)
  }
  doc.addEventListener('pointerdown', (event) => before(event, false), true)
  doc.addEventListener('keydown', (event) => /^(Enter| |Escape|ArrowDown|ArrowUp|Tab)$/.test(event.key) && before(event, true), true)
  doc.addEventListener('click', after, true)
  doc.addEventListener('keyup', after, true)
}
