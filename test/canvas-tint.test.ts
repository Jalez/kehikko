import { Window } from 'happy-dom'
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { clearStraySelection, endsGesture } from '../src/host/gestures.ts'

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

test('fields and quoted text stay selectable inside that chrome', () => {
  const rule = css.match(/\n {2}([^{}]*textarea[^{}]*)\{([^}]*)\}/)
  expect(rule?.[1]).toContain('input')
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
