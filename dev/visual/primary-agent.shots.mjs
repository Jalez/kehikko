/*
 * Screenshots of where a person chooses a kehikko's primary agent (#632): the kehikko menu with the Settings action,
 * Kehikko settings › Agents with no agent on the kehikko and with three and none primary, and the question that asks by
 * itself — at 380, 280 and 200 pixels, light and dark. Drawn by Vite from `dev/visual/primary-agent.html`, with the real
 * theme and components; run in GitHub Actions (`.github/workflows/visual.yml`), which keeps the pictures as an artifact
 * to be looked at.
 *
 * At every width it also fails when the page scrolls sideways, when the Settings action is not shown or a button is
 * cut off, or when the menu repeats the primary agent.
 *
 *     node dev/visual/primary-agent.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-primary-agent-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const STATES = ['menu', 'zero', 'choose', 'question']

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
      const page = await browser.newPage({ viewport: { width, height: 560 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/primary-agent.html?state=${state}&theme=${theme}`)
        await page.locator('[data-shot-page]').waitFor({ state: 'visible', timeout: 30_000 })
        /* What must be seen in each state: the menu's item, the sentence or the cubes, the question's Confirm. */
        const must =
          state === 'menu' ? '[data-kehikko-settings-row="1"]'
          : state === 'question' ? '[data-primary-confirm]'
          : state === 'zero' ? '[data-settings-target="primary-agent"]'
          : '[data-agent-cubes]'
        if (state === 'menu') await page.locator('[data-tour="kehikko"]').click()
        await page.locator(must).waitFor({ state: 'visible', timeout: 5000 })
        const name = `${state}-${width}-${theme}`
        const fit = await page.evaluate((selector) => {
          const rights = [...document.querySelectorAll(`${selector}, [data-shot-page] button:not([data-kehikko-reel-track] button), [data-kehikko-reel-track], [role="dialog"] button`)].map((one) => one.getBoundingClientRect().right)
          return { scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth, right: Math.max(0, ...rights) }
        }, must)
        if (fit.scrolls || fit.right > width) failures.push(`${name}: ${JSON.stringify(fit)}`)
        if (state === 'menu' && (await page.locator('[data-kehikko-primary]').count())) failures.push(`${name}: the menu repeats the primary agent`)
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
  console.error(`The primary agent's places do not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
