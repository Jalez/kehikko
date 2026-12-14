/*
 * Screenshots of a module's update in the module list ("Kehikko modules"): an offer with its one-line gist and
 * "What's new", several releases in between, the notes being read, the notes that could not be read, and a module
 * just updated — its green border and "What's new" badge alone, no line under it (the badge's tooltip open) — at 380, 280 and 200 pixels, light and dark. Drawn by Vite
 * from `dev/visual/module-updates.html` with the real theme and components; run in GitHub Actions
 * (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * At every width it fails when the page scrolls sideways, when the update line or "What's new" is not inside the
 * module's own row, or when "What's new" is cut off; just updated, when the row has a line under its name. A release with a long headline (`long`) and its What's new open with
 * the long detail unfolded (`notes`) fail when any line of the notes is cut instead of wrapped.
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
const STATES = ['offer', 'several', 'reading', 'failed', 'updated', 'long', 'notes']
/* What each state must show inside the module's row. */
const MUST = {
  offer: '[data-testid="updates-gist"]',
  several: '[data-testid="updates-gist"]',
  reading: '[data-testid="updates-gist-reading"]',
  failed: '[data-testid="updates-gist-failed"]',
  updated: '[data-module-updated]',
  long: '[data-testid="updates-gist"]',
  notes: '[data-testid="updates-gist"]',
}
/* The lines of notes that must wrap, never be cut: the gist, and in What's new each headline and detail. */
const NOTE_LINES = '[data-testid="updates-gist"], [data-note-change] strong, [data-note-detail]'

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
        const name = `${state}-${width}-${theme}`
        /* Attached first; whether it can be seen is then measured and said, and the picture is taken either way. */
        await row.locator(MUST[state]).waitFor({ state: 'attached', timeout: 5000 })
        await page.waitForTimeout(150)
        if (state === 'updated') await row.locator('[data-module-updated]').focus()
        if (state === 'notes') {
          await row.locator('[data-testid="updates-whats-new"]').click()
          const change = page.locator('[role="dialog"] [data-note-change] summary').first()
          await change.waitFor({ state: 'visible', timeout: 5000 })
          await change.click()
          await page.waitForTimeout(150)
        }
        const fit = await page.evaluate(([must, lines, updated]) => {
          const row = document.querySelector('[data-module-row="kehikot.example"]')
          /* Just updated, "What's new" is the badge on the name's line, and nothing is under the name. */
          const whatsNew = document.querySelector(updated ? '[data-module-whats-new]' : '[data-testid="updates-whats-new"]')
          const change = updated ? row : document.querySelector('[data-inline-update-change]')
          const shown = row?.querySelector(must)?.getBoundingClientRect()
          const size = (one) => (one ? `${Math.round(one.width)}x${Math.round(one.height)}` : null)
          return {
            scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            inside: Boolean(row && whatsNew && change && row.contains(whatsNew) && row.contains(change)),
            right: whatsNew ? whatsNew.getBoundingClientRect().right : 0,
            seen: Boolean(shown && shown.width > 0 && shown.height > 0),
            under: updated ? Boolean(row?.querySelector('[data-module-under] > *, [data-inline-update-change], [data-testid="updates-level"]')) : false,
            sizes: { row: size(row?.getBoundingClientRect()), change: size(change?.getBoundingClientRect()), must: size(shown) },
            /* A line of the notes that is cut (an ellipsis, or wider than its box) instead of wrapped. */
            cut: [...document.querySelectorAll(lines)]
              .filter((one) => getComputedStyle(one).textOverflow === 'ellipsis' || one.scrollWidth > one.clientWidth + 1)
              .map((one) => one.textContent?.slice(0, 40)),
          }
        }, [MUST[state], NOTE_LINES, state === 'updated'])
        if (state === 'notes' && !(await page.locator('[role="dialog"] details[open] [data-note-detail]').count())) fit.cut.push('the detail did not open')
        if (fit.scrolls || !fit.inside || !fit.seen || fit.under || fit.right > width || fit.cut.length) failures.push(`${name}: ${JSON.stringify(fit)}`)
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
