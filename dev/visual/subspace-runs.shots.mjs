/*
 * Screenshots of Project settings › Sub-space runs (#700): its own page in the project's window, and the same page as
 * an agent's jump opens it with At work at once lit, at 900 (the nav beside the page, 208 pixels wide), 380, 280 and
 * 200 pixels, light and dark. Drawn by Vite from `dev/visual/subspace-runs.html`, with the real theme and components;
 * run in GitHub Actions (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * At every width it also fails when the page scrolls sideways, a tab's title is cut short, or a limit's field is
 * drawn outside the window.
 *
 *     node dev/visual/subspace-runs.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-subspace-runs-shots')
const WIDTHS = [900, 380, 280, 200]
const THEMES = ['light', 'dark']
const STATES = ['page', 'lit']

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
      const page = await browser.newPage({ viewport: { width, height: 720 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/subspace-runs.html?state=${state}&theme=${theme}`)
        await page.locator('[data-parents-count="atWork"]').waitFor({ state: 'visible', timeout: 30_000 })
        if (state === 'lit') await page.locator('[data-settings-target="sub-space-at-work"][data-lit]').waitFor({ timeout: 10_000 })
        const name = `${state}-${width}-${theme}`
        const fit = await page.evaluate((w) => {
          const tabs = [...document.querySelectorAll('[role="tab"]')]
          const cut = tabs.filter((one) => one.scrollWidth > one.clientWidth + 1).map((one) => one.textContent)
          const fields = [...document.querySelectorAll('[data-parents-count]')].map((one) => one.getBoundingClientRect().right)
          const titles = tabs.map((one) => one.textContent)
          return { scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth, cut, right: Math.max(0, ...fields), runsTab: titles.includes('Sub-space runs'), w }
        }, width)
        if (fit.scrolls || fit.cut.length || fit.right > width || !fit.runsTab) failures.push(`${name}: ${JSON.stringify(fit)}`)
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
  console.error(`Project settings › Sub-space runs does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
