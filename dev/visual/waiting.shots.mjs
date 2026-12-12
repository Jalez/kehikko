/*
 * Screenshots of a module's cover while its page is on its way (`src/canvas/CoverMotion.tsx`,
 * `src/host/coverMotion.ts`, `src/waiting.css`): each of the six motions, the line and the folded chip,
 * and one module through every phase the host says — at 380, 280 and 200 pixels, light and dark, moving
 * and under reduced motion; then the hand-over into the page as a frame sequence and a WebKit recording.
 * Drawn by Vite from `dev/visual/waiting.html`, with the real theme and components; run in GitHub Actions
 * (`.github/workflows/visual.yml`), which keeps the pictures as the `waiting-shots` artifact.
 *
 * It fails when:
 *   - a cover is wider than its container, or scrolls sideways;
 *   - a phase says other words than the host's (`EXPECTED`);
 *   - anything on a cover animates a property other than transform or opacity;
 *   - under reduced motion anything on a cover animates at all;
 *   - on the hand-over the page is not drawn at once, or the cover does not fade and then go.
 * It prints the frames the browser painted per second while six covers move (WebKit, then Chromium).
 *
 *     node dev/visual/waiting.shots.mjs     # SHOTS_DIR=<dir>, else a temporary directory; BROWSERS=webkit,chromium
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'kehikko-waiting-shots')
const WIDTHS = [380, 280, 200]
const THEMES = ['light', 'dark']
const MOTIONS = ['breathe', 'orbit', 'sweep', 'ripple', 'hop', 'sway']
const EXPECTED = {
  starting: 'Starting…',
  installing: 'Installing what it needs — the first time takes a minute',
  updating: 'Updating — restarting on the new code…',
  restarting: 'Restarting…',
  connecting: 'Connecting…',
  'own-words': 'Loading the plan…',
  loading: 'Loading Module…',
}

mkdirSync(OUT, { recursive: true })
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const address = server.httpServer?.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const pw = await import('playwright-core')
const failures = []
let shots = 0

/** What moves on the covers in the page: each animation's target and the properties it changes. */
const ANIMATED = () =>
  document
    .getAnimations()
    .filter((one) => one.effect?.target?.closest?.('[data-cover-icon], .cover-leaving'))
    .map((one) => ({ name: one.animationName ?? '', properties: [...new Set(one.effect.getKeyframes().flatMap((frame) => Object.keys(frame)))].filter((key) => !['offset', 'easing', 'composite', 'computedOffset'].includes(key)) }))

/** The cells that are wider than their box, or scroll sideways. */
const OVERFLOW = () =>
  [...document.querySelectorAll('[data-shot]')].flatMap((cell) => {
    const box = cell.getBoundingClientRect()
    return [...cell.querySelectorAll('[data-cover-layout], [data-shot-cell]')]
      .filter((one) => one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > box.right + 1)
      .map(() => cell.getAttribute('data-shot'))
  })

async function launch(name) {
  try {
    return await pw[name].launch()
  } catch (error) {
    console.log(`${name}: not installed here (${String(error).split('\n')[0]})`)
    return null
  }
}

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const engines = []
for (const name of BROWSERS) {
  const browser = await launch(name)
  if (browser) engines.push({ name, browser })
}
if (!engines.length) {
  console.error('no browser to draw in')
  process.exit(1)
}
/* The pictures in the app's engine when it is here, else the first there is. */
const { name: drawnIn, browser } = engines[0]

try {
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      for (const motion of ['no-preference', 'reduce']) {
        const page = await browser.newPage({ viewport: { width: 2 * width + 60, height: 900 }, deviceScaleFactor: 2, reducedMotion: motion })
        for (const view of ['motions', 'phases']) {
          await page.goto(`${origin}/dev/visual/waiting.html?view=${view}&width=${width}&theme=${theme}`)
          await page.locator('[data-shot]').first().waitFor({ state: 'visible', timeout: 30_000 })
          const still = motion === 'reduce'
          const animated = await page.evaluate(ANIMATED)
          const tag = `${view}-${width}-${theme}${still ? '-still' : ''}`
          if (still && animated.length) failures.push(`${tag}: ${animated.length} animations under reduced motion (${animated.map((one) => one.name).join(', ')})`)
          if (!still && view === 'motions' && !animated.length) failures.push(`${tag}: nothing moves`)
          for (const one of animated) {
            const other = one.properties.filter((key) => key !== 'transform' && key !== 'opacity')
            if (other.length) failures.push(`${tag}: ${one.name} animates ${other.join(', ')}`)
          }
          for (const cell of await page.evaluate(OVERFLOW)) failures.push(`${tag}: ${cell} is wider than its container`)
          if (view === 'phases') {
            for (const [key, words] of Object.entries(EXPECTED)) {
              const said = await page.locator(`[data-shot="phase-${key}"] [data-cover-layout]`).first().evaluate((one) => `${one.textContent} ${one.querySelector('[aria-label]')?.getAttribute('aria-label') ?? ''}`)
              if (!said.includes(words)) failures.push(`${tag}: ${key} says "${said}", not "${words}"`)
            }
          }
          const cells = view === 'motions' ? [...MOTIONS.map((one) => `motion-${one}`), 'line', 'folded'] : Object.keys(EXPECTED).map((one) => `phase-${one}`)
          for (const cell of cells) {
            await page.locator(`[data-shot="${cell}"]`).screenshot({ path: join(OUT, `${cell}-${width}-${theme}${still ? '-still' : ''}.png`) })
            shots += 1
          }
        }
        await page.close()
      }
    }
  }

  /* The hand-over: frames before, at and after the page is shown, in the app's engine; and a recording. */
  for (const theme of THEMES) {
    const context = await browser.newContext({ viewport: { width: 420, height: 320 }, deviceScaleFactor: 2, recordVideo: drawnIn === 'webkit' ? { dir: join(OUT, `handover-${theme}-video`), size: { width: 420, height: 320 } } : undefined })
    const page = await context.newPage()
    await page.goto(`${origin}/dev/visual/waiting.html?view=handover&theme=${theme}`)
    await page.locator('[data-shot="handover"] [data-testid="module-cover"]').waitFor({ state: 'visible', timeout: 30_000 })
    await page.waitForTimeout(1200)
    await page.locator('[data-shot="handover"]').screenshot({ path: join(OUT, `handover-${theme}-0-covered.png`) })
    await page.evaluate(() => window.go())
    const at = await page.evaluate(() => ({ drawn: !!document.querySelector('[data-shot-page-drawn]'), leaving: !!document.querySelector('[data-cover-leaving]') }))
    if (!at.drawn) failures.push(`handover-${theme}: the page was not drawn the moment it was shown`)
    if (!at.leaving) failures.push(`handover-${theme}: no cover giving way`)
    for (const ms of [60, 120, 180]) {
      await page.waitForTimeout(60)
      await page.locator('[data-shot="handover"]').screenshot({ path: join(OUT, `handover-${theme}-${ms}ms.png`) })
    }
    await page.waitForFunction(() => !document.querySelector('[data-cover-leaving]'), null, { timeout: 3000 }).catch(() => failures.push(`handover-${theme}: the cover did not go after its fade`))
    await page.locator('[data-shot="handover"]').screenshot({ path: join(OUT, `handover-${theme}-9-page.png`) })
    shots += 5
    await context.close()
  }

  /* Frames per second while six covers move, in each engine here. Said, not judged: a runner's pace is not the app's. */
  for (const { name, browser: one } of engines) {
    const page = await one.newPage({ viewport: { width: 1280, height: 800 } })
    await page.goto(`${origin}/dev/visual/waiting.html?view=motions&width=380&theme=dark`)
    await page.locator('[data-shot]').first().waitFor({ state: 'visible', timeout: 30_000 })
    const fps = await page.evaluate(
      () =>
        new Promise((done) => {
          let frames = 0
          const from = performance.now()
          const tick = (now) => {
            frames += 1
            if (now - from < 2000) requestAnimationFrame(tick)
            else done(Math.round((frames * 1000) / (now - from)))
          }
          requestAnimationFrame(tick)
        }),
    )
    console.log(`${name}: ${fps} frames a second while six covers move`)
    await page.close()
  }
} finally {
  for (const { browser: one } of engines) await one.close()
  await server.close()
}
console.log(`${shots} screenshots in ${OUT}, drawn in ${drawnIn}`)
if (failures.length) {
  console.error(`The waits are not right:\n${failures.join('\n')}`)
  process.exit(1)
}
