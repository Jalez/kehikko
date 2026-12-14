/*
 * Screenshots of the module list ("Kehikko modules") with a row that has an update (its Update button and blue
 * border) and a row just updated (its green border and "What's new" badge before Deprecated; no scope chip), at 380, 280 and 200
 * pixels, light and dark. Drawn by Vite from `dev/visual/module-rows.html` with the real theme and components; run in
 * GitHub Actions (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * At every width it fails when the page scrolls sideways, when a name is squeezed to more than two lines by the
 * status and the Update button beside it, when "What's new" sits under the name although there is room
 * for it beside the name, when a row shows a scope chip, when the row with an update or the row just updated has no
 * visible border, when those two borders are the same colour, when the plain row has one, when the row just updated
 * has a line under its name, or when the rows' borders are not the same width (the border must not move anything).
 *
 *     PRINT_SHOTS=1 node dev/visual/module-rows.shots.mjs   # also prints each as base64, for bee
 *
 *     node dev/visual/module-rows.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-module-rows-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const OFFERED = 'kehikot.example'
const UPDATED = 'kehikot.release-notes'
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
      const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      await page.goto(`${origin}/dev/visual/module-rows.html?theme=${theme}`)
      await page.locator('[data-shot-page]').waitFor({ state: 'visible', timeout: 30_000 })
      await page.locator(`[data-module-row="${UPDATED}"] [data-module-updated]`).waitFor({ state: 'attached', timeout: 5000 })
      await page.locator(`[data-module-row="${OFFERED}"] [data-inline-update="ready"]`).waitFor({ state: 'attached', timeout: 5000 })
      await page.waitForTimeout(200)
      const name = `rows-${width}-${theme}`
      const fit = await page.evaluate(({ offered, updated }) => {
        const rect = (one) => (one ? one.getBoundingClientRect() : null)
        const box = (one) => (one ? { x: Math.round(one.x), y: Math.round(one.y), w: Math.round(one.width), h: Math.round(one.height) } : null)
        const visible = (color) => {
          const alpha = /rgba?\(([^)]+)\)/.exec(color)?.[1].split(/[ ,/]+/).filter(Boolean)[3]
          return color !== 'transparent' && (alpha === undefined || Number(alpha) > 0)
        }
        const rows = [...document.querySelectorAll('[data-module-row]')].map((row) => {
          /* The row's own box (its item's top border is the list's divider). */
          const style = getComputedStyle(row.querySelector('[data-module-row-box]') ?? row)
          const name = row.querySelector('[data-module-name]')?.getBoundingClientRect()
          return { id: row.getAttribute('data-module-row'), nameHeight: name ? Math.round(name.height) : 0, border: style.borderTopColor, width: style.borderTopWidth, radius: style.borderTopLeftRadius, seen: visible(style.borderTopColor) && parseFloat(style.borderTopWidth) > 0 }
        })
        const row = document.querySelector(`[data-module-row="${updated}"]`)
        const badge = rect(row?.querySelector('[data-module-updated]'))
        const nameRect = rect(row?.querySelector('[data-module-name]'))
        const toggle = rect(row?.querySelector('[data-module-row-toggle]'))
        const line = rect(row?.querySelector('[data-module-line]'))
        /* Beside the name: its top is above the name's bottom. Room for it: the line's end less the toggle's end. */
        const beside = Boolean(badge && nameRect && badge.top < nameRect.bottom - 2)
        const room = badge && toggle && line ? line.right - toggle.right - 6 >= badge.width : false
        return {
          scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          beside,
          room,
          rows,
          boxes: { line: box(line), toggle: box(toggle), name: box(nameRect), updated: box(badge), badges: box(rect(row?.querySelector('[data-module-badges]'))) },
          offered,
          /* A row's scope is said where it is changed (the settings window, the Container menu), never as a chip here. */
          scopeChips: document.querySelectorAll('[data-module-row] [data-testid="module-scope"]').length,
          /* Just updated, the badge is all of it: no version line, no What's new line, no headline under the name. */
          updatedUnder: Boolean(row?.querySelector('[data-module-under] > *, [data-inline-update-change], [data-testid="updates-level"]')),
        }
      }, { offered: OFFERED, updated: UPDATED })
      measured[name] = fit
      console.log(`${name}: ${JSON.stringify(fit)}`)
      const offeredRow = fit.rows.find((one) => one.id === OFFERED)
      const updatedRow = fit.rows.find((one) => one.id === UPDATED)
      const others = fit.rows.filter((one) => one.id !== OFFERED && one.id !== UPDATED)
      const widths = new Set(fit.rows.map((one) => one.width))
      if (fit.scrolls) failures.push(`${name}: the page scrolls sideways`)
      if (fit.scopeChips) failures.push(`${name}: ${fit.scopeChips} rows show a scope chip`)
      /* These names are one or two words: more than two lines is a name squeezed by what is beside it. */
      for (const one of fit.rows) if (one.nameHeight > 45) failures.push(`${name}: ${one.id}'s name is squeezed to ${one.nameHeight}px high`)
      if (!fit.beside && fit.room) failures.push(`${name}: "What's new" is under the name although it fits beside it`)
      if (!offeredRow?.seen) failures.push(`${name}: the row with an update has no visible border (${offeredRow?.border})`)
      if (!updatedRow?.seen) failures.push(`${name}: the row just updated has no visible border (${updatedRow?.border})`)
      if (updatedRow?.border === offeredRow?.border) failures.push(`${name}: the row just updated has the offered row's border colour`)
      if (fit.updatedUnder) failures.push(`${name}: the row just updated has a line under its name`)
      if (others.some((one) => one.seen)) failures.push(`${name}: a plain row has a visible border`)
      if (widths.size !== 1 || widths.has('0px')) failures.push(`${name}: the rows' borders differ or are absent (${[...widths].join(', ')})`)
      await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
      if (PRINT) console.log(`SHOT ${name} ${readFileSync(join(OUT, `${name}.png`)).toString('base64')}`)
      shots += 1
      /* The just-updated badge's tooltip, over the same rows. */
      await page.locator(`[data-module-row="${UPDATED}"] [data-module-updated]`).focus()
      await page.waitForTimeout(250)
      await page.screenshot({ path: join(OUT, `${name}-tooltip.png`), fullPage: true })
      if (PRINT) console.log(`SHOT ${name}-tooltip ${readFileSync(join(OUT, `${name}-tooltip.png`)).toString('base64')}`)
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
  console.error(`The module rows do not hold:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log('the module rows hold')
