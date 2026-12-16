/*
 * "What is this select thing that clouds the whole kehikot?" — the real page, in WebKit (the desktop app's
 * engine) and Chromium, on a scratch host (`dev/scratch-host.mjs`), pressed with the real pointer and keys:
 *
 *  - the person's repro: open the Pinned menu, press on its label and drag out over the kehikko, measured
 *    during the drag, after the release and after Escape;
 *  - a drag that starts on the kehikko itself, between the containers;
 *  - select all (Cmd+A, Ctrl+A on bee) with focus on the page;
 *  - reading text stays the person's: an Inbox item's words in the bar's Inbox list, dragged out across the
 *    kehikko, select only within that item and are copied; text in a module's own page keeps its selection.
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

import { HOST, bootHost, scratch, stop } from './scratch-host.mjs'

const pw = await import('playwright-core')
const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')
const SHOTS = join(process.env.SHOTS ?? tmpdir(), 'canvas-tint')
mkdirSync(SHOTS, { recursive: true })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const failures = []
const results = []

/** What tints the canvas now, as `no-canvas-tint` reads it, and how many words of the canvas are selected. */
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
        /* The reading block the drag started in is the person's selection; anything else selected is a tint. */
        if (within && el.closest(within) && el.closest(within).contains(range.startContainer)) continue
        if (range.intersectsNode(node) && window.__tint.selectable(el)) words += 1
      }
    }
    return { found: found.map((one) => `${one.where}: ${one.detail}`), words }
  }, [checker, within])
}

async function step(engine, page, name, { within = null } = {}) {
  const seen = await tint(page, within)
  const shot = join(SHOTS, `${engine}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`)
  await page.screenshot({ path: shot }).catch(() => {})
  const ok = seen.found.length === 0 && seen.words === 0
  results.push(`${ok ? 'ok  ' : 'TINT'} ${engine}: ${name}${ok ? '' : ` — ${seen.words} selected text(s) on the canvas; ${seen.found.join('; ') || 'no rule found'}`}`)
  if (!ok) failures.push(`${engine}: ${name}`)
}

/** What a copy (the keyboard's, else the command's) puts on the clipboard: the selection at the copy event. */
async function copy(page) {
  await page.evaluate(() => {
    window.__copied = null
    document.addEventListener('copy', () => (window.__copied = document.getSelection()?.toString() ?? ''), { once: true })
  })
  await page.keyboard.press('ControlOrMeta+C')
  await sleep(200)
  const got = await page.evaluate(() => window.__copied)
  if (got !== null) return got
  return page.evaluate(() => {
    document.addEventListener('copy', () => (window.__copied = document.getSelection()?.toString() ?? ''), { once: true })
    document.execCommand('copy')
    return window.__copied ?? ''
  })
}

/** An item in the open project's Inbox, as a module reports one, so the bar's Inbox list has words to read. */
async function anItem(url) {
  const api = `http://127.0.0.1:${scratch.api}`
  const asPage = { origin: new URL(url).origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
  const { canvases } = await (await fetch(`${api}/host/canvases`, { headers: asPage })).json()
  const project = canvases.find((one) => one.project !== null)?.project
  const said = await fetch(`${api}/host/inbox/report`, {
    method: 'POST',
    headers: asPage,
    body: JSON.stringify({ project, module: 'kehikot.alpha', name: 'Alpha', items: [{ id: 'retired', state: 'attention', label: 'Diff Viewer is retired and still installed. Uninstall it?' }] }),
  })
  if (!said.ok) throw new Error(`reporting an Inbox item: ${said.status} ${await said.text()}`)
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
}

try {
  const url = await bootHost('canvas-tint')
  await anItem(url)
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

      /* Reading text is still the person's to select and copy, and the selection stays in it. An Inbox item's
         words in the bar's Inbox list, dragged out across the kehikko, then copied. */
      await page.click('[data-inbox-count]')
      const item = page.locator('[data-inbox-top] li').first()
      await item.waitFor({ timeout: 10_000 })
      const said = (await item.textContent())?.trim() ?? ''
      const at = await item.boundingBox()
      const look = () =>
        page.evaluate(() => {
          const li = document.querySelector('[data-inbox-top] li')
          const s = document.getSelection()
          const st = li ? getComputedStyle(li) : null
          return `li user-select ${st?.userSelect || st?.webkitUserSelect}; selection "${s?.toString().slice(0, 40)}" collapsed ${s?.isCollapsed} anchor ${s?.anchorNode?.nodeName} in li ${li?.contains(s?.anchorNode ?? null)}`
        })
      if (process.env.DEBUG_TINT) {
        await page.evaluate(() => {
          window.__seen = []
          document.addEventListener('selectionchange', () => {
            const s = document.getSelection()
            const said = `${s?.anchorNode?.nodeName}@${s?.anchorOffset}→${s?.focusNode?.nodeName}${s?.focusNode?.nodeType === 1 ? `<${s.focusNode.tagName}>` : ''}@${s?.focusOffset} "${s?.toString().slice(0, 25)}"`
            if (window.__seen.at(-1) !== said) window.__seen.push(said)
          })
        })
      }
      /* Along its words and on out past its end, right and down across the kehikko, as a person selects a line to
         copy it and overshoots. */
      const line = at.y + at.height / 2
      await drag(page, { x: at.x + 2, y: line }, { x: at.x + at.width - 4, y: line })
      for (let i = 1; i <= 12; i += 1) await page.mouse.move(at.x + at.width - 4 + ((1390 - (at.x + at.width - 4)) * i) / 12, line + ((860 - line) * i) / 12)
      if (process.env.DEBUG_TINT) results.push(`     ${engine}: dragged out: ${await look()}; changes: ${(await page.evaluate(() => window.__seen)).slice(0, 14).join(' | ')}`)
      await step(engine, page, 'dragging from an Inbox item over the kehikko', { within: '[data-inbox-top] li' })
      await page.mouse.up()
      await step(engine, page, 'released after dragging from an Inbox item', { within: '[data-inbox-top] li' })
      const copied = await copy(page)
      const whole = copied.trim().length > 3 && said.includes(copied.trim())
      results.push(`${whole ? 'ok  ' : 'FAIL'} ${engine}: the Inbox item's words are copied ("${copied.trim()}" of "${said}")`)
      if (!whole) failures.push(`${engine}: copying an Inbox item's words`)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')

      /* Text in a module's own page (the Inbox module's list is one): its selection is the module's, in its frame. */
      const frame = page.frameLocator('iframe').first()
      const row = frame.getByText('row 0').first()
      const rowAt = await row.boundingBox()
      await drag(page, { x: rowAt.x + 2, y: rowAt.y + rowAt.height / 2 }, { x: 1380, y: 860 })
      await page.mouse.up()
      await step(engine, page, "a drag from a module page's text across the kehikko")
      const inFrame = await row.evaluate(() => document.getSelection()?.toString() ?? '')
      const kept = inFrame.trim().length > 0
      results.push(`${kept ? 'ok  ' : 'FAIL'} ${engine}: the module page keeps its own selection, to copy ("${inFrame.trim().slice(0, 30)}")`)
      if (!kept) failures.push(`${engine}: a module page's own selection`)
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
