/*
 * Screenshots of the module list ("Kehikko modules") while a module updates, its update row open under its
 * name, at 380, 280 and 200 pixels, light and dark. Drawn by Vite from `dev/visual/module-updating.html` with the
 * real theme and components (`moduleUpdatingStandIn.tsx`).
 *
 * At every width it fails when the updating row draws anything but exactly one bar, when that bar is not the
 * row's own (`data-module-progress`), when its first line says "updating" other than once, or when the page scrolls sideways.
 *
 *     node dev/visual/module-updating.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 *     PRINT_SHOTS=1 node dev/visual/module-updating.shots.mjs   # also prints each as base64, for bee
 *
 * On bee through `test/module-updating-browser.test.ts`; never on the Mac (`test/browser-gate.ts`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-module-updating-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const UPDATING = 'kehikot.example'
const PRINT = process.env.PRINT_SHOTS === '1'

mkdirSync(OUT, { recursive: true })
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const address = server.httpServer?.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const { chromium } = await import('playwright-core')
const browser = await chromium.launch()
const failures = []
const measured = {}
let shots = 0
try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 700 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      await page.goto(`${origin}/dev/visual/module-updating.html?theme=${theme}`)
      await page.locator('[data-shot-page]').waitFor({ state: 'visible', timeout: 30_000 })
      await page.locator(`[data-module-row="${UPDATING}"] [data-testid="updates-row"]`).waitFor({ state: 'attached', timeout: 5000 })
      await page.locator(`[data-module-row="${UPDATING}"] [data-testid="step-progress"]`).first().waitFor({ state: 'attached', timeout: 5000 })
      await page.waitForTimeout(200)
      const name = `updating-${width}-${theme}`
      const fit = await page.evaluate((id) => {
        const row = document.querySelector(`[data-module-row="${id}"]`)
        return {
          scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          bars: row ? row.querySelectorAll('[role="progressbar"]').length : -1,
          steps: row ? row.querySelectorAll('[data-testid="step-progress"]').length : -1,
          rowsOwn: row ? row.querySelectorAll('[data-module-progress] [role="progressbar"]').length : -1,
          marks: row ? row.querySelectorAll('[data-testid="updates-running"] svg').length : -1,
          trail: row?.querySelector('[data-module-trail]')?.textContent ?? null,
        }
      }, UPDATING)
      measured[name] = fit
      console.log(`${name}: ${JSON.stringify(fit)}`)
      if (fit.scrolls) failures.push(`${name}: the page scrolls sideways`)
      if (fit.bars !== 1) failures.push(`${name}: the updating row draws ${fit.bars} bars, not one`)
      if (fit.steps !== 1) failures.push(`${name}: the updating row says its step ${fit.steps} times, not once`)
      if (fit.rowsOwn !== 1) failures.push(`${name}: the bar is not the row's own`)
      if ((fit.trail ?? '').match(/updating/gi)?.length !== 1) failures.push(`${name}: its first line says updating other than once (${fit.trail})`)
      await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
      if (PRINT) console.log(`SHOT ${name} ${readFileSync(join(OUT, `${name}.png`)).toString('base64')}`)
      shots += 1
      await page.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
writeFileSync(join(OUT, 'measured.json'), `${JSON.stringify(measured, null, 2)}\n`)
console.log(`${shots} screenshots in ${OUT}`)
if (failures.length) {
  console.error(`The updating row does not hold:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('one bar per running update')
