/*
 * Does a kehikko fill to its bottom? On a scratch host (`dev/scratch-host.mjs`),
 * in Chromium and WebKit, at several window heights:
 *
 *     node dev/fill-to-bottom.drive.mjs                  # SHOTS=<dir> saves screenshots
 *     BROWSERS=chromium HEIGHTS=823 node dev/fill-to-bottom.drive.mjs
 *     MODE=before SHOTS=<dir> node dev/fill-to-bottom.drive.mjs   # a host from before: measure and shoot, judge nothing
 *
 * The person's report: "often times kehikko leaves some empty space at the
 * bottom to which you can't expand to." The rows used to be floored to whole
 * pixels (up to one a row left under the last), and twenty-eight of them made a
 * resize move in steps of thirty-odd pixels (`src/shared/fit.ts`).
 *
 * Each height: Beta stands the full height of the right half, Alpha over Gamma
 * on the left, with free rows under Gamma. Gamma's bottom corner is pulled down
 * past the bottom of the window with the real pointer. Then Beta and Gamma must
 * both end within a pixel of the canvas's bottom less its 8-pixel gap — the
 * same gap there is at its right edge — Gamma must be stored reaching the last
 * row, and neither the canvas nor the page may scroll.
 *
 * Then a kehikko fits the app (`kehikko-fits`, docs/ui-rules.md): a typical
 * kehikko (two halves over a full-width row) and one of twelve narrow columns
 * the full height (each under 120 pixels at 1280, which 0.20.0 redrew as one
 * column and scrolled), at 1280 × 823, on short windows (1280 × 520 and
 * 1280 × 360, where the gap between rows gives way) and at 380, 280 and 200 pixels wide:
 * every container inside the canvas's own area, and neither the canvas nor
 * the page scrolling. `FITS=0` skips it; `FITS=only` runs only it.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { bootHost, freePort, HOST, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'chromium,webkit').split(',').filter(Boolean)
const SHOTS = process.env.SHOTS ?? null
const BEFORE = process.env.MODE === 'before'
/* The rows the host being driven counts in: a host from before had 28. */
const ROWS = BEFORE ? 28 : 56
const HEIGHTS = (process.env.HEIGHTS ?? '700,823,900,1117').split(',').map(Number)
const WIDTH = 1280
const GAP = 8
const CEILING = 20000
const FITS = process.env.FITS ?? '1'
const BUN = process.env.BUN ?? 'bun'
/* Nine more stand-ins beside the scratch host's three: twelve containers for the narrow kehikko. */
const MORE = ['delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda', 'mu'].map((name) => ({ id: `kehikot.${name}`, name: name[0].toUpperCase() + name.slice(1) }))
const TWELVE = ['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma', ...MORE.map((one) => one.id)]
const KEHIKOT = {
  typical: [
    { i: 'kehikot.alpha', x: 0, y: 0, w: 12, h: 28 },
    { i: 'kehikot.beta', x: 12, y: 0, w: 12, h: 28 },
    { i: 'kehikot.gamma', x: 0, y: 28, w: 24, h: 28 },
  ],
  'twelve columns': TWELVE.map((i, n) => ({ i, x: n * 2, y: 0, w: 2, h: 56 })),
}
const FIT_SIZES = [
  { width: 1280, height: 823 },
  /* Short windows, where the gap between rows gives way so the kehikko still fits (`rowGapFor`). */
  { width: 1280, height: 520 },
  { width: 1280, height: 360 },
  { width: 380, height: 700 },
  { width: 280, height: 700 },
  { width: 200, height: 700 },
]
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}
const rows = (old) => (old * ROWS) / 28

/* And in the columns of the host it drives: twelve before, twenty-four now. */
const cols = (old) => (BEFORE ? old : old * 2)

const PLACEMENTS = [
  { i: 'kehikot.alpha', x: 0, y: 0, w: cols(6), h: rows(10) },
  { i: 'kehikot.gamma', x: 0, y: rows(10), w: cols(6), h: rows(8) },
  { i: 'kehikot.beta', x: cols(6), y: 0, w: cols(6), h: rows(28) },
]

const send = async (method, path, body) => {
  const response = await fetch(`http://127.0.0.1:${scratch.api}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

const painted = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))

async function steadyBox(page, locator) {
  const deadline = Date.now() + CEILING
  let last = null
  for (;;) {
    const box = await locator.boundingBox()
    if (box && last && ['x', 'y', 'width', 'height'].every((key) => Math.abs(box[key] - last[key]) < 0.5)) return box
    last = box
    if (Date.now() > deadline) return box
    await painted(page)
  }
}

/** Where each container ends against the canvas, and whether anything scrolls. */
const MEASURE = () => {
  const main = document.querySelector('main')
  const canvas = main.getBoundingClientRect()
  const out = { room: main.clientHeight, fraction: canvas.height, scrolls: {}, items: {} }
  out.scrolls = {
    canvasDown: main.scrollHeight - main.clientHeight,
    canvasAcross: main.scrollWidth - main.clientWidth,
    pageDown: document.scrollingElement.scrollHeight - window.innerHeight,
  }
  for (const id of ['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma']) {
    const item = document.querySelector(`[data-module="${id}"]`)?.closest('.react-grid-item')
    if (!item) continue
    const box = item.getBoundingClientRect()
    out.items[id] = { below: canvas.top + main.clientHeight - box.bottom, right: canvas.left + main.clientWidth - box.right, height: box.height }
  }
  return out
}

async function pullToBottom(page, id) {
  const item = page.locator('.react-grid-item', { has: page.locator(`[data-module="${id}"]`) }).first()
  /* Over its header, where the corners are revealed. */
  const grip = await steadyBox(page, item.locator('.container-grip').first())
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await painted(page)
  const handle = await steadyBox(page, item.locator('.react-resizable-handle-se'))
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
  const to = (await page.evaluate(() => window.innerHeight)) - 1
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= 12; step += 1) await page.mouse.move(from.x, from.y + ((to - from.y) * step) / 12)
  await page.mouse.up()
  await page.waitForTimeout(700)
  await steadyBox(page, item)
}

/** The browser, or nothing (and a failure said) when it cannot start. */
async function launched(kind, browserType) {
  try {
    return await browserType.launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return null
  }
}

/** The kehikko the page opens on: project-a's Wide. */
async function wideKehikko() {
  const canvases = (await (await fetch(`http://127.0.0.1:${scratch.api}/host/canvases`)).json()).canvases
  return canvases.find((one) => one.name === 'Wide' && one.project === canvases[0].project)
}

async function drive(kind, browserType, PAGE) {
  const browser = await launched(kind, browserType)
  if (!browser) return
  const target = await wideKehikko()
  for (const height of HEIGHTS) {
    const run = `${kind} ${WIDTH}x${height}`
    await send('PATCH', `/host/canvases/${target.id}`, { placements: PLACEMENTS })
    const context = await browser.newContext({ viewport: { width: WIDTH, height } })
    await context.addCookies([scratch.cookie])
    const page = await context.newPage()
    page.on('pageerror', (error) => failures.push(`${run}: the page threw: ${error.message}`))
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
    await page.waitForSelector('[data-module="kehikot.gamma"]', { timeout: 15000 })
    await page.waitForTimeout(800)

    await pullToBottom(page, 'kehikot.gamma')
    /* The pointer off the canvas, so no hover state is in the picture. */
    await page.mouse.move(WIDTH / 2, 2)
    await page.waitForTimeout(300)
    const seen = await page.evaluate(MEASURE)
    const stored = (await (await fetch(`http://127.0.0.1:${scratch.api}/host/canvases`)).json()).canvases
      .find((one) => one.id === target.id)
      .placements.find((p) => p.i === 'kehikot.gamma')
    const beta = seen.items['kehikot.beta']
    const gamma = seen.items['kehikot.gamma']
    say(
      `${run}: canvas ${seen.room}px (${seen.fraction.toFixed(2)}), below beta ${beta?.below.toFixed(2)}, below gamma ${gamma?.below.toFixed(2)}, ` +
        `right of beta ${beta?.right.toFixed(2)}, gamma stored y ${stored?.y} h ${stored?.h} of ${ROWS}, scrolls ${JSON.stringify(seen.scrolls)}`,
    )
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true })
      await page.screenshot({ path: join(SHOTS, `${BEFORE ? 'before' : 'after'}-${kind}-${WIDTH}x${height}.png`) })
    }
    if (!BEFORE) {
      expect(!!beta && Math.abs(beta.below - GAP) <= 1, `${run}: Beta, stored at the bottom, ends ${beta?.below.toFixed(2)}px above the canvas's bottom (wanted ${GAP} ± 1)`)
      expect(!!gamma && Math.abs(gamma.below - GAP) <= 1, `${run}: Gamma, resized to the bottom, ends ${gamma?.below.toFixed(2)}px above the canvas's bottom (wanted ${GAP} ± 1)`)
      expect(!!beta && Math.abs(beta.below - beta.right) <= 1, `${run}: the gap below is the gap at the right (${beta?.below.toFixed(2)} and ${beta?.right.toFixed(2)})`)
      expect(stored && stored.y + stored.h === ROWS, `${run}: Gamma is stored reaching the last row (${stored && stored.y} + ${stored && stored.h})`)
      expect(seen.scrolls.canvasDown <= 0 && seen.scrolls.canvasAcross <= 0, `${run}: the canvas does not scroll (${seen.scrolls.canvasDown}, ${seen.scrolls.canvasAcross})`)
      expect(seen.scrolls.pageDown <= 0, `${run}: the page does not scroll (${seen.scrolls.pageDown})`)
    }
    await context.close()
  }
  await browser.close()
}

/** Every container against the canvas's own area (its client box), and whether the canvas or the page scrolls. */
const FITTING = (ids) => {
  const main = document.querySelector('main[data-canvas]')
  if (!main) return { missing: ['the canvas'], outside: [], scrolls: {} }
  const box = main.getBoundingClientRect()
  const area = { left: box.left + main.clientLeft, top: box.top + main.clientTop }
  area.right = area.left + main.clientWidth
  area.bottom = area.top + main.clientHeight
  const missing = []
  const outside = []
  let narrowest = Infinity
  for (const id of ids) {
    const el = main.querySelector(`[data-module="${id}"]`)
    if (!el) {
      missing.push(id)
      continue
    }
    const r = el.getBoundingClientRect()
    narrowest = Math.min(narrowest, r.width)
    const over = { left: area.left - r.left, top: area.top - r.top, right: r.right - area.right, bottom: r.bottom - area.bottom }
    const past = Object.entries(over).filter(([, by]) => by > 1)
    if (past.length) outside.push(`${id} ${past.map(([side, by]) => `${by.toFixed(1)}px past the ${side}`).join(', ')}`)
  }
  const page = document.scrollingElement ?? document.documentElement
  return {
    missing,
    outside,
    narrowest: Math.round(narrowest),
    canvas: `${Math.round(area.right - area.left)}x${Math.round(area.bottom - area.top)}`,
    scrolls: {
      canvasDown: main.scrollHeight - main.clientHeight,
      canvasAcross: main.scrollWidth - main.clientWidth,
      pageDown: Math.max(page.scrollHeight, document.body.scrollHeight) - window.innerHeight,
      pageAcross: Math.max(page.scrollWidth, document.body.scrollWidth) - window.innerWidth,
    },
  }
}

/** A typical kehikko and one of twelve narrow columns, at full size and at 380, 280 and 200 pixels: each fits the app. */
async function fits(kind, browserType, PAGE) {
  const browser = await launched(kind, browserType)
  if (!browser) return
  const target = await wideKehikko()
  for (const [name, placements] of Object.entries(KEHIKOT)) {
    await send('PATCH', `/host/canvases/${target.id}`, { placements })
    const ids = placements.map((one) => one.i)
    const context = await browser.newContext({ viewport: FIT_SIZES[0] })
    await context.addCookies([scratch.cookie])
    const page = await context.newPage()
    page.on('pageerror', (error) => failures.push(`${kind} ${name}: the page threw: ${error.message}`))
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    for (const id of ids) await page.waitForSelector(`main[data-canvas] [data-module="${id}"]`, { timeout: 30000 })
    for (const size of FIT_SIZES) {
      const run = `${kind} ${name} ${size.width}x${size.height}`
      await page.setViewportSize(size)
      /* Laid out again for the new size: the last container's box still for two frames running. */
      await steadyBox(page, page.locator(`main[data-canvas] [data-module="${ids.at(-1)}"]`))
      await page.mouse.move(size.width / 2, 2)
      await page.waitForTimeout(300)
      const seen = await page.evaluate(FITTING, ids)
      say(`${run}: canvas ${seen.canvas}, narrowest container ${seen.narrowest}px, scrolls ${JSON.stringify(seen.scrolls)}`)
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true })
        await page.screenshot({ path: join(SHOTS, `fits-${kind}-${name.replace(/\s+/g, '-')}-${size.width}x${size.height}.png`) })
      }
      expect(seen.missing.length === 0, `${run}: every container is drawn (${seen.missing.join(', ') || 'all'})`)
      expect(seen.outside.length === 0, `${run}: every container lies inside the canvas${seen.outside.length ? ` (${seen.outside.join('; ')})` : ''}`)
      expect(seen.scrolls.canvasDown <= 1 && seen.scrolls.canvasAcross <= 1, `${run}: the canvas does not scroll (${seen.scrolls.canvasDown}, ${seen.scrolls.canvasAcross})`)
      expect(seen.scrolls.pageDown <= 1 && seen.scrolls.pageAcross <= 1, `${run}: the page does not scroll (${seen.scrolls.pageDown}, ${seen.scrolls.pageAcross})`)
    }
    await context.close()
  }
  await browser.close()
}

try {
  const PAGE = await bootHost('kehikko-fill-to-bottom', {
    modules: async ({ origins, start }) => {
      const out = []
      for (const one of MORE) {
        const port = await freePort()
        start(BUN, [join(HOST, 'test/fixtures/standin/server.ts'), one.id, one.name, String(port), origins.join(' ')], `${one.name}.log`)
        out.push({ ...one, port })
      }
      return out
    },
  })
  for (const kind of BROWSERS) {
    if (FITS !== 'only') await drive(kind, pw[kind], PAGE)
    if (FITS !== '0' && !BEFORE) await fits(kind, pw[kind], PAGE)
  }
} catch (error) {
  failures.push(`the drive itself failed: ${error.stack ?? error}`)
}
if (failures.length) {
  console.log(`\n${failures.length} failure(s):`)
  for (const failure of failures) console.log(`  - ${failure}`)
  process.exit(1)
}
console.log('\nall good')
process.exit(0)
