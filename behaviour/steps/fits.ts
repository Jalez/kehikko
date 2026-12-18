/** `features/fits.feature` (the screens tier): a kehikko fits the window. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { CANVAS_ROWS, COLUMNS } from '../../src/shared/fit.ts'
import type { Screens } from '../harness/page.ts'

const HALF = COLUMNS / 2
/* The canvas, as `dev/fill-to-bottom.drive.mjs` finds it for the `kehikko-fits` shots. */
const CANVAS = 'main[data-canvas]'
/* A window as a person might have it: a laptop's, and one pushed into a corner beside another. */
const WINDOWS: Record<string, { width: number; height: number }> = { wide: { width: 1400, height: 900 }, narrow: { width: 720, height: 640 } }

export const fitsSteps = defineSteps<Screens>((define) => {
  define('Alpha and Beta side by side fill the kehikko I have open', async (w) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.host.addModule('kehikot.beta', 'Beta')
    await w.person.arrange([
      { i: 'kehikot.alpha', x: 0, y: 0, w: HALF, h: CANVAS_ROWS },
      { i: 'kehikot.beta', x: HALF, y: 0, w: HALF, h: CANVAS_ROWS },
    ])
    await w.openPage()
  })
  define('the window is {word}', async (w, window) => {
    await w.pilot.order('viewport', WINDOWS[String(window)]!)
    await w.pilot.order('settled')
    /* The canvas takes its width from what it measures of itself (`useRects`), a moment after the window moved: give
       it that moment, at most three seconds, and let the Then say what it came to. */
    for (let tries = 0; tries < 30; tries++) {
      const now = await w.pilot.order<{ down: boolean; across: boolean }>('scrolls', { selector: CANVAS })
      if (!now.down && !now.across) break
      await Bun.sleep(100)
    }
  })
  define('the app does not scroll, down or across', async (w) => {
    expect(await w.pilot.order('scrolls', { selector: ':root' })).toEqual({ down: false, across: false })
  })
  define('the kehikko does not scroll, and shows Alpha and Beta', async (w) => {
    expect(await w.pilot.order('scrolls', { selector: CANVAS })).toEqual({ down: false, across: false })
    for (const id of ['kehikot.alpha', 'kehikot.beta']) expect(await w.pilot.order('inView', { selector: `[data-module="${id}"]` })).toBe(true)
  })
})
