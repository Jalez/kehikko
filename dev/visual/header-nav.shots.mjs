/*
 * Screenshots of the bar's navigation (`src/canvas/PlaceNav.tsx`, `src/canvas/PlaceCrumbs.tsx`) in the real bar —
 * Back, Forward, "Reload this kehikko" and the breadcrumbs — three spaces down and at the project's root, at 380,
 * 280 and 200 pixels, light and dark, and at 900 for every part drawn. Closed; with the space picker where you are
 * opens (its time headings first, its search focused) and with a search typed in it; with the projects menu the
 * project's chevron opens (projects only, the settings gear on another project's row with its tooltip); with the
 * folded middle's menu at 380; with the "⋯" that holds Back, Forward and Reload under 480; with Back's tooltip; and,
 * three down, with the kehikko menu (the footer's, drawn under the bar) and the window "duplicate this kehikko…" opens.
 * Drawn by Vite from `dev/visual/header-nav.html`; run in GitHub Actions (`.github/workflows/visual.yml`), which
 * keeps the pictures as an artifact to be looked at.
 *
 * At every width it also fails when the bar scrolls sideways or grows past one row, when where you are is cut off
 * the window, when the bar still holds the kehikko switcher, or when a menu or tooltip is drawn past the window's edge.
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
/* Three down, one down and the root: the root reads as any depth, `Project ▾ › Root ▾`. */
const STATES = ['deep', 'one', 'root']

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
            over: bar.scrollWidth - bar.clientWidth,
            height: bar.getBoundingClientRect().height,
            last: last ? { left: last.left, right: last.right, width: last.width } : null,
            nav: nav ? nav.width : 0,
            /* The kehikko switcher is the footer's (`KehikkoReel.tsx`), never the bar's: the crumbs have its room. */
            overlaps: Boolean(bar.querySelector('[data-tour="kehikko"], [aria-label="switch kehikko"]')),
            mode: document.querySelector('[data-place-crumbs]')?.getAttribute('data-place-crumbs'),
            /* Its name is begun, not cut to nothing beside its chevron. */
            named: document.querySelector('[data-crumb-current] [data-crumb-name]')?.getBoundingClientRect().width ?? 0,
            /* The project is one control, first, at every depth: its name begun from 300 pixels, its chevron below. */
            project: document.querySelector('[data-crumb-project-name]')?.getBoundingClientRect().width ?? 0,
            projectFirst: document.querySelector('[data-place-crumbs] button')?.hasAttribute('data-crumb-project') ?? false,
            here: document.querySelector('[data-crumb-current] [data-crumb-name]')?.textContent ?? '',
          }
        })
        const projectOk = fit.projectFirst && (width >= 300 ? fit.project >= 14 : fit.project === 0)
        if (fit.named < 14 || fit.scrolls || fit.overlaps || fit.height > 33 || !fit.last || fit.last.right > width || fit.last.width < 20 || !fit.nav || !projectOk || (state === 'root' && fit.here !== 'Root'))
          failures.push(`${name}: ${JSON.stringify(fit)}`)
        await page.screenshot({ path: join(OUT, `${name}.png`), clip: { x: 0, y: 0, width, height: 40 } })
        shots += 1

        /* No app name, version or "What's new" in the header; the tracker is GitLab's mark and "5 m ago", the whole
           sentence its accessible name — and under 420 pixels, where the bar has no room, it is not drawn (a reading
           in trouble would be). */
        const head = await page.evaluate(() => {
          const bar = document.querySelector('[data-testid="bar"]')
          const tracker = document.querySelector('[data-tracker-kind]')
          const short = document.querySelector('[data-tracker-short]')
          return {
            appName: /Kehikot/.test(bar.textContent ?? '') || !!bar.querySelector('[data-testid="app-version"], [data-testid="whats-new-notice"]'),
            mark: document.querySelector('[data-tracker-mark]')?.getAttribute('data-tracker-mark') ?? null,
            label: tracker?.getAttribute('aria-label') ?? '',
            short: short?.textContent ?? '',
            shown: short ? short.getBoundingClientRect().width > 1 : false,
            drawn: tracker ? tracker.getBoundingClientRect().width > 0 : false,
          }
        })
        if (head.appName || head.mark !== 'gitlab' || !head.label.startsWith('trackers read') || head.short !== '5 m ago' || head.shown !== width >= 420 || head.drawn !== width >= 420) failures.push(`${name} header: ${JSON.stringify(head)}`)
        /* The other forges' marks, the bar closed, where the tracker is drawn. */
        if (state === 'root' && width >= 420) {
          for (const forge of ['github', 'mixed']) {
            await page.goto(`${origin}/dev/visual/header-nav.html?state=root&theme=${theme}&forge=${forge}`)
            await page.locator('[data-tracker-mark]').waitFor({ state: 'visible', timeout: 10_000 })
            const mark = await page.locator('[data-tracker-mark]').getAttribute('data-tracker-mark')
            if (mark !== forge) failures.push(`${name}: the ${forge} source shows the ${mark} mark`)
            await page.screenshot({ path: join(OUT, `${name}-tracker-${forge}.png`), clip: { x: 0, y: 0, width, height: 40 } })
            shots += 1
          }
          await page.goto(`${origin}/dev/visual/header-nav.html?state=${state}&theme=${theme}`)
          await here.waitFor({ state: 'visible', timeout: 30_000 })
          await page.waitForTimeout(300)
        }

        /* Back's tooltip (the three buttons), or the "⋯" holding them in a window under 480 (`NAV_MENU_UNDER`). */
        if (width >= 480) {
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

        /* Where you are opens the space picker: its time headings — what was touched when — first, its search box
           focused. Fails when a heading is not the first thing in the list or the search does not have the keyboard. */
        await here.click()
        await page.locator('[data-space-picker]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: where you are opened no list`))
        await page.waitForTimeout(200)
        /* A space with nothing inside it opens on itself and "+ new space…": no rows, so no heading to come first. */
        const opened = await page.evaluate(() => ({
          first: document.querySelector('[data-space-list] [data-space-row]:not([data-space-head]), [data-space-list] [data-space-heading]')?.hasAttribute('data-space-heading') ?? true,
          searching: document.activeElement?.hasAttribute('data-space-filter') ?? false,
        }))
        if (!opened.first || !opened.searching) failures.push(`${name}: the list opened ${JSON.stringify(opened)}`)
        await inside(page, '[data-space-picker]', width, `${name}-spaces`)
        await page.screenshot({ path: join(OUT, `${name}-spaces.png`), clip: { x: 0, y: 0, width, height: 420 } })
        shots += 1
        /* The search finds a space at any depth. */
        await page.keyboard.type('revi')
        await page.locator('[data-space-picker] [data-space-row="support/tools/review"]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: the search did not find Review two levels down`))
        await page.screenshot({ path: join(OUT, `${name}-search.png`), clip: { x: 0, y: 0, width, height: 420 } })
        shots += 1
        await page.keyboard.press('Escape')
        await page.waitForTimeout(150)

        /* The project's chevron: the projects menu, projects only, a settings gear on every project's row (shown with
           its tooltip on the project that is not open). Fails when a space is listed in it. */
        await page.locator('[data-crumb-beside=""]').click()
        await page.locator('[data-tour="add-project"]').waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: no projects menu`))
        const spacesInIt = await page.locator('[data-slot="dropdown-menu-content"]').filter({ hasText: /SUPPORT|Sales|Research|Inside it/ }).count()
        if (spacesInIt) failures.push(`${name}: the projects menu lists spaces`)
        const gears = await page.locator('[data-slot="dropdown-menu-content"] [data-project-settings]').count()
        if (gears !== 2) failures.push(`${name}: ${gears} project settings gears, not one on each of the 2 rows`)
        const gear = page.locator('[data-project-settings="2"]')
        await page.locator('[role="menuitem"]', { has: gear }).hover()
        await gear.hover()
        await page.locator('[role="tooltip"]').filter({ hasText: 'Settings for Thesis' }).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => failures.push(`${name}: the gear has no tooltip`))
        await page.waitForTimeout(250)
        await inside(page, '[data-slot="dropdown-menu-content"]', width, `${name}-projects`)
        await page.screenshot({ path: join(OUT, `${name}-projects.png`), clip: { x: 0, y: 0, width, height: 420 } })
        shots += 1
        /* The first Escape may only put the gear's tooltip down; the menu is closed before going on. */
        await page.mouse.move(width - 1, 415)
        for (let tries = 0; tries < 3 && (await page.locator('[data-slot="dropdown-menu-content"]').count()); tries += 1) {
          await page.keyboard.press('Escape')
          await page.waitForTimeout(150)
        }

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
