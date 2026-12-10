/*
 * Screenshots of a module's update in the module list ("Kehikko modules"): an offer with its one-line gist and
 * "What's new", several releases in between, the notes being read, the notes that could not be read, and a module
 * just updated with its "Updated" badge (its tooltip open) — at 380, 280 and 200 pixels, light and dark. Drawn by Vite
 * from `dev/visual/module-updates.html` with the real theme and components; run in GitHub Actions
 * (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * At every width it fails when the page scrolls sideways, when the update line or "What's new" is not inside the
 * module's own row, or when "What's new" is cut off.
 *
 *     node dev/visual/module-updates.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-module-updates-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const STATES = ['offer', 'several', 'reading', 'failed', 'updated']
/* What each state must show inside the module's row. */
const MUST = {
  offer: '[data-testid="updates-gist"]',
  several: '[data-testid="updates-gist"]',
  reading: '[data-testid="updates-gist-reading"]',
  failed: '[data-testid="updates-gist-failed"]',
  updated: '[data-module-updated]',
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
      const page = await browser.newPage({ viewport: { width, height: 360 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/module-updates.html?state=${state}&theme=${theme}`)
        await page.locator('[data-shot-page]').waitFor({ state: 'visible', timeout: 30_000 })
        const row = page.locator('[data-module-row="kehikot.example"]')
        await row.locator(MUST[state]).waitFor({ state: 'visible', timeout: 5000 })
        if (state === 'updated') await row.locator('[data-module-updated]').focus()
        const name = `${state}-${width}-${theme}`
        const fit = await page.evaluate(() => {
          const row = document.querySelector('[data-module-row="kehikot.example"]')
          const whatsNew = document.querySelector('[data-testid="updates-whats-new"]')
          const change = document.querySelector('[data-inline-update-change]')
          return {
            scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            inside: Boolean(row && whatsNew && change && row.contains(whatsNew) && row.contains(change)),
            right: whatsNew ? whatsNew.getBoundingClientRect().right : 0,
          }
        })
        if (fit.scrolls || !fit.inside || fit.right > width) failures.push(`${name}: ${JSON.stringify(fit)}`)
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
  console.error(`A module's update does not sit in its row:\n${failures.join('\n')}`)
  process.exit(1)
}
