import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { REVEAL_ENTER_MS, REVEAL_LEAVE_MS, REVEAL_ROW_PX, Reveals, coveredBy, focusHandlers, revealHandlers } from '../src/host/reveal.ts'

/*
 * Focus mode's reveal (`host/reveal.ts`): the header and footer show while the
 * pointer is anywhere over a container — its page or its own rows — and on focus
 * within it, debounced so that the page moving under the pointer cannot hide
 * what the pointer just revealed. With fake timers: no flicker, no loop.
 */

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

function counted() {
  const reveals = new Reveals()
  const told = { n: 0 }
  reveals.subscribe(() => void (told.n += 1))
  return { reveals, told }
}

describe('reveal on hover anywhere over the container', () => {
  test('the pointer entering the page reveals after a short wait, and leaving hides after a longer one', () => {
    const { reveals, told } = counted()
    reveals.hold('a', 'frame', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS - 1)
    expect(reveals.revealed('a')).toBe(false)
    jest.advanceTimersByTime(1)
    expect(reveals.revealed('a')).toBe(true)
    reveals.hold('a', 'frame', false)
    jest.advanceTimersByTime(REVEAL_LEAVE_MS - 1)
    expect(reveals.revealed('a')).toBe(true)
    jest.advanceTimersByTime(1)
    expect(reveals.revealed('a')).toBe(false)
    expect(told.n).toBe(2)
  })

  test('a pointer passing through on its way elsewhere reveals nothing and starts no reflow', () => {
    const { reveals, told } = counted()
    for (const id of ['a', 'b', 'c']) {
      reveals.hold(id, 'frame', true)
      jest.advanceTimersByTime(20)
      reveals.hold(id, 'frame', false)
    }
    jest.advanceTimersByTime(1000)
    expect(told.n).toBe(0)
    expect(['a', 'b', 'c'].some((id) => reveals.revealed(id))).toBe(false)
  })

  test('each container is its own', () => {
    const { reveals } = counted()
    reveals.hold('a', 'frame', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    expect(reveals.revealed('a')).toBe(true)
    expect(reveals.revealed('b')).toBe(false)
  })
})

describe('no flicker loop', () => {
  test('the page pushed down hands the pointer to the header, and the reveal holds', () => {
    const { reveals, told } = counted()
    reveals.hold('a', 'frame', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    expect(told.n).toBe(1)
    /* The reveal moved the page: its leave and the header's enter arrive together, in either order. */
    reveals.hold('a', 'frame', false)
    reveals.hold('a', 'chrome', true)
    jest.advanceTimersByTime(5000)
    expect(reveals.revealed('a')).toBe(true)
    reveals.hold('a', 'frame', true)
    reveals.hold('a', 'chrome', false)
    jest.advanceTimersByTime(5000)
    expect(reveals.revealed('a')).toBe(true)
    expect(told.n).toBe(1)
  })

  test('a resize that bounces the pointer across the boundary many times is still one change', () => {
    const { reveals, told } = counted()
    reveals.hold('a', 'frame', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    for (let n = 0; n < 50; n += 1) {
      reveals.hold('a', 'frame', false)
      jest.advanceTimersByTime(16)
      reveals.hold('a', 'frame', true)
      jest.advanceTimersByTime(16)
    }
    jest.advanceTimersByTime(5000)
    expect(told.n).toBe(1)
    expect(reveals.revealed('a')).toBe(true)
  })

  test('a leave that falls just short of the hide, then comes back, never hides', () => {
    const { reveals, told } = counted()
    reveals.hold('a', 'chrome', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    reveals.hold('a', 'chrome', false)
    jest.advanceTimersByTime(REVEAL_LEAVE_MS - 10)
    reveals.hold('a', 'frame', true)
    jest.advanceTimersByTime(REVEAL_LEAVE_MS * 4)
    expect(told.n).toBe(1)
  })
})

describe('the pointer is in one place', () => {
  test('a container that was never told the pointer left its rows hides when it leaves the page', () => {
    const { reveals } = counted()
    reveals.hold('a', 'chrome', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    /* The cover over the page went, and the page is under the pointer: no leave of the rows is said. */
    reveals.hold('a', 'frame', true)
    reveals.hold('a', 'frame', false)
    jest.advanceTimersByTime(REVEAL_LEAVE_MS)
    expect(reveals.revealed('a')).toBe(false)
  })

  test('the keyboard in the container holds it whatever the pointer does', () => {
    const { reveals } = counted()
    reveals.hold('a', 'focus', true)
    reveals.hold('a', 'chrome', true)
    reveals.hold('a', 'frame', true)
    reveals.hold('a', 'frame', false)
    jest.advanceTimersByTime(5000)
    expect(reveals.revealed('a')).toBe(true)
  })

  test('the same hold said again on every move does not start the wait over', () => {
    const { reveals } = counted()
    for (let n = 0; n < 4; n += 1) {
      reveals.hold('a', 'chrome', true)
      jest.advanceTimersByTime(REVEAL_ENTER_MS / 4)
    }
    expect(reveals.revealed('a')).toBe(true)
  })
})

describe('focus', () => {
  test('focus within the container holds the reveal while the pointer is gone, and focus moving inside keeps it', () => {
    const { reveals } = counted()
    const box = { contains: (node: unknown) => node === 'inside' } as unknown as Element
    const on = focusHandlers(reveals, 'a') as { onFocus(): void; onBlur(event: { currentTarget: Element; relatedTarget: unknown }): void }
    on.onFocus()
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    expect(reveals.revealed('a')).toBe(true)
    on.onBlur({ currentTarget: box, relatedTarget: 'inside' })
    jest.advanceTimersByTime(REVEAL_LEAVE_MS * 2)
    expect(reveals.revealed('a')).toBe(true)
    on.onBlur({ currentTarget: box, relatedTarget: null })
    jest.advanceTimersByTime(REVEAL_LEAVE_MS)
    expect(reveals.revealed('a')).toBe(false)
  })

  test('outside focus mode nothing is attached', () => {
    expect(revealHandlers(null, 'a', 'frame')).toEqual({})
    expect(focusHandlers(null, 'a')).toEqual({})
  })

  test('a container that goes away lets go of its reveal', () => {
    const { reveals, told } = counted()
    reveals.hold('a', 'frame', true)
    jest.advanceTimersByTime(REVEAL_ENTER_MS)
    reveals.forget('a')
    expect(reveals.revealed('a')).toBe(false)
    jest.advanceTimersByTime(5000)
    expect(told.n).toBe(2)
  })
})

describe('the stylesheet pushes, never covers', () => {
  const css = readFileSync(join(import.meta.dir, '..', 'src', 'index.css'), 'utf8')
  const start = css.indexOf(":is(.react-grid-item, [data-appearance-stage]) [data-rows='hide'] > .container-reveal")
  const end = css.indexOf('/* No fade while a container is being dragged.')
  const rules = css.slice(start, end)

  test('the header and footer rows stay in the column: no absolute positioning, no layer over the page', () => {
    expect(start).toBeGreaterThan(0)
    expect(rules).not.toMatch(/position:\s*absolute/)
    expect(rules).not.toMatch(/z-index/)
    expect(rules).toContain('.container-footer-reveal')
  })

  test('hidden is no height at all; revealed is one row; an open menu and focus within keep it', () => {
    expect(rules).toMatch(/height:\s*0;/)
    expect(rules).toMatch(/\[data-revealed\], :focus-within, :has\(\[data-slot='dropdown-menu-trigger'\]\[data-state='open'\]\)\)[^{]*\{\s*height:\s*2rem;/)
  })

  test('one short height transition, and none where motion is asked to be less', () => {
    expect(rules).toMatch(/transition:\s*height 1\d\dms/)
    expect(rules).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*container-footer-reveal[\s\S]*transition:\s*none/)
  })

  test('folded keeps its header; selected keeps its header; folded to two rows keeps its footer', () => {
    expect(rules).toContain(':not([data-collapsed]):not([data-selected])')
    expect(rules).toContain(".container-footer-reveal:not([data-collapsed])")
  })

  test('only a container whose rows hide hides them: the rules are scoped to data-rows, never to the page-wide mode', () => {
    expect(rules).not.toContain('.focus-mode')
    for (const rule of rules.match(/[^{}]+\{[^}]*height:\s*0;[^}]*\}/g) ?? []) expect(rule).toContain("[data-rows='hide']")
  })
})

describe('over: a module that says reveal: over is drawn over, never resized (protocol 2.42.0)', () => {
  const css = readFileSync(join(import.meta.dir, '..', 'src', 'index.css'), 'utf8')
  const start = css.indexOf('/*\n * Over: the one exception to the push')
  const over = css.slice(start, css.indexOf('}', css.indexOf("[data-reveal='over'] > .container-footer-reveal")) + 1)

  test('only a container marked over takes its hiding rows out of the column, over the page', () => {
    expect(start).toBeGreaterThan(0)
    expect(over).toMatch(/\.react-grid-item \[data-rows='hide'\]\[data-reveal='over'\] > \.container-reveal:not\(\[data-collapsed\]\):not\(\[data-selected\]\):not\(\[data-tiled\]\) \{[^}]*position:\s*absolute;[^}]*top:\s*0;/)
    expect(over).toMatch(/\.react-grid-item \[data-rows='hide'\]\[data-reveal='over'\] > \.container-footer-reveal:not\(\[data-collapsed\]\) \{[^}]*position:\s*absolute;[^}]*bottom:\s*0;/)
    /* Every absolute rule in the sheet's reveal rules is scoped to over. */
    for (const rule of css.match(/[^{}]+\{[^}]*position:\s*absolute[^}]*\}/g) ?? []) {
      if (rule.includes('container-reveal') || rule.includes('container-footer-reveal')) expect(rule).toContain("[data-reveal='over']")
    }
  })

  test('the row the rows grow to is the row the page is told about', () => {
    expect(REVEAL_ROW_PX).toBe(32)
    expect(css).toMatch(/\{\s*height:\s*2rem;/)
  })

  test('what the page is told: nothing while hidden or pushed; each row that hides covers its own edge', () => {
    expect(coveredBy(null, true)).toEqual({ top: 0, bottom: 0 })
    expect(coveredBy({ header: true, footer: true }, false)).toEqual({ top: 0, bottom: 0 })
    expect(coveredBy({ header: true, footer: true }, true)).toEqual({ top: 32, bottom: 32 })
    expect(coveredBy({ header: false, footer: true }, true)).toEqual({ top: 0, bottom: 32 })
    expect(coveredBy({ header: true, footer: false }, true)).toEqual({ top: 32, bottom: 0 })
  })
})
