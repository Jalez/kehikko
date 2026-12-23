/*
 * Screenshots of the space header's sub-spaces control (`src/canvas/SubSpaces.tsx`) in its states — Plan sub-spaces,
 * Organize, Start sub-spaces, Stop, and "Planning sub-spaces…" with its Cancel (`PlanningControl.tsx`) — at 380, 280
 * and 200 pixels, light and dark; with its tooltip (the words, since the control is its icon alone under 640 pixels),
 * with the small menu beside Start and Stop open, and for Planning: the Cancel button's tooltip ("Cancel planning")
 * and the control after Cancel was pressed (Plan sub-spaces again, what came of it standing open in its tooltip).
 * Drawn by Vite from `dev/visual/sub-spaces.html`, with the real theme and components; run in GitHub Actions
 * (`.github/workflows/visual.yml`), which keeps the pictures as an artifact to be looked at.
 *
 * The question who hands out the work (`WhoHandsOut.tsx`) is drawn beside it in each of its forms, open and answered.
 *
 * At every width it also fails when the row scrolls sideways or the control is cut off: the header is one row. And
 * when a tooltip or the menu is drawn past the window's edge.
 *
 *     node dev/visual/sub-spaces.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-sub-spaces-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
/* The question who hands out the work, each with the button that answers it. */
const WHO = { which: '[data-who-use]', left: '[data-who-move]', 'take-over': '[data-who-pick]' }
const STATES = ['plan', 'organize', 'start', 'stop', 'planning']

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
      const page = await browser.newPage({ viewport: { width, height: 240 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/sub-spaces.html?state=${state}&theme=${theme}`)
        const control = page.locator(`[data-sub-spaces="${state}"]`)
        await control.waitFor({ state: 'visible', timeout: 30_000 })
        const name = `${state}-${width}-${theme}`
        /* One row: nothing scrolls sideways, and the control is drawn whole inside the window. */
        const fit = await page.evaluate(() => {
          const bar = document.querySelector('[data-shot-bar]')
          const box = document.querySelector('[data-sub-spaces-control]')?.getBoundingClientRect()
          return { scrolls: bar.scrollWidth > bar.clientWidth, right: box?.right ?? Infinity, height: bar.getBoundingClientRect().height }
        })
        if (fit.scrolls || fit.right > width || fit.height > 40) failures.push(`${name}: ${JSON.stringify(fit)}`)
        await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x: 0, y: 0, width, height: 40 } })
        shots += 1
        /* Its words, in the tooltip a hover or focus opens. */
        await control.hover()
        await page.locator('[role="tooltip"]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: no tooltip`))
        await page.waitForTimeout(250)
        /* Drawn whole inside the window: the box Radix places, not its copy for a screen reader. */
        const tip = await page.locator('[data-radix-popper-content-wrapper] > *').first().boundingBox()
        if (!tip || tip.x < 0 || tip.x + tip.width > width) failures.push(`${name}-tooltip: past the window, ${JSON.stringify(tip)}`)
        await page.screenshot({ path: join(OUT, `${name}-tooltip.png`) })
        shots += 1
        if (state === 'planning') {
          /* The X beside it: its tooltip says what it does, the same words as its accessible name. */
          const cancel = page.locator('[data-sub-spaces-cancel]')
          if ((await cancel.getAttribute('aria-label')) !== 'Cancel planning') failures.push(`${name}: the X is not named "Cancel planning"`)
          await page.mouse.move(0, 200)
          await cancel.hover()
          const tip = page.locator('[role="tooltip"]').filter({ hasText: 'Cancel planning' }).first()
          await tip.waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: the X has no tooltip`))
          await page.screenshot({ path: join(OUT, `${name}-cancel-tooltip.png`) })
          shots += 1
          /* Pressed: the request is gone and the control is Plan sub-spaces again, with what came of it. */
          await cancel.click()
          await page.locator('[data-sub-spaces="plan"]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: Cancel did not end it`))
          await page.mouse.move(0, 200)
          await page.locator('[role="tooltip"]').filter({ hasText: 'Cancelled.' }).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: Cancel said nothing`))
          await page.screenshot({ path: join(OUT, `${name}-cancelled.png`) })
          shots += 1
        }
        if (state === 'start' || state === 'stop') {
          await page.mouse.move(0, 200)
          await page.locator('[data-sub-spaces-menu]').click()
          await page.locator('[data-sub-spaces-item="organize"]').waitFor({ state: 'visible', timeout: 5000 })
          /* The menu stays inside the window at every width. */
          const menu = await page.locator('[data-slot="dropdown-menu-content"]').boundingBox()
          if (!menu || menu.x < 0 || menu.x + menu.width > width) failures.push(`${name}-menu: ${JSON.stringify(menu)}`)
          await page.screenshot({ path: join(OUT, `${name}-menu.png`) })
          shots += 1
          await page.keyboard.press('Escape')
        }
      }
      await page.setViewportSize({ width, height: 560 })
      for (const [state, button] of Object.entries(WHO)) {
        await page.goto(`${origin}/dev/visual/sub-spaces.html?state=${state}&theme=${theme}`)
        const name = `who-${state}-${width}-${theme}`
        const trigger = page.locator(`[data-who-hands-out="${state}"]`)
        await trigger.waitFor({ state: 'visible', timeout: 30_000 })
        const row = await page.evaluate(() => {
          const bar = document.querySelector('[data-shot-bar]')
          return { scrolls: bar.scrollWidth > bar.clientWidth, right: document.querySelector('[data-who-hands-out]').getBoundingClientRect().right }
        })
        if (row.scrolls || row.right > width) failures.push(`${name}: ${JSON.stringify(row)}`)
        await trigger.click()
        const panel = page.locator('[data-who-panel]')
        await panel.locator("section").first().waitFor({ state: 'visible', timeout: 5000 })
        await page.waitForTimeout(250)
        const box = await panel.boundingBox()
        const across = await panel.evaluate((one) => one.scrollWidth > one.clientWidth)
        if (!box || box.x < 0 || box.x + box.width > width || box.y + box.height > 560 || across) failures.push(`${name}: past the window, ${JSON.stringify({ box, across })}`)
        await page.screenshot({ path: join(OUT, `${name}.png`) })
        await page.locator(button).first().click()
        await page.locator('[data-who-said][role="status"]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: the press said nothing`))
        await page.screenshot({ path: join(OUT, `${name}-said.png`) })
        shots += 2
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
  console.error(`The control does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
