/*
 * Screenshots of the app's footer and its kehikko reel (`src/canvas/KehikkoReel.tsx`): four kehikot with the second
 * open, after › (it slid in), with the kehikko menu open above it, with Next's tooltip, two kehikot, one alone, and
 * long names — at 900, 380, 280 and 200 pixels, light and dark. Drawn by Vite from `dev/visual/kehikko-reel.html`
 * with the real theme and components; run in GitHub Actions (`.github/workflows/visual.yml`), which keeps the pictures
 * as an artifact to be looked at.
 *
 * At every width it fails when the page scrolls sideways, when the footer is more than one 28-pixel row, when the
 * open kehikko's name or an arrow is cut off the window, when the neighbours show at 280 or 200 pixels or are missing
 * wider, when › does not switch, or when the menu or a tooltip is drawn past the window's edge. And for every border
 * choice in Settings › Appearance, light and dark, at 900 and 200: it fails when the footer's top edge is not a
 * container outline's style, colour and width, when "None" leaves it visible, or when a theme does not move its colour.
 *
 *     node dev/visual/kehikko-reel.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-reel-shots')
const WIDTHS = [900, 380, 280, 200]
const THEMES = ['light', 'dark']
const STATES = ['four', 'two', 'one', 'long']
/* Settings › Appearance's border choices (`BORDERS` in `src/shared/appearance.ts`). */
const BORDERS = ['none', 'solid', 'rounded', 'dotted', 'dashed']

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

/** Whether a box Radix places is drawn whole inside the window. */
async function inside(page, selector, width, name) {
  const box = await page.locator(selector).first().boundingBox({ timeout: 5000 }).catch(() => null)
  if (!box) failures.push(`${name}: ${selector} is not drawn`)
  else if (box.x < -0.5 || box.x + box.width > width + 0.5) failures.push(`${name}: ${selector} is past the window's edge (${JSON.stringify(box)})`)
}

const measure = (page) =>
  page.evaluate(() => {
    const footer = document.querySelector('[data-testid="app-footer"]')
    const rect = (one) => one?.getBoundingClientRect() ?? null
    const name = rect(document.querySelector('[data-kehikko-current-name]'))
    const arrows = [...document.querySelectorAll('[data-kehikko-reel-step]')].map((one) => rect(one))
    return {
      scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      height: rect(footer)?.height ?? 0,
      mode: document.querySelector('[data-kehikko-reel]')?.getAttribute('data-mode'),
      sides: document.querySelectorAll('[data-kehikko-reel-side]').length,
      name: name ? { left: Math.round(name.left), right: Math.round(name.right), width: Math.round(name.width) } : null,
      arrows: arrows.map((one) => (one ? { left: Math.round(one.left), right: Math.round(one.right) } : null)),
      current: document.querySelector('[data-kehikko-current-name]')?.textContent ?? '',
    }
  })

try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const page = await browser.newPage({ viewport: { width, height: 320 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
      for (const state of STATES) {
        await page.goto(`${origin}/dev/visual/kehikko-reel.html?state=${state}&theme=${theme}`)
        await page.locator('[data-testid="app-footer"]').waitFor({ state: 'visible', timeout: 30_000 })
        await page.waitForTimeout(150)
        const name = `${state}-${width}-${theme}`
        const fit = await measure(page)
        const narrow = width < 300
        const wantSides = narrow ? 0 : state === 'one' ? 0 : state === 'two' ? 1 : 2
        if (fit.scrolls) failures.push(`${name}: the page scrolls sideways`)
        if (fit.height > 29) failures.push(`${name}: the footer is ${fit.height}px high, more than one row`)
        if (fit.mode !== (narrow ? 'current' : 'full')) failures.push(`${name}: the reel is "${fit.mode}"`)
        if (fit.sides !== wantSides) failures.push(`${name}: ${fit.sides} neighbours shown, ${wantSides} wanted`)
        if (!fit.name || fit.name.left < 0 || fit.name.right > width || fit.name.width < 14) failures.push(`${name}: the open kehikko's name is cut off (${JSON.stringify(fit.name)})`)
        if (fit.arrows.length !== 2 || fit.arrows.some((one) => !one || one.left < 0 || one.right > width)) failures.push(`${name}: an arrow is cut off (${JSON.stringify(fit.arrows)})`)
        await page.screenshot({ path: join(OUT, `${name}.png`) })
        shots += 1

        if (state === 'four') {
          /* After ›: the next one is open, and it slid in (with reduced motion, a fade). */
          const before = fit.current
          await page.locator('[data-kehikko-reel-step="next"]').click()
          await page.waitForTimeout(250)
          const after = await measure(page)
          if (after.current === before) failures.push(`${name}: › did not switch (still ${before})`)
          await page.screenshot({ path: join(OUT, `${name}-stepped.png`) })
          shots += 1
          /* Previous's tooltip, inside the window. Not Next's: › was just pressed, and a pressed button keeps its
             tooltip down until the pointer leaves it (`Hint`). Hovered, as a person reaches it. */
          await page.mouse.move(0, 0)
          await page.locator('[data-kehikko-reel-step="previous"]').hover()
          await page.locator('[role="tooltip"]').first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => failures.push(`${name}: Previous has no tooltip`))
          await page.waitForTimeout(250)
          await inside(page, '[data-radix-popper-content-wrapper] > *', width, `${name}-tooltip`)
          await page.screenshot({ path: join(OUT, `${name}-tooltip.png`) })
          shots += 1
          await page.keyboard.press('Escape')
          /* The kehikko menu, opened above the footer. */
          await page.locator('[aria-label="switch kehikko"]').click()
          await page.locator('[data-tour="new-kehikko"]').waitFor({ state: 'visible', timeout: 5000 })
          await inside(page, '[role="menu"]', width, `${name}-menu`)
          await page.screenshot({ path: join(OUT, `${name}-menu.png`) })
          shots += 1
          await page.keyboard.press('Escape')
        }
      }
      await page.close()
    }
  }

  /* The footer's edge follows Settings › Appearance as a container's outline does: every border choice, both themes. */
  const edges = {}
  for (const theme of THEMES) {
    for (const border of BORDERS) {
      for (const width of [900, 200]) {
        const page = await browser.newPage({ viewport: { width, height: 240 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })
        await page.goto(`${origin}/dev/visual/kehikko-reel.html?state=four&theme=${theme}&border=${border}`)
        await page.locator('[data-testid="app-footer"]').waitFor({ state: 'visible', timeout: 30_000 })
        const name = `border-${border}-${width}-${theme}`
        const edge = await page.evaluate(() => {
          const top = (one, side) => {
            const s = getComputedStyle(one)
            return { style: s[`border${side}Style`], color: s[`border${side}Color`], width: s[`border${side}Width`] }
          }
          return { footer: top(document.querySelector('[data-testid="app-footer"]'), 'Top'), frame: top(document.querySelector('[data-shot-frame]'), 'Top') }
        })
        if (JSON.stringify(edge.footer) !== JSON.stringify(edge.frame)) failures.push(`${name}: the footer's edge ${JSON.stringify(edge.footer)} is not the container's ${JSON.stringify(edge.frame)}`)
        const want = border === 'dotted' || border === 'dashed' ? border : 'solid'
        if (edge.footer.style !== want) failures.push(`${name}: the footer's edge is ${edge.footer.style}, not ${want}`)
        if (border === 'none' && !/^rgba\(.*,\s*0\)$|transparent/.test(edge.footer.color)) failures.push(`${name}: "None" leaves the footer's edge ${edge.footer.color}`)
        if (edge.footer.width !== '1px') failures.push(`${name}: the footer's edge is ${edge.footer.width} wide; every choice keeps its one pixel`)
        edges[`${border}-${theme}`] = edge.footer.color
        await page.screenshot({ path: join(OUT, `${name}.png`) })
        shots += 1
        await page.close()
      }
    }
  }
  /* The theme moves the colour: the same choice is not the same line in light and dark. */
  for (const border of BORDERS.filter((one) => one !== 'none')) {
    if (edges[`${border}-light`] === edges[`${border}-dark`]) failures.push(`border-${border}: the footer's edge is ${edges[`${border}-light`]} in both themes`)
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`${shots} screenshots in ${OUT}`)
if (failures.length) {
  console.error(`The kehikko reel does not fit:\n${failures.join('\n')}`)
  process.exit(1)
}
