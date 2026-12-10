/*
 * Screenshots of "Record performance" (`src/canvas/PerfRecording.tsx`, Settings › About › Diagnostics) in each of its
 * states — before the press, recording with its countdown and Stop early, saving, saved with Reveal and Copy summary,
 * and failed — at 380, 280 and 200 pixels, light and dark. Drawn by Vite from `dev/visual/perf-recording.html`, with the
 * real theme and components; run in GitHub Actions (`.github/workflows/visual.yml`), which keeps the pictures as an
 * artifact to be looked at.
 *
 * At every width it also fails when the row scrolls sideways or a button is cut off.
 *
 *     node dev/visual/perf-recording.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-perf-recording-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const STATES = ['idle', 'recording', 'saving', 'saved', 'failed']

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
      const page = await browser.newPage({ viewport: { width, height: 420 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/perf-recording.html?state=${state}&theme=${theme}`)
        await page.locator('[data-perf-press]').waitFor({ state: 'visible', timeout: 30_000 })
        if (state === 'recording') await page.locator('[data-perf-left]').waitFor({ state: 'visible', timeout: 5000 })
        if (state === 'saved') await page.locator('[data-perf-saved]').waitFor({ state: 'visible', timeout: 5000 })
        const name = `${state}-${width}-${theme}`
        /* Nothing scrolls sideways, and every button is drawn whole inside the window. */
        const fit = await page.evaluate(() => {
          const root = document.querySelector('[data-perf-recording]')
          const rights = [...document.querySelectorAll('[data-perf-recording] button')].map((one) => one.getBoundingClientRect().right)
          return { scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth, right: Math.max(0, ...rights), box: root?.getBoundingClientRect().right ?? Infinity }
        })
        if (fit.scrolls || fit.right > width || fit.box > width) failures.push(`${name}: ${JSON.stringify(fit)}`)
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
  console.error(`Record performance does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
