/*
 * The UI state matrix (`dev/visual/uiStatesStandIn.tsx`) in real browsers, held to every rule of
 * `docs/ui-rules.md`: Chromium and WebKit, at 380, 280 and 200 pixels, light and dark. Every module row in each
 * lifecycle state, update rows offered, updating and failed, header menus in words, icons and folded.
 *
 * The rules are checked by the UI guard (`dev/ui-guard.mjs`, imported below), on the page as it loads and after
 * every press this makes: each header menu opened with the keyboard and closed with Escape, and opened and
 * pressed with the pointer; each module row folded and opened again. It fails (exit 1) on any violation that
 * `test/ui/allowlist.json` does not list, and on a state the page did not draw. Screenshots of each size are
 * kept in SHOTS_DIR.
 *
 *     node dev/visual/ui-states.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import '../ui-guard.mjs'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-ui-states-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const BROWSERS = (process.env.UI_STATES_BROWSERS ?? 'chromium,webkit').split(',')
const ROWS = ['kehikot.asleep', 'kehikot.starting', 'kehikot.installing', 'kehikot.updating', 'kehikot.failed', 'kehikot.restarting', 'kehikot.offered']

mkdirSync(OUT, { recursive: true })
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const address = server.httpServer?.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const pw = await import('playwright-core')
const failures = []
let shots = 0
try {
  for (const kind of BROWSERS) {
    const browser = await pw[kind].launch()
    try {
      for (const theme of THEMES) {
        for (const width of WIDTHS) {
          const name = `ui-states-${kind}-${width}-${theme}`
          const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
          page.on('pageerror', (error) => failures.push(`${name}: the page threw: ${error.message}`))
          await page.goto(`${origin}/dev/visual/ui-states.html?theme=${theme}`)
          await page.locator('[data-shot-page]').waitFor({ state: 'visible', timeout: 30_000 })
          for (const id of ROWS) {
            if (!(await page.locator(`[data-module-row="${id}"]`).count())) failures.push(`${name}: no row for ${id}`)
          }
          await page.waitForTimeout(300)
          await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
          shots += 1

          /* Each header menu: by the keyboard, opened and closed; by the pointer, opened and its first item pressed. */
          for (const header of await page.locator('[data-matrix-header]').all()) {
            for (const trigger of await header.locator('[data-menu]').all()) {
              if (!(await trigger.isVisible())) continue
              await trigger.focus()
              await page.keyboard.press('Enter')
              await page.waitForTimeout(150)
              await page.keyboard.press('Escape')
              await page.waitForTimeout(150)
              await trigger.click()
              await page.waitForTimeout(150)
              const item = page.locator('[role="menu"] [role^="menuitem"]:not([data-disabled])').first()
              if (await item.count()) await item.click()
              else await page.keyboard.press('Escape')
              await page.waitForTimeout(150)
            }
          }
          /* Each row folded and opened again, by the keyboard. */
          for (const id of ROWS) {
            const toggle = page.locator(`[data-module-row="${id}"] [data-module-row-toggle]`).first()
            if (!(await toggle.count())) continue
            await toggle.focus()
            await page.keyboard.press('Enter')
            await page.waitForTimeout(100)
            await page.keyboard.press('Enter')
            await page.waitForTimeout(100)
          }
          const found = await globalThis.kehikotUi.take(page)
          for (const one of found) failures.push(`${name}: ${one.rule} — ${one.where} — ${one.detail}`)
          await page.close()
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
console.log(`${shots} screenshots in ${OUT}`)
if (failures.length) {
  console.error(`The UI states do not keep the rules (docs/ui-rules.md):\n${failures.join('\n')}`)
  process.exit(1)
}
