/*
 * Screenshots of a module's signal (protocol 2.197.0) in a container's header (`src/canvas/SignalRun.tsx`): an agent
 * module saying "1 other working" ("1" where it is narrow), at 600, 380, 280 and 200 pixels, open and folded, light and dark, and the same header
 * without it. Drawn by Vite from `dev/visual/header-signal.html` with the real `ContainerHeader`; run in GitHub
 * Actions (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * At every width it fails when the header is more than one row, scrolls sideways, the signal is cut off by the edge
 * or its text is cut, or the name has less room than `NAME_FLOOR` (or than it has without the signal, where that
 * is less).
 *
 *     node dev/visual/header-signal.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory; CHROME_PATH=<a Chromium>
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-header-signal-shots')
const WIDTHS = [600, 380, 280, 200]
const THEMES = ['light', 'dark']
const FOLDS = [false, true]
/** The fewest pixels the name keeps beside the signal, or what it has without one where that is less: "Claude" whole. */
const NAME_FLOOR = 40

mkdirSync(OUT, { recursive: true })
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const address = server.httpServer?.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const { chromium } = await import('playwright-core')
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const failures = []
/** The name's width without a signal, by width and fold: what it is held to where that is under the floor. */
const without = new Map()
let shots = 0
try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 48 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const folded of FOLDS) {
        for (const signal of [false, true]) {
          await page.goto(`${origin}/dev/visual/header-signal.html?theme=${theme}&folded=${folded ? 1 : 0}&signal=${signal ? 1 : 0}`)
          await page.locator('header.container-grip').waitFor({ state: 'visible', timeout: 30_000 })
          const name = `${signal ? 'signal' : 'none'}-${width}${folded ? '-folded' : ''}-${theme}`
          const fit = await page.evaluate(() => {
            const header = document.querySelector('header.container-grip')
            const box = header.getBoundingClientRect()
            const signal = document.querySelector('[data-signal-run]')
            const words = signal?.querySelector('[data-signal-words]')
            const named = document.querySelector('[data-testid="header-name"]')
            return {
              height: Math.round(box.height),
              scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              signal: signal ? { right: signal.getBoundingClientRect().right, words: words?.textContent ?? '', cut: (words?.scrollWidth ?? 0) > (words?.clientWidth ?? 0) + 1 } : null,
              name: named ? named.getBoundingClientRect().width : 0,
            }
          })
          if (fit.height > 32 || fit.scrolls) failures.push(`${name}: not one row (${JSON.stringify(fit)})`)
          if (signal && (!fit.signal || fit.signal.right > width || !fit.signal.words || fit.signal.cut)) failures.push(`${name}: the signal is not whole in the row (${JSON.stringify(fit)})`)
          if (!signal && fit.signal) failures.push(`${name}: a signal nobody declared`)
          const key = `${width}${folded}`
          if (!signal) without.set(key, fit.name)
          else if (fit.name + 0.5 < Math.min(NAME_FLOOR, without.get(key) ?? NAME_FLOOR)) failures.push(`${name}: the name has ${fit.name}px (${without.get(key)}px without the signal)`)
          await page.screenshot({ path: join(OUT, `${name}.png`) })
          shots += 1
        }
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
  console.error(`The signal does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
