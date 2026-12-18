/*
 * Screenshots of a space's own kehikko in its own border (the person, 18 Dec 2026): the space picker opened at Web —
 * Web's own kehikko bordered and marked as on screen, its sub-spaces' bordered — and the pinned places, drawn by the
 * same row: Sign in onto its own kehikko (bordered), Web onto another (no border), and a pin whose space is gone. At
 * 900, 380, 280 and 200 pixels, light and dark. Drawn by Vite from `dev/visual/own-kehikko.html`, with the real theme and
 * components; run in GitHub Actions (`.github/workflows/visual.yml`), which keeps the pictures as an artifact.
 *
 * At every width it also fails when the page scrolls sideways, a row's button is cut off, or an own kehikko is not
 * drawn with a border (its mark has no visible border, or is not shown at all).
 *
 *     node dev/visual/own-kehikko.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-own-kehikko-shots')
/* 900: wide enough that every kehikko is said by name; under 480 an own kehikko is its bordered mark alone. */
const WIDTHS = [900, 380, 280, 200]
const THEMES = ['light', 'dark']

/** Each list: its address, and how to open it. */
const LISTS = {
  spaces: { query: 'list=spaces', ready: '[data-space-row="web/signin"]', reach: async () => {} },
  pinned: {
    query: 'list=pinned',
    ready: '[data-testid="pinned-menu"]',
    reach: async (page) => {
      await page.locator('[data-testid="pinned-menu"]').click()
      await page.locator('[data-pinned="1"]').waitFor({ state: 'visible', timeout: 5000 })
      await page.locator('[data-pinned="1"]').hover()
    },
  },
}

mkdirSync(OUT, { recursive: true })
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const address = server.httpServer?.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const { chromium } = await import('playwright-core')
const browser = await chromium.launch()
const failures = []
let shots = 0
try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 480 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const [list, { query, ready, reach }] of Object.entries(LISTS)) {
        await page.goto(`${origin}/dev/visual/own-kehikko.html?${query}&theme=${theme}`)
        await page.locator(ready).first().waitFor({ state: 'visible', timeout: 30_000 })
        await reach(page)
        const name = `${list}-${width}-${theme}`
        const fit = await page.evaluate(() => {
          const rights = [...document.querySelectorAll('[data-space-row] button')].map((one) => one.getBoundingClientRect().right)
          /* Every own kehikko is drawn, with a border that shows. */
          const owns = [...document.querySelectorAll('[data-space-row] [data-kehikko-own]')].map((one) => {
            const style = getComputedStyle(one)
            const box = one.getBoundingClientRect()
            return { name: one.getAttribute('data-space-kehikko'), drawn: box.width > 0 && box.height > 0, border: parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' }
          })
          return { scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth, right: Math.max(0, ...rights), owns }
        })
        if (fit.scrolls || fit.right > width) failures.push(`${name}: ${JSON.stringify({ scrolls: fit.scrolls, right: fit.right })}`)
        if (!fit.owns.length) failures.push(`${name}: no own kehikko is marked`)
        for (const own of fit.owns) if (!own.drawn || !own.border) failures.push(`${name}: ${own.name} is not drawn in a border of its own (${JSON.stringify(own)})`)
        await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
        shots += 1
      }
      await page.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`${shots} screenshots in ${OUT}`)
if (failures.length) {
  console.error(`A space's own kehikko does not show:\n${failures.join('\n')}`)
  process.exit(1)
}
