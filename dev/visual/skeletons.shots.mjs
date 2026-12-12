/*
 * Screenshots of what is shown while something is read or drawn (`src/components/ui/skeleton.tsx`,
 * `src/skeleton.css`, the switch's bar in `src/app/CanvasSurface.tsx`): the modules list being read, a
 * release's notes being read and the canvas while a switch prepares — at 380, 280 and 200 pixels, light
 * and dark, moving and under reduced motion. Drawn by Vite from `dev/visual/skeletons.html`; run in GitHub
 * Actions (`.github/workflows/visual.yml`), which keeps the pictures as the `skeleton-shots` artifact.
 *
 * It fails when a placeholder is wider than its box, when anything animates other than transform or
 * opacity, when anything moves under reduced motion, or when a wait has no words for a screen reader.
 *
 *     node dev/visual/skeletons.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory; BROWSERS=webkit,chromium
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-skeleton-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const CELLS = ['list', 'notes', 'switch']

mkdirSync(OUT, { recursive: true })
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const address = server.httpServer?.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const pw = await import('playwright-core')
let browser = null
let drawnIn = null
for (const name of (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)) {
  try {
    browser = await pw[name].launch()
    drawnIn = name
    break
  } catch (error) {
    console.log(`${name}: not installed here (${String(error).split('\n')[0]})`)
  }
}
if (!browser) {
  console.error('no browser to draw in')
  process.exit(1)
}
const failures = []
let shots = 0
try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      for (const motion of ['no-preference', 'reduce']) {
        const page = await browser.newPage({ viewport: { width: width + 40, height: 760 }, deviceScaleFactor: 2, reducedMotion: motion })
        await page.goto(`${origin}/dev/visual/skeletons.html?width=${width}&theme=${theme}`)
        await page.locator('[data-shot="list"]').waitFor({ state: 'visible', timeout: 30_000 })
        const still = motion === 'reduce'
        const tag = `${width}-${theme}${still ? '-still' : ''}`
        const seen = await page.evaluate(() => ({
          animated: document.getAnimations().map((one) => ({ name: one.animationName ?? '', properties: [...new Set(one.effect.getKeyframes().flatMap((frame) => Object.keys(frame)))].filter((key) => !['offset', 'easing', 'composite', 'computedOffset'].includes(key)) })),
          wide: [...document.querySelectorAll('[data-shot]')].filter((cell) => cell.scrollWidth > cell.clientWidth + 1).map((cell) => cell.getAttribute('data-shot')),
          unsaid: [...document.querySelectorAll('[role="status"]')].filter((one) => !one.textContent.trim()).length,
        }))
        const running = seen.animated.filter((one) => one.name !== 'switch-bar-in')
        if (still && running.length) failures.push(`${tag}: ${running.length} animations under reduced motion`)
        if (!still && !running.length) failures.push(`${tag}: nothing moves`)
        for (const one of seen.animated) {
          const other = one.properties.filter((key) => key !== 'transform' && key !== 'opacity')
          if (other.length) failures.push(`${tag}: ${one.name} animates ${other.join(', ')}`)
        }
        for (const cell of seen.wide) failures.push(`${tag}: ${cell} is wider than its box`)
        if (seen.unsaid) failures.push(`${tag}: ${seen.unsaid} waits with no words`)
        if (!still) await page.waitForTimeout(500)
        for (const cell of CELLS) {
          await page.locator(`[data-shot="${cell}"]`).screenshot({ path: join(OUT, `${cell}-${tag}.png`) })
          shots += 1
        }
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`${shots} screenshots in ${OUT}, drawn in ${drawnIn}`)
if (failures.length) {
  console.error(`The waits are not right:\n${failures.join('\n')}`)
  process.exit(1)
}
