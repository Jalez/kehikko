import { Window } from 'happy-dom'
import { expect, test } from 'bun:test'

import { watchUi } from './invariants.js'

/*
 * axe's colour contrast is read on a still page (`runAxe` in `test/ui/invariants.js`): a fade that begins while axe
 * reads (focus mode's header revealing as the pointer moves on) blends the text with what is behind it, a contrast no
 * still page has. A read during which something began to move is thrown away and read again once the page is still.
 */

/** A page with a stand-in axe that says the breadcrumb fails contrast whenever it is asked. */
function page(fadesDuringRead: number) {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = '<header><button><span id="crumb">project-a</span></button></header>'
  let reads = 0
  ;(win as unknown as { axe: unknown }).axe = {
    run: async () => {
      reads += 1
      const crumb = win.document.getElementById('crumb')
      if (reads <= fadesDuringRead) crumb?.dispatchEvent(new win.Event('transitionrun', { bubbles: true }))
      return { violations: [{ id: 'color-contrast', impact: 'serious', help: 'contrast', nodes: [{ element: crumb, target: ['#crumb'] }] }] }
    },
  }
  const watched = watchUi(win as unknown as Parameters<typeof watchUi>[0], () => {})
  return { watched, reads: () => reads }
}

const contrast = async (watched: { flush(): Promise<{ rule: string; detail: string }[]> }) => (await watched.flush()).filter((one) => one.rule === 'axe:color-contrast')

test('a still page is read once, and what axe found is kept', async () => {
  const { watched, reads } = page(0)
  expect(await contrast(watched)).toHaveLength(1)
  expect(reads()).toBe(1)
})

test('a read during which a fade began is read again once the page is still, and only that read counts', async () => {
  const { watched, reads } = page(1)
  expect(await contrast(watched)).toHaveLength(1)
  expect(reads()).toBe(2)
})

test('a page that never stops moving is read at most three times, and what is found says it did not settle', async () => {
  const { watched, reads } = page(99)
  const found = await contrast(watched)
  expect(found).toHaveLength(1)
  expect(found[0]?.detail).toContain('did not settle')
  expect(reads()).toBe(3)
})

/*
 * WebKit after a long task: the transition is over for `getAnimations`, but the styles are the last drawn frame's until
 * the next one (focus-reveal-browser, "Wide" at 1.41:1, 5% of the way from dark to light). `dev/axe-still.drive.mjs`
 * does it in the real engine; here the colour lands in a frame.
 */
test('a page that stopped moving is read only once that has been drawn', async () => {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = '<footer><span id="words">Wide</span></footer>'
  let moving = true
  let drawn = false
  Object.assign(win.document, {
    getAnimations: () => {
      if (!moving) return []
      return [{ playState: 'running', effect: { getComputedTiming: () => ({ iterations: 1, endTime: 150 }) } }]
    },
  })
  setTimeout(() => {
    moving = false
    win.requestAnimationFrame(() => (drawn = true))
  }, 600)
  ;(win as unknown as { axe: unknown }).axe = {
    run: async () => ({ violations: drawn ? [] : [{ id: 'color-contrast', impact: 'serious', help: 'contrast', nodes: [{ element: win.document.getElementById('words'), target: ['#words'] }] }] }),
  }
  expect(await contrast(watchUi(win as unknown as Parameters<typeof watchUi>[0], () => {}))).toHaveLength(0)
})

/*
 * A container fading in is under an ancestor whose computed opacity is under 1 (place-in-gaps: two read at 2%, #050505
 * on black). A contrast found under it is read again once it is opaque; one that stays translucent is what a person
 * sees, and is kept.
 */
function fading(opaqueAfterReads: number) {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = '<section id="box" style="opacity: 0.02"><p id="words">a container</p></section>'
  const box = win.document.getElementById('box') as unknown as { style: { opacity: string } }
  let reads = 0
  ;(win as unknown as { axe: unknown }).axe = {
    run: async () => {
      reads += 1
      const words = win.document.getElementById('words')
      const translucent = box.style.opacity !== '1'
      /* The fade goes on after axe answers. */
      if (reads >= opaqueAfterReads) setTimeout(() => (box.style.opacity = '1'), 50)
      return { violations: translucent ? [{ id: 'color-contrast', impact: 'serious', help: 'contrast', nodes: [{ element: words, target: ['#words'] }] }] : [] }
    },
  }
  const watched = watchUi(win as unknown as Parameters<typeof watchUi>[0], () => {})
  return { watched, reads: () => reads }
}

test('a contrast read under a container still fading in is read again once it is opaque, and is not kept', async () => {
  const { watched, reads } = fading(1)
  expect(await contrast(watched)).toHaveLength(0)
  expect(reads()).toBe(2)
})

test('words under something that stays translucent are what a person sees: read at most three times, and kept', async () => {
  const { watched, reads } = fading(99)
  expect(await contrast(watched)).toHaveLength(1)
  expect(reads()).toBe(3)
}, 15_000)

/*
 * A module's container that is still connecting has its cover up over its header, and axe read the header's text and
 * the cover's own blended (space-lifecycle-browser, 15 "NEW axe:color-contrast" on a run where every step passed).
 * Contrast inside a covered container is not judged; once the cover is gone it is, and other rules always are.
 */
function covered(withCover: boolean) {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = `<div data-module="kehikot.alpha"><span id="name" data-testid="header-name">Alpha</span>${
    withCover ? '<div role="status" data-testid="module-cover"><p id="connecting">Connecting…</p></div>' : ''
  }</div><header><span id="crumb">project-a</span></header>`
  const at = (id: string) => win.document.getElementById(id)
  ;(win as unknown as { axe: unknown }).axe = {
    run: async () => ({
      violations: [
        { id: 'color-contrast', impact: 'serious', help: 'contrast', nodes: [at('name'), at('connecting'), at('crumb')].filter(Boolean).map((element) => ({ element, target: ['#x'] })) },
        { id: 'button-name', impact: 'critical', help: 'name', nodes: [{ element: at('name'), target: ['#name'] }] },
      ],
    }),
  }
  return watchUi(win as unknown as Parameters<typeof watchUi>[0], () => {})
}

test('contrast inside a container whose cover is up is not judged; outside it, and every other rule, still is', async () => {
  const found = await covered(true).flush()
  expect(found.filter((one) => one.rule === 'axe:color-contrast')).toHaveLength(1)
  expect(found.filter((one) => one.rule === 'axe:button-name')).toHaveLength(1)
})

test('once the cover is gone, the container’s contrast is judged again', async () => {
  const found = await covered(false).flush()
  expect(found.filter((one) => one.rule === 'axe:color-contrast')).toHaveLength(2)
})

/*
 * kehikko-fits is judged where the layout comes to rest: right after the window changes size the grid lays out again a
 * few frames later, and a check in between reads the old size. A container outside the canvas is measured again for
 * at most 2 s; one that never comes inside is said, and never skipped.
 */
function canvas(relaysOutAfterMs: number | null) {
  const win = new Window({ url: 'http://localhost/' })
  win.document.body.innerHTML = '<main data-canvas><div class="react-grid-layout"><div class="react-grid-item"><div data-module="a">A</div></div></div></main>'
  const doc = win.document
  const box = (el: unknown, left: number, top: number, right: number, bottom: number) => {
    const rect = { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top }
    Object.assign(el as object, { getBoundingClientRect: () => rect, getClientRects: () => [rect] })
  }
  const main = doc.querySelector('main')
  box(main, 0, 32, 1280, 492)
  Object.defineProperties(main, { clientWidth: { value: 1280 }, clientHeight: { value: 460 }, clientLeft: { value: 0 }, clientTop: { value: 0 } })
  /* Still at the height of the window it had before (a 763 px canvas). */
  box(doc.querySelector('[data-module="a"]'), 8, 40, 106, 787)
  const watched = watchUi(win as unknown as Parameters<typeof watchUi>[0], () => {})
  win.dispatchEvent(new win.Event('resize'))
  if (relaysOutAfterMs !== null) setTimeout(() => box(doc.querySelector('[data-module="a"]'), 8, 40, 106, 484), relaysOutAfterMs)
  return watched
}
const fits = async (watched: { flush(): Promise<{ rule: string; detail: string }[]> }) => (await watched.flush()).filter((one) => one.rule === 'kehikko-fits')

test('a grid that lays out again for the new window size within 2 s is judged where it lands, and fits', async () => {
  expect(await fits(canvas(300))).toEqual([])
})

test('a grid that never lays out again fails, and says it did not settle', async () => {
  const found = await fits(canvas(null))
  expect(found).toHaveLength(1)
  expect(found[0]?.detail).toContain('did not settle')
}, 15000)
