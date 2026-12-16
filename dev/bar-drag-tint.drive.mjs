/*
 * No press-and-drag from ANY control of the bar tints the kehikko (`test/bar-drag-tint-page.test.ts`): the real page,
 * in WebKit and Chromium, on a scratch host (`dev/scratch-host.mjs`).
 *
 * The class of "dragging in the Pinned dropdown hazes the whole kehikko": a press that starts on something of the
 * host's own chrome and is dragged out selects, or lays a layer over, everything it crosses. `dev/canvas-tint.drive.mjs`
 * walks the one control that was reported; this walks every one there is, so the next control added to the bar is
 * walked the day it is added:
 *
 *  1. every visible control in the bar (`[data-testid="bar"]`: buttons, menu triggers, the Inbox count, links):
 *     pressed on, dragged out to the far corner of the kehikko, measured during the drag, after the release and after
 *     Escape;
 *  2. each one that opens something (a menu, a popover, a list) when pressed — unless its name says it acts
 *     (`ACTS`) — is opened, and a drag is started from the first words in what opened (a label, a heading, an item)
 *     and taken out over the kehikko, measured the same way.
 *
 * Each measure is `no-canvas-tint` (`test/ui/invariants.js`) and the words of the canvas a selection covers. With
 * CHECK=1 any tint fails the run. Browser tests run on bee only (`dev/bee-browser-tests.sh`).
 *
 *     CHECK=1 node dev/bar-drag-tint.drive.mjs
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HOST, bootHost, scratch, stop } from './scratch-host.mjs'

const pw = await import('playwright-core')
const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')
const SHOTS = join(process.env.SHOTS ?? tmpdir(), 'bar-drag-tint')
mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** A control whose name says pressing it DOES something (beyond opening a menu): dragged from, never clicked. */
const ACTS = /restart|reload|quit|stop|remove|delete|uninstall|forget|clear|dismiss|sign out|log out|update now|install/i

/** What opened when a control was pressed: a menu, a popover, a listbox, a dialog. */
const OPENED = '[role="menu"], [role="listbox"], [role="dialog"], [data-radix-popper-content-wrapper], [data-slot="popover-content"], [data-slot="dropdown-menu-content"]'

const failures = []
const results = []

/** What tints the canvas now: `no-canvas-tint`, and words of the canvas under a selection outside `within`. */
async function tint(page, within = null) {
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
        if (within && el.closest(within)?.contains(range.startContainer)) continue
        if (range.intersectsNode(node) && window.__tint.selectable(el)) words += 1
      }
    }
    return { found: found.map((one) => `${one.where}: ${one.detail}`), words }
  }, [checker, within])
}

async function step(engine, page, name, within = null) {
  const seen = await tint(page, within)
  const ok = seen.found.length === 0 && seen.words === 0
  if (!ok) await page.screenshot({ path: join(SHOTS, `${engine}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.png`) }).catch(() => {})
  results.push(`${ok ? 'ok  ' : 'TINT'} ${engine}: ${name}${ok ? '' : ` — ${seen.words} selected text(s) on the canvas; ${seen.found.join('; ') || 'no rule found'}`}`)
  if (!ok) failures.push(`${engine}: ${name}`)
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
}

/** Back to rest: whatever is open closed, nothing selected, the pointer up. */
async function rest(page) {
  await page.mouse.up().catch(() => {})
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape')
  await page.evaluate(() => document.getSelection()?.removeAllRanges())
  await sleep(150)
}

/** The bar's visible controls, each marked so it can be found again, with the name a person reads. */
async function controls(page) {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-testid="bar"]')
    if (!bar) return []
    const out = []
    for (const el of bar.querySelectorAll('button, [role="button"], a[href], [data-inbox-count], [tabindex="0"]')) {
      const box = el.getBoundingClientRect()
      if (box.width < 4 || box.height < 4 || getComputedStyle(el).visibility === 'hidden') continue
      if (out.some((one) => one.el.contains(el))) continue
      el.setAttribute('data-drag-walk', String(out.length))
      const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.getAttribute('data-testid') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
      out.push({ el, name })
    }
    return out.map((one, at) => ({ at, name: one.name }))
  })
}

/** The first words in what is open now, a box to press on, or null. */
async function wordsIn(page) {
  return page.evaluate((opened) => {
    for (const root of document.querySelectorAll(opened)) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (!node.textContent?.trim()) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const box = range.getBoundingClientRect()
        if (box.width > 6 && box.height > 4) return { x: box.x + 3, y: box.y + box.height / 2, text: node.textContent.trim().slice(0, 30) }
      }
    }
    return null
  }, OPENED)
}

try {
  const url = await bootHost('bar-drag-tint')
  for (const [engine, kind] of [['webkit', pw.webkit], ['chromium', pw.chromium]]) {
    const browser = await kind.launch(engine === 'chromium' && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    try {
      const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
      await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
      const page = await context.newPage()
      page.on('pageerror', (error) => failures.push(`${engine}: the page threw: ${error.message}`))
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.react-grid-item', { timeout: 60_000 })
      await page.waitForSelector('[data-testid="bar"]', { timeout: 60_000 })
      await sleep(3_000)
      const far = { x: 1300, y: 820 }
      const listed = await controls(page)
      if (listed.length < 3) failures.push(`${engine}: only ${listed.length} controls found in the bar`)
      results.push(`     ${engine}: ${listed.length} controls in the bar: ${listed.map((one) => one.name).join(' · ')}`)
      for (const { at, name } of listed) {
        const control = page.locator(`[data-drag-walk="${at}"]`)
        if (!(await control.isVisible().catch(() => false))) continue
        const box = await control.boundingBox()
        if (!box) continue
        /* 1. Pressed on the control itself and dragged out over the kehikko. */
        await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, far)
        await step(engine, page, `dragging from “${name}”`)
        await page.mouse.up()
        await step(engine, page, `released after dragging from “${name}”`)
        await rest(page)
        await step(engine, page, `Escape after dragging from “${name}”`)
        /* 2. Opened, and a drag from the first words in what opened. */
        if (ACTS.test(name)) continue
        await control.click({ timeout: 3_000 }).catch(() => {})
        await sleep(400)
        const words = await wordsIn(page)
        if (words) {
          await drag(page, words, far)
          await step(engine, page, `dragging from “${words.text}” in what “${name}” opened`)
          await page.mouse.up()
          await step(engine, page, `released after dragging in what “${name}” opened`)
        }
        await rest(page)
        await step(engine, page, `at rest after “${name}”`)
      }
    } finally {
      await browser.close()
    }
  }
} catch (error) {
  failures.push(`the drive failed: ${error?.stack ?? error}`)
} finally {
  stop()
}

for (const line of results) console.log(line)
if (failures.length) {
  console.log(`\n${failures.length} tint(s) or failure(s):\n  ${failures.join('\n  ')}\nscreenshots in ${SHOTS}`)
  if (process.env.CHECK === '1') process.exit(1)
} else console.log('\nno drag from any bar control tinted the kehikko, in WebKit and Chromium')
