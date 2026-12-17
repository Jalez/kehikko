import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { hiddenFrame } from '@/canvas/Frames.tsx'
import { boxStyle, keeper, scrollsAgain, seenStyle, UNMEASURED } from '@/host/frameBox.ts'

/*
 * A page scrolled down whose wrapper is hidden with `visibility` and then shown is composited empty in WebKit until
 * it is scrolled (`frameBox.ts`; caught in a real WKWebView by `frames-wkwebview` in visual.yml). These hold the rule
 * that prevents it, and the kept box that spares a module the reflow and resize of a collapse.
 */

const here = { x: 40, y: 60, width: 380, height: 600 }

describe('where a page is drawn', () => {
  test('at its container’s body while it has one', () => {
    const box = keeper()
    expect(box(here)).toEqual(here)
    expect(box({ ...here, x: 90 })).toEqual({ ...here, x: 90 })
  })

  test('at the last box it had while its container is off screen: never 0×0', () => {
    const box = keeper()
    box(here)
    expect(box(null)).toEqual(here)
    expect(box(null)).toEqual(here)
  })

  test('never measured, it is held hidden at a box of a sane size, not 0×0', () => {
    const box = keeper()
    expect(box(null)).toBe(UNMEASURED)
    expect(UNMEASURED.width).toBeGreaterThan(0)
    expect(UNMEASURED.height).toBeGreaterThan(0)
    expect(box(here)).toEqual(here)
  })

  test('the same object while nothing moved, so nothing is written or laid out', () => {
    const box = keeper()
    const first = box(here)
    expect(box({ ...here })).toBe(first)
    expect(box(null)).toBe(first)
    expect(box({ ...here })).toBe(first)
  })

  test('placed by transform, sized by width and height', () => {
    expect(boxStyle(here)).toEqual({ transform: 'translate(40px, 60px)', width: 380, height: 600 })
  })

  test('hidden by opacity, never visibility', () => {
    expect(seenStyle(true)).toEqual({ opacity: 1, clipPath: 'none' })
    expect(seenStyle(false)).toEqual({ opacity: 0, clipPath: 'inset(100%)' })
  })

  /* Both found by `dev/containers-scroll.drive.mjs` in a real WKWebView, which is what proves them. */
  test('hidden, it is clipped out of the wheel’s way; fading out of a glide, it is still drawn', () => {
    expect(seenStyle(false, true).clipPath).toBe('none')
    expect(seenStyle(true, true).clipPath).toBe('none')
  })

  test('given back to the pointer, its iframe is laid out again and left able to scroll', () => {
    const said: string[] = []
    const frame = { setAttribute: (name: string, value: string) => said.push(`${name}=${value}`), get offsetWidth() { said.push('laid out'); return 1 } }
    scrollsAgain(frame as unknown as HTMLIFrameElement)
    expect(said).toEqual(['scrolling=no', 'laid out', 'scrolling=auto'])
    expect(() => scrollsAgain(null)).not.toThrow()
    expect(readFileSync('src/canvas/Frames.tsx', 'utf8')).toContain('if (reached) scrollsAgain(')
  })

  test('every page goes through the one wrapper and the one rule, and nothing nudges its paint', () => {
    const src = readFileSync('src/canvas/Frames.tsx', 'utf8')
    expect(src).toContain('<FrameBox')
    expect(src).toContain('useRef(keeper()).current(rect)')
    expect(src).toContain('...seenStyle(seen, glide !== null)')
    expect(src).not.toMatch(/rect\?\.(width|height) \?\? 0/)
    expect(src).not.toMatch(/visibility:/)
    expect(src).not.toContain('Repaint')
  })
})

describe('a page under a loading cover or hidden', () => {
  test('is not focusable or clickable', () => {
    expect(hiddenFrame(false)).toEqual({ inert: true, 'aria-hidden': true })
    expect(hiddenFrame(true)).toEqual({})
    const src = readFileSync('src/canvas/Frames.tsx', 'utf8')
    expect(src).toContain('const reached = seen && moving === null && !still')
    expect(src).toContain("pointerEvents: reached ? 'auto' : 'none'")
    expect(src).toContain('{...hiddenFrame(seen && !still)}')
  })
})
