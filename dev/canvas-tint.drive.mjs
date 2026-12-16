/*
 * "What is this select thing that clouds the whole kehikot?" — the real page, in WebKit (the desktop app's
 * engine) and Chromium, on a scratch host (`dev/scratch-host.mjs`), pressed with the real pointer and keys:
 *
 *  - the person's repro: open the Pinned menu, press on its label and drag out over the kehikko, measured
 *    during the drag, after the release and after Escape;
 *  - a drag that starts on the kehikko itself, between the containers;
 *  - select all (Cmd+A, Ctrl+A on bee) with focus on the page.
 *
 * Each is measured by `no-canvas-tint` (`test/ui/invariants.js`): a text selection painted over a container or a
 * module's page, or a translucent layer over the window with no named dialog. A screenshot of each step goes to
 * `$SHOTS/canvas-tint/` (or the temp directory). With CHECK=1 any tint fails the run.
 *
 * Browser tests run on bee only (`dev/bee-browser-tests.sh`, `test/canvas-tint-page.test.ts`).
 *
 *     CHECK=1 node dev/canvas-tint.drive.mjs
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HOST, bootHost, stop } from './scratch-host.mjs'

const pw = await import('playwright-core')
const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')
const SHOTS = join(process.env.SHOTS ?? tmpdir(), 'canvas-tint')
mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const failures = []
const results = []

/** What tints the canvas now, as `no-canvas-tint` reads it, and how many words of the canvas are selected. */
async function tint(page) {
  return page.evaluate((source) => {
    if (!window.__tint) window.__tint = new Function(`${source}; return { checkUi, selectable }`)()
    const found = window.__tint.checkUi(document, { layout: true }).filter((one) => one.rule === 'no-canvas-tint')
    const selection = document.getSelection()
    let words = 0
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      const range = selection.getRangeAt(0)
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const el = node.parentElement
        if (!el || !node.textContent?.trim() || el.closest('[role="menu"]')) continue
        if (range.intersectsNode(node) && window.__tint.selectable(el)) words += 1
      }
    }
    return { found: found.map((one) => `${one.where}: ${one.detail}`), words }
  }, checker)
}

async function step(engine, page, name) {
  const seen = await tint(page)
  const shot = join(SHOTS, `${engine}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`)
  await page.screenshot({ path: shot }).catch(() => {})
  const ok = seen.found.length === 0 && seen.words === 0
  results.push(`${ok ? 'ok  ' : 'TINT'} ${engine}: ${name}${ok ? '' : ` — ${seen.words} selected text(s) on the canvas; ${seen.found.join('; ') || 'no rule found'}`}`)
  if (!ok) failures.push(`${engine}: ${name}`)
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
}

try {
  const url = await bootHost('canvas-tint')
  for (const [engine, kind] of [['webkit', pw.webkit], ['chromium', pw.chromium]]) {
    const browser = await kind.launch(engine === 'chromium' && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    try {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
      await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
      const page = await context.newPage()
      page.on('pageerror', (error) => failures.push(`${engine}: the page threw: ${error.message}`))
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.react-grid-item', { timeout: 60_000 })
      await page.waitForSelector('[data-testid="pin-here"]:not([disabled])', { timeout: 60_000 })
      await sleep(3_000)
      await step(engine, page, 'at rest')

      /* The person's repro: the Pinned menu, a press on its label, dragged out over the kehikko. */
      if ((await page.locator('[data-testid="pinned-menu"]').count()) === 0) await page.click('[data-testid="pin-here"]')
      await page.waitForSelector('[data-testid="pinned-menu"]', { timeout: 10_000 })
      await page.click('[data-testid="pinned-menu"]')
      const label = page.locator('[data-testid="pinned-list"] [data-slot="dropdown-menu-label"]')
      await label.waitFor({ timeout: 10_000 })
      const box = await label.boundingBox()
      await drag(page, { x: box.x + 4, y: box.y + box.height / 2 }, { x: 1300, y: 820 })
      await step(engine, page, 'dragging from the Pinned menu over the kehikko')
      await page.mouse.up()
      await step(engine, page, 'released after dragging from the Pinned menu')
      await page.keyboard.press('Escape')
      await sleep(300)
      await step(engine, page, 'Escape after dragging from the Pinned menu')

      /* A drag that starts on the kehikko, in the gap left of the first container, to the far corner. */
      await page.mouse.click(700, 890)
      const first = await page.locator('.react-grid-item').first().boundingBox()
      await drag(page, { x: Math.max(2, first.x - 3), y: first.y + first.height / 2 }, { x: 1390, y: 880 })
      await page.mouse.up()
      await step(engine, page, 'a drag across the kehikko')
      await page.keyboard.press('Escape')

      /* Select all, with focus on the page itself. */
      await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))
      await page.keyboard.press('ControlOrMeta+A')
      await sleep(300)
      await step(engine, page, 'select all')
      await page.keyboard.press('Escape')
      await sleep(300)
      await step(engine, page, 'Escape after select all')
    } finally {
      await browser.close()
    }
  }
} catch (error) {
  failures.push(`the drive broke: ${error?.stack ?? error}`)
} finally {
  await stop()
}

for (const line of results) console.log(line)
console.log(`screenshots in ${SHOTS}`)
if (failures.length) {
  console.log(`the canvas was tinted: ${failures.join('; ')}`)
  if (process.env.CHECK === '1') process.exit(1)
} else console.log('nothing tinted the canvas, in WebKit and Chromium')
