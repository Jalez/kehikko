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

const contrast = async (watched: { flush(): Promise<{ rule: string }[]> }) => (await watched.flush()).filter((one) => one.rule === 'axe:color-contrast')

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

test('a page that never stops moving is read at most three times and nothing is made of a moving page', async () => {
  const { watched, reads } = page(99)
  expect(await contrast(watched)).toHaveLength(0)
  expect(reads()).toBe(3)
})
