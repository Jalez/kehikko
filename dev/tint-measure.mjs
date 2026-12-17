/*
 * What the tint drives share (`dev/canvas-tint.drive.mjs`, `dev/bar-drag-tint.drive.mjs`): the measure of a tint, a
 * drag with the real pointer, and the real page opened on a scratch host in one engine.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { HOST } from './scratch-host.mjs'

const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * What tints the canvas now, as `no-canvas-tint` reads it, and how many words of the canvas are selected. Text in
 * `within` that holds the selection's start is the person's own selection, not a tint.
 */
export async function tint(page, within = null) {
  return page.evaluate(([source, within]) => {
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
        /* The reading block the drag started in is the person's selection; anything else selected is a tint. */
        if (within && el.closest(within) && el.closest(within).contains(range.startContainer)) continue
        if (range.intersectsNode(node) && window.__tint.selectable(el)) words += 1
      }
    }
    return { found: found.map((one) => `${one.where}: ${one.detail}`), words }
  }, [checker, within])
}

/** Press at `from` and move to `to` in twelve steps, the button still down. */
export async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
}

/** The real page at `url` in one engine, 1400×900, with no release feed; a page error is a failure. */
export async function openPage(engine, kind, url, failures) {
  const browser = await kind.launch(engine === 'chromium' && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${engine}: the page threw: ${error.message}`))
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.react-grid-item', { timeout: 60_000 })
  return { browser, page }
}
