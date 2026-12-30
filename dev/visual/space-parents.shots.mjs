/*
 * Screenshots of a space under two parents in the space picker (#675): Web with its sub-space Sign in marked "also
 * under Mobile"; Mobile listing Sign in marked "home: Web" with its "Remove from here"; and Sign in gone into with
 * "Also show under…" open, at 380, 280 and 200 pixels, light and dark. Drawn by Vite from
 * `dev/visual/space-parents.html`, with the real theme and components; run in GitHub Actions
 * (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * At every width it also fails when the page scrolls sideways or a row's button is cut off.
 *
 *     node dev/visual/space-parents.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-space-parents-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']

/** Each state: how to reach it from the list opened on Root. */
const STATES = {
  home: async (page) => {
    await page.locator('[data-space-row="web"] [data-space-into]').click()
    await page.locator('[data-space-row="web/signin"]').hover()
  },
  listed: async (page) => {
    await page.locator('[data-space-row="mobile"] [data-space-into]').click()
    await page.locator('[data-space-row="web/signin"]').hover()
  },
  also: async (page) => {
    await page.locator('[data-space-row="web"] [data-space-into]').click()
    await page.locator('[data-space-row="web/signin"] [data-space-into]').click()
    await page.locator('[data-space-head]').hover()
    await page.locator('[data-space-head] [data-space-also]').click()
    await page.locator('[data-space-also-targets]').waitFor({ state: 'visible', timeout: 5000 })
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
  const picker = await browser.newPage()
  for (const [name, path, key] of [
    ['Root', [], 'Enter'],
    ['Web', ['web'], 'Space'],
    ['Sign in', ['web', 'signin'], 'Enter'],
    ['Sign in', ['web', 'signin'], null],
  ]) {
    await picker.goto(`${origin}/dev/visual/space-parents.html`)
    const gear = picker.getByRole('button', { name: `Settings for ${name}`, exact: true })
    if (key) {
      if (path.length > 1) await picker.locator('[data-space-row="web"] [data-space-into]').click()
      const grid = picker.getByRole('grid')
      await grid.focus()
      await grid.press('Home')
      if (path.length) await grid.press(name[0].toLowerCase())
      await grid.press('Tab')
      assert.ok(await gear.evaluate((el) => el === document.activeElement))
      for (let round = 0; round < 2; round++) {
        await picker.keyboard.press('Shift+Tab')
        assert.ok(await grid.evaluate((el) => el === document.activeElement))
        await picker.keyboard.press('Tab')
        assert.ok(await gear.evaluate((el) => el === document.activeElement))
      }
      await picker.keyboard.press(key)
    } else {
      await picker.locator('[data-space-row="mobile"] [data-space-into]').click()
      await picker.locator('[data-space-row="web/signin"]').hover()
      await gear.click()
    }
    await picker.locator('[data-space-picker]').waitFor({ state: 'hidden', timeout: 3000 })
    assert.equal(await picker.locator('body').getAttribute('data-actions'), JSON.stringify(['settings', ...path]))
  }
  await picker.close()
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 480 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const [state, reach] of Object.entries(STATES)) {
        await page.goto(`${origin}/dev/visual/space-parents.html?theme=${theme}`)
        await page.locator('[data-space-row="web"]').waitFor({ state: 'visible', timeout: 30_000 })
        await reach(page)
        const name = `${state}-${width}-${theme}`
        /* Nothing scrolls sideways, and every button of a row is drawn whole inside the window. */
        const fit = await page.evaluate(() => {
          const rights = [...document.querySelectorAll('[data-space-row] button, [data-space-settings]')].map((one) => one.getBoundingClientRect().right)
          return { scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth, right: Math.max(0, ...rights) }
        })
        if (fit.scrolls || fit.right > width) failures.push(`${name}: ${JSON.stringify(fit)}`)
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
  console.error(`A space under two parents does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
