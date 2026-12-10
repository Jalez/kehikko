/*
 * Screenshots of the bar's navigation (`src/canvas/PlaceNav.tsx`, `src/canvas/PlaceCrumbs.tsx`) in the real bar —
 * Back, Forward, "Reload this kehikko" and the breadcrumbs — three spaces down and at the project's root, at 380,
 * 280 and 200 pixels, light and dark, and at 900 for every part drawn. Closed; with the last part's menu open
 * (beside it, inside it, New space…, All spaces…); with the folded middle's menu at 380; with the "⋯" that holds
 * Back, Forward and Reload at 200; with Back's tooltip; with the list of every space opened from All spaces…;
 * at the root, with the projects menu's settings gear on another project's row and its tooltip; and, three down,
 * with the kehikko menu and the window "duplicate this kehikko…" opens.
 * Drawn by Vite from `dev/visual/header-nav.html`; run in GitHub Actions (`.github/workflows/visual.yml`), which
 * keeps the pictures as an artifact to be looked at.
 *
 * At every width it also fails when the bar scrolls sideways or grows past one row, when where you are is cut off
 * the window, or when a menu or tooltip is drawn past the window's edge.
 *
 *     node dev/visual/header-nav.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-header-nav-shots')
const WIDTHS = [900, 380, 280, 200]
const THEMES = ['light', 'dark']
const STATES = ['deep', 'root']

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

/** Whether the box Radix places is drawn whole inside the window. */
const inside = async (page, selector, width, name) => {
  const box = await page.locator(selector).first().boundingBox()
  if (!box || box.x < 0 || box.x + box.width > width + 0.5) failures.push(`${name}: past the window, ${JSON.stringify(box)}`)
}

try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 420 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/header-nav.html?state=${state}&theme=${theme}`)
        const here = page.locator('[data-crumb-current]')
        await here.waitFor({ state: 'visible', timeout: 30_000 })
        await page.waitForTimeout(300)
        const name = `${state}-${width}-${theme}`
        /* One row: nothing scrolls sideways, the bar is its 32 pixels, and where you are is drawn inside the window. */
        const fit = await page.evaluate(() => {
          const bar = document.querySelector('[data-testid="bar"]')
          const last = document.querySelector('[data-crumb-current]')?.getBoundingClientRect()
          const nav = document.querySelector('[data-place-nav]')?.getBoundingClientRect()
          return {
            scrolls: bar.scrollWidth > bar.clientWidth,
            height: bar.getBoundingClientRect().height,
            last: last ? { left: last.left, right: last.right, width: last.width } : null,
            nav: nav ? nav.width : 0,
            /* Nothing drawn over where you are: the kehikko's control starts after it. */
            overlaps: (document.querySelector('[data-tour="kehikko"]')?.getBoundingClientRect().left ?? Infinity) < (last?.right ?? 0) - 0.5,
            mode: document.querySelector('[data-place-crumbs]')?.getAttribute('data-place-crumbs'),
            /* Its name is begun, not cut to nothing beside its chevron. */
            named: document.querySelector('[data-crumb-current] [data-crumb-name]')?.getBoundingClientRect().width ?? 0,
          }
        })
        if (fit.named < 14 || fit.scrolls || fit.overlaps || fit.height > 33 || !fit.last || fit.last.right > width || fit.last.width < 24 || !fit.nav) failures.push(`${name}: ${JSON.stringify(fit)}`)
        await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x: 0, y: 0, width, height: 40 } })
        shots += 1

        /* Back's tooltip (the three buttons), or the "⋯" holding them at the narrowest. */
        if (width >= 220) {
          await page.locator('[data-place-back]').hover()
          await page.locator('[role="tooltip"]').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: Back has no tooltip`))
          await page.waitForTimeout(250)
          await inside(page, '[data-radix-popper-content-wrapper] > *', width, `${name}-back-tooltip`)
          await page.screenshot({ path: join(OUT, `${name}-back-tooltip.png`), clip: { x: 0, y: 0, width, height: 120 } })
          shots += 1
          await page.mouse.move(width - 1, 400)
        } else {
          await page.locator('[data-place-nav="menu"]').click()
          await page.locator('[data-slot="dropdown-menu-content"] [data-place-back]').waitFor({ state: 'visible', timeout: 5000 })
          await inside(page, '[data-slot="dropdown-menu-content"]', width, `${name}-nav-menu`)
          await page.screenshot({ path: join(OUT, `${name}-nav-menu.png`), clip: { x: 0, y: 0, width, height: 200 } })
          shots += 1
          await page.keyboard.press('Escape')
        }

        /* The folded middle's menu. */
        if (fit.mode === 'folded') {
          await page.locator('[data-crumb-fold]').click()
          await page.locator('[data-crumb-way]').first().waitFor({ state: 'visible', timeout: 5000 })
          await inside(page, '[data-slot="dropdown-menu-content"]', width, `${name}-folded-menu`)
          await page.screenshot({ path: join(OUT, `${name}-folded-menu.png`), clip: { x: 0, y: 0, width, height: 200 } })
          shots += 1
          await page.keyboard.press('Escape')
        }

        /* The last part's menu: beside it, inside it (and the way there, at the narrowest), New space…, All spaces…. */
        await here.click()
        await page.locator('[data-crumb-all]').waitFor({ state: 'visible', timeout: 5000 })
        await page.waitForTimeout(200)
        await inside(page, '[data-slot="dropdown-menu-content"]', width, `${name}-menu`)
        await page.screenshot({ path: join(OUT, `${name}-menu.png`), clip: { x: 0, y: 0, width, height: 420 } })
        shots += 1

        /* At the root the last part's menu is the projects menu: a settings gear on every project's row, its own
           button with its tooltip, shown here on the project that is not open. */
        if (state === 'root') {
          const gears = await page.locator('[data-slot="dropdown-menu-content"] [data-project-settings]').count()
          if (gears !== 2) failures.push(`${name}: ${gears} project settings gears, not one on each of the 2 rows`)
          const gear = page.locator('[data-project-settings="2"]')
          await page.locator('[role="menuitem"]', { has: gear }).hover()
          await gear.hover()
          await page.locator('[role="tooltip"]').filter({ hasText: 'Settings for Thesis' }).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: the gear has no tooltip`))
          await page.waitForTimeout(250)
          await inside(page, '[data-project-settings="2"]', width, `${name}-project-gear`)
          await page.screenshot({ path: join(OUT, `${name}-project-gear.png`), clip: { x: 0, y: 0, width, height: 420 } })
          shots += 1
          await page.mouse.move(width - 1, 415)
        }

        /* All spaces…: the list of every space, what the old picker opened. */
        await page.locator('[data-crumb-all]').click()
        await page.locator('[data-space-picker]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: All spaces… opened nothing`))
        await page.waitForTimeout(200)
        await inside(page, '[data-space-picker]', width, `${name}-all-spaces`)
        await page.screenshot({ path: join(OUT, `${name}-all-spaces.png`), clip: { x: 0, y: 0, width, height: 420 } })
        shots += 1
        await page.keyboard.press('Escape')

        /* The kehikko menu's "duplicate this kehikko…", and the window it opens: copied, the original still in the
           menu, the copy's name offered at once. */
        if (state === 'deep') {
          await page.waitForTimeout(200)
          await page.locator('[aria-label="switch kehikko"]').click()
          await page.locator('[data-duplicate-kehikko-item]').waitFor({ state: 'visible', timeout: 5000 })
          await inside(page, '[data-slot="dropdown-menu-content"]', width, `${name}-kehikko-menu`)
          await page.screenshot({ path: join(OUT, `${name}-kehikko-menu.png`), clip: { x: 0, y: 0, width, height: 420 } })
          shots += 1
          await page.locator('[data-duplicate-kehikko-item]').click()
          await page.locator('[data-duplicate-kehikko]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: Duplicate opened nothing`))
          await page.waitForTimeout(250)
          await inside(page, '[data-duplicate-kehikko]', width, `${name}-duplicated`)
          await page.screenshot({ path: join(OUT, `${name}-duplicated.png`) })
          shots += 1
          await page.keyboard.press('Escape')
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
  console.error(`The navigation does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
