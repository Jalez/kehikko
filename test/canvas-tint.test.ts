import { Window } from 'happy-dom'
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { clearStraySelection, confineSelection, endsGesture, guardSelection, mayStartSelection } from '../src/host/gestures.ts'

/*
 * "What is this select thing that clouds the whole kehikot?" — every container's body washed in blue, the bar
 * and the headers dark. It was the page's own text selection: a press in the Pinned menu (its label, its
 * padding) dragged out over the kehikko selected the document from there on, and WebKit paints a selection over
 * every selectable block and frame it spans. The bar and the headers were `select-none`, so they stayed dark;
 * a click into a module's page does not clear its parent's selection, so it stayed.
 *
 * In a real browser: `dev/canvas-tint.drive.mjs` (`test/canvas-tint-page.test.ts`, on bee).
 */

const css = readFileSync(join(import.meta.dir, '../src/index.css'), 'utf8')

test('the host chrome is user-select: none, so a drag or Cmd+A cannot select (and paint) the canvas', () => {
  const body = css.match(/@layer base \{[\s\S]*?\n {2}body \{([^}]*)\}/)?.[1] ?? ''
  expect(body).toContain('user-select: none')
  expect(body).toContain('-webkit-user-select: none')
})

test('fields and reading text stay selectable inside that chrome', () => {
  const rule = css.match(/\n {2}([^{}]*textarea[^{}]*)\{([^}]*)\}/)
  expect(rule?.[1]).toContain('input')
  expect(rule?.[1]).toContain('[data-reading]')
  expect(rule?.[1]).toContain('pre')
  expect(rule?.[2]).toContain('user-select: text')
})

function doc(html: string) {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = html
  return win
}

test('Escape takes away a selection left on the page, and leaves a field’s alone', () => {
  const win = doc('<p id="a">pinned places</p><p id="b">Needs you</p><input id="q" value="query">')
  const d = win.document as unknown as Document
  const range = d.createRange()
  range.setStartBefore(d.querySelector('#a')!)
  range.setEndAfter(d.querySelector('#b')!)
  d.getSelection()!.addRange(range)
  expect(clearStraySelection(d)).toBe(true)
  expect(d.getSelection()!.isCollapsed).toBe(true)

  /* Inside a field the selection is the person's own editing. */
  const field = d.querySelector('#q') as HTMLInputElement
  const inField = d.createRange()
  inField.selectNodeContents(field)
  d.getSelection()!.addRange(inField)
  expect(clearStraySelection(d)).toBe(false)
})

test('a gesture ends on pointerup, pointercancel, dragend, drop, blur, Escape and visibilitychange', () => {
  for (const [kind, make] of [
    ['pointerup', (w: Window) => new w.Event('pointerup')],
    ['pointercancel', (w: Window) => new w.Event('pointercancel')],
    ['dragend', (w: Window) => new w.Event('dragend')],
    ['drop', (w: Window) => new w.Event('drop')],
    ['blur', (w: Window) => new w.Event('blur')],
    ['Escape', (w: Window) => new w.KeyboardEvent('keydown', { key: 'Escape' })],
    ['visibilitychange', (w: Window) => new w.Event('visibilitychange')],
  ] as const) {
    const win = doc('')
    let ended = 0
    const stop = endsGesture(win as unknown as globalThis.Window, () => (ended += 1))
    const event = make(win)
    if (kind === 'visibilitychange') win.document.dispatchEvent(event)
    else win.dispatchEvent(event)
    expect([kind, ended]).toEqual([kind, 1])
    stop()
    win.dispatchEvent(make(win))
    expect([kind, ended]).toEqual([kind, 1])
  }
})

test('a key other than Escape does not end a gesture', () => {
  const win = doc('')
  let ended = 0
  endsGesture(win as unknown as globalThis.Window, () => (ended += 1))
  win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp' }))
  expect(ended).toBe(0)
})

test('the Pinned menu ends its reorder drag through endsGesture, and clears it when the menu opens or closes', () => {
  const source = readFileSync(join(import.meta.dir, '../src/canvas/PinnedPlaces.tsx'), 'utf8')
  expect(source).toContain('endsGesture(')
  expect(source).toMatch(/onOpenChange=\{\(open\) => \{\s*setDragging\(null\)/)
})

/* Reading text the person can select and copy: chrome around it, a block of it, a field. */
const READING_PAGE =
  '<header id="bar"><button id="press">Pinned</button></header>' +
  '<ul><li data-reading id="item">Diff Viewer is retired and still installed. Uninstall it?</li><li data-reading id="next">2 worktrees are on the disk</li></ul>' +
  '<div class="react-grid-item" id="canvas"><p id="body">row 0</p></div><input id="q" value="query">'

function selectFrom(d: Document, anchor: Node, anchorOffset: number, focus: Node, focusOffset: number) {
  const selection = d.getSelection()!
  selection.removeAllRanges()
  selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
  return selection
}

test('a selection starts only in reading text or a field, never on chrome or the canvas', () => {
  const d = doc(READING_PAGE).document as unknown as Document
  expect(mayStartSelection(d.querySelector('#item')!.firstChild)).toBe(true)
  expect(mayStartSelection(d.querySelector('#q'))).toBe(true)
  expect(mayStartSelection(d.querySelector('#press'))).toBe(false)
  expect(mayStartSelection(d.querySelector('#body')!.firstChild)).toBe(false)
})

test('a drag from an Inbox item’s words out across the kehikko is cut back to that item', () => {
  const d = doc(READING_PAGE).document as unknown as Document
  const words = d.querySelector('#item')!.firstChild!
  const selection = selectFrom(d, words, 15, d.querySelector('#body')!.firstChild!, 3)
  expect(confineSelection(d)).toBe('clamped')
  expect(selection.toString()).toBe('retired and still installed. Uninstall it?')
  expect(d.querySelector('#item')!.contains(selection.focusNode)).toBe(true)

  /* Dragged upward, out over the bar: cut back to the item's start. */
  selectFrom(d, words, 15, d.querySelector('#press')!.firstChild!, 0)
  expect(confineSelection(d)).toBe('clamped')
  expect(d.getSelection()!.toString()).toBe('Diff Viewer is ')

  /* Inside the item it is the person's own, and kept. */
  selectFrom(d, words, 0, words, 11)
  expect(confineSelection(d)).toBe('kept')
  expect(d.getSelection()!.toString()).toBe('Diff Viewer')
})

test('a selection that started outside every reading block (select all) is taken away', () => {
  const d = doc(READING_PAGE).document as unknown as Document
  selectFrom(d, d.querySelector('#press')!.firstChild!, 0, d.querySelector('#body')!.firstChild!, 3)
  expect(confineSelection(d)).toBe('cleared')
  expect(d.getSelection()!.isCollapsed).toBe(true)
})

test('guardSelection: selectstart on chrome is cancelled, in reading text it is not; a press on chrome clears the selection', () => {
  const win = doc(READING_PAGE)
  const d = win.document as unknown as Document
  const stop = guardSelection(win as unknown as globalThis.Window)
  const starting = (selector: string) => {
    const event = new win.Event('selectstart', { bubbles: true, cancelable: true })
    win.document.querySelector(selector)!.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect(starting('#press')).toBe(true)
  expect(starting('#body')).toBe(true)
  expect(starting('#item')).toBe(false)

  const words = d.querySelector('#item')!.firstChild!
  selectFrom(d, words, 0, words, 11)
  win.document.querySelector('#item')!.dispatchEvent(new win.Event('pointerdown', { bubbles: true }))
  expect(d.getSelection()!.toString()).toBe('Diff Viewer')
  win.document.querySelector('#press')!.dispatchEvent(new win.Event('pointerdown', { bubbles: true }))
  expect(d.getSelection()!.isCollapsed).toBe(true)
  stop()
})

test('the host’s reading text is marked: Inbox items, messages, trouble, notices, release notes, a module’s cover and details', () => {
  for (const file of ['InboxCount', 'Messages', 'Trouble', 'Notice', 'ReleaseNotes', 'Conditions', 'Start', 'ModuleDetails', 'UpdateRow']) {
    const source = readFileSync(join(import.meta.dir, `../src/canvas/${file}.tsx`), 'utf8')
    expect([file, source.includes('data-reading')]).toEqual([file, true])
  }
})

/*
 * WebKit takes the focus off the focused element when the page's selection is taken away (`removeAllRanges`):
 * Escape on "Reload this kehikko" after a drag out of it, or on the footer's kehikko switcher after its menu
 * closed, left the keyboard on the body (#936's catcher, `focus-not-lost`). Taking a stray selection away keeps
 * the focus where it was, and handing it back raises no tooltip (`data-quiet-focus`, `Hint.tsx`).
 */
function blursLikeWebKit(d: Document) {
  const selection = d.getSelection()!
  const take = selection.removeAllRanges.bind(selection)
  selection.removeAllRanges = () => {
    take()
    ;(d.activeElement as HTMLElement | null)?.blur()
  }
}

test('taking a stray selection away keeps the focus on the control that had it, without its tooltip', () => {
  const win = doc(READING_PAGE)
  const d = win.document as unknown as Document
  const press = d.querySelector('#press') as HTMLButtonElement
  const quiet: (string | undefined)[] = []
  press.addEventListener('focus', () => quiet.push(press.dataset.quietFocus))
  blursLikeWebKit(d)
  const stray = (focused: boolean) => {
    selectFrom(d, press.firstChild!, 0, d.querySelector('#body')!.firstChild!, 3)
    if (focused) press.focus()
    quiet.length = 0
  }

  /* Escape */
  stray(true)
  expect(clearStraySelection(d)).toBe(true)
  expect(d.activeElement).toBe(press)
  expect(quiet).toEqual([''])
  expect(press.dataset.quietFocus).toBeUndefined()

  /* A selection that reached out of every reading block */
  stray(true)
  expect(confineSelection(d)).toBe('cleared')
  expect(d.activeElement).toBe(press)

  /* A trigger that marks itself quiet stays marked. */
  press.dataset.quietFocus = 'own'
  stray(true)
  clearStraySelection(d)
  expect(d.activeElement).toBe(press)
  expect(press.dataset.quietFocus).toBe('own')

  /* Nothing focused: nothing is focused afterwards either. */
  delete press.dataset.quietFocus
  press.blur()
  stray(false)
  clearStraySelection(d)
  expect(d.activeElement).toBe(d.body)
})
