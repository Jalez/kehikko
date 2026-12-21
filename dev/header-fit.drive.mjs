/*
 * Does the left side of a container's header — the module's name, its version,
 * its branch mark and its scope (protocol 2.29.0) — ever overlap, at the widths
 * a container is?
 *
 * In WebKit (the desktop app's engine) and Chromium, light and dark, a stand-in module
 * with a long name, a long version, a long branch and the longest scope ("This computer"),
 * in a container made 480, 440, 400, 380, 340, 300, 280, 220, 200 and 160 pixels wide, unfolded and
 * folded:
 *
 *   - at 1400 × 900, Beta’s remove button stays inside as its header shrinks to 218px, then moves into More;
 *   - no two of the header's drawn children (name, version, branch mark, and the controls
 *     beside them) intersect;
 *   - nothing is cut off mid-glyph: a label wider than its box ends in an ellipsis
 *     (`text-overflow: ellipsis`), and a chip does not clip its icon;
 *   - the header is one row, and does not scroll sideways;
 *   - the checkbox, the module's icon, the overflow (the Container trigger, or "⋯" under 220), the
 *     fold button and the name are drawn inside the header at every width (`ROW_PRIORITY`), and
 *     there is no scope chip: the scope is a row in the Container menu, which opens the settings window;
 *   - the container's declared footer (protocol 2.38.0) at the same widths: one row no taller than the
 *     header, its items overlapping nothing and inside the row, a text cut with an ellipsis, no
 *     sideways scroll, the optional meter gone and runs as icons under 300, the runs in one "⋯" under
 *     220 — and no footer at all when folded;
 *   - and the window's own bar, from 1400 down to 280 pixels: one row, the pinned places and the
 *     Pin button whole and overlapping nothing, "Pinned" a word only at 900 and wider, every control
 *     inside the bar, Updates, Settings, Help, tools and modules in one "⋯" under 480 with the Inbox
 *     beside it, the "⋯" worked by keyboard at 320, and pinning, listing and unpinning from the menu at 400;
 *   - and folded, the header at least 24 pixels tall on this 700-pixel window (`foldedRowsAt`);
 *   - and the tooltip of the fold button stands beside the button, in every container on the canvas.
 *
 *     node dev/header-fit.drive.mjs            # BROWSERS=webkit to pick one
 *
 * A screenshot of the header at each width and scheme is saved and its path printed:
 * `HEADER_FIT_SHOTS=<dir>`, else `SHOTS` (bee's, copied back on a failure), else `/tmp/kehikko-header-fit`. Runs on a scratch host (`dev/scratch-host.mjs`).
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { appearance, bootHost, drawnIn, scratch, stop } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const WIDTHS = [480, 440, 400, 380, 340, 300, 280, 220, 200, 160]
const SHOTS = process.env.HEADER_FIT_SHOTS ?? process.env.SHOTS ?? '/tmp/kehikko-header-fit'
const MODULE = 'kehikot.alpha'
const LONG_NAME = 'An Extraordinarily Long Module Name'
const LONG_VERSION = '12.34.56-release-candidate.7'
const LONG_BRANCH = 'feature/a-really-long-branch-name-here'

/* The stand-in's footer: a long status text, two meters (one optional, in the middle), three runs at the end. */
const FOOTER = [
  { kind: 'text', id: 'status', text: 'A rather long status line about what the module is doing right now, and more' },
  { kind: 'meter', id: 'context', label: 'Context', value: 0.82, level: 'warn', text: '164k / 200k' },
  { kind: 'meter', id: 'usage', label: 'Usage', value: 0.4, align: 'center', optional: true },
  { kind: 'run', id: 'compact', label: 'Compact', icon: 'refresh', align: 'end' },
  { kind: 'run', id: 'clear', label: 'Clear', icon: 'x', align: 'end', confirm: true },
  { kind: 'toggle', id: 'follow', label: 'Follow', checked: true, align: 'end', optional: true },
]

const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
mkdirSync(SHOTS, { recursive: true })

/** The long name, version and branch, whatever the host says. */
function lengthen(body) {
  for (const presence of body.presences ?? []) {
    if (presence.id !== MODULE) continue
    presence.name = LONG_NAME
    if (presence.module) {
      presence.module.name = LONG_NAME
      presence.module.version = LONG_VERSION
      /* The longest scope name there is, and a line for its tooltip. */
      presence.module.modes = [
        { id: 'alpha', label: 'Alpha', scope: 'machine', scopeSays: 'every project’s runs on this computer, whatever is open here' },
        { id: 'here', label: 'Alpha here', scope: 'project', scopeSays: 'this project’s runs' },
      ]
    }
    presence.source = { dir: '/somewhere/alpha', registered: true, branch: LONG_BRANCH, upstream: 'origin/main', behind: 0, ahead: 0, dirty: false }
  }
  return body
}

/** Measured in the page: what overlaps, what is cut mid-glyph, whether it is one row. */
const MEASURE = (id) => {
  const box = document.querySelector(`[data-module="${id}"]`)
  const header = box.querySelector('header.container-grip')
  const bad = []
  const rect = (el) => el.getBoundingClientRect()
  const label = (el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''}${el.getAttribute('aria-label') ? ` "${el.getAttribute('aria-label').slice(0, 24)}"` : ''}`
  const drawn = (el) => {
    const style = getComputedStyle(el)
    const r = rect(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0.5 && r.height > 0.5
  }
  /* The header's own children and the name, version and branch inside their wrappers. */
  const items = [...header.children].filter(drawn)
  const named = ['header-name', 'version-control', 'branch-mark'].map((t) => header.querySelector(`[data-testid="${t}"]`)).filter((el) => el && drawn(el))
  const all = [...new Set([...items, ...named])]
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const a = rect(all[i])
      const b = rect(all[j])
      if (all[i].contains(all[j]) || all[j].contains(all[i])) continue
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (across > 0.5 && down > 0.5) bad.push(`overlap: ${label(all[i])} and ${label(all[j])} by ${across.toFixed(1)}px`)
    }
  }
  /* Cut: a label wider than its box must end in an ellipsis; a chip must not clip its icon. */
  for (const test of ['header-name', 'version-label', 'branch-label']) {
    const el = header.querySelector(`[data-testid="${test}"]`)
    if (!el || !drawn(el)) continue
    const style = getComputedStyle(el)
    if (el.scrollWidth > el.clientWidth + 1 && !(style.textOverflow === 'ellipsis' && style.overflow !== 'visible')) bad.push(`${test} is cut without an ellipsis (${el.scrollWidth} > ${el.clientWidth})`)
  }
  for (const test of ['version-control', 'branch-mark']) {
    const el = header.querySelector(`[data-testid="${test}"]`)
    if (el && drawn(el) && el.scrollWidth > el.clientWidth + 1) bad.push(`${test} clips its icon (${el.scrollWidth} > ${el.clientWidth})`)
  }
  /* Everything inside the header, and the header itself, on one row. */
  const h = rect(header)
  if (!header.dataset.dense && h.height > 34) bad.push(`the header is ${h.height}px tall`)
  /* Folded, the container is at least 24 pixels tall, whatever a row is (gh#847: 13 in WebKit here). */
  if (box.dataset.fold && rect(box).height < 23) bad.push(`folded, the container is ${rect(box).height.toFixed(1)}px tall`)
  const centres = items.map((el) => rect(el).top + rect(el).height / 2)
  if (centres.length && Math.max(...centres) - Math.min(...centres) > 4) bad.push(`not one row: centres span ${(Math.max(...centres) - Math.min(...centres)).toFixed(1)}px`)
  for (const el of items) {
    const r = rect(el)
    if (r.right > h.right + 0.5 || r.left < h.left - 0.5) bad.push(`${label(el)} is drawn outside the header horizontally`)
  }
  if (header.scrollWidth > header.clientWidth + 1) bad.push(`the header scrolls sideways (${header.scrollWidth} > ${header.clientWidth})`)
  const state = {
    width: Math.round(h.width),
    name: header.querySelector('[data-testid="header-name"]')?.getBoundingClientRect().width ?? 0,
    version: named.find((el) => el.dataset.testid === 'version-control') ? 'drawn' : 'gone',
    badge: header.querySelector('[data-testid="branch-label"]') ? 'text' : header.querySelector('[data-testid="branch-mark"]') ? 'icon' : 'gone',
  }
  /* What the row keeps at every width (`ROW_PRIORITY`): drawn, and inside the header. */
  const triggers = [...header.querySelectorAll('[data-menu]')]
  const keeps = {
    checkbox: header.querySelector('[role="checkbox"]'),
    icon: header.querySelector('[data-module-icon]'),
    overflow: triggers.at(-1) ?? null,
    fold: header.querySelector('[data-tour="fold"]'),
    name: header.querySelector('[data-testid="header-name"]'),
  }
  for (const [what, el] of Object.entries(keeps)) {
    if (!el || !drawn(el)) bad.push(`the ${what} is not drawn`)
    else if (rect(el).right > h.right + 0.5) bad.push(`the ${what} is drawn past the header's edge`)
  }
  const overflowIs = keeps.overflow?.getAttribute('data-menu')
  if (state.width < 220 && overflowIs !== 'more') bad.push(`under 220 the overflow is "${overflowIs}", not "⋯"`)
  if (header.querySelector('[data-testid="header-scope"]')) bad.push('a scope chip is drawn in the row')
  return { bad, state }
}

/** The footer, measured as the header is: one row, nothing overlapping, nothing outside, an ellipsis for a long text. */
const MEASURE_FOOTER = (id) => {
  const box = document.querySelector(`[data-module="${id}"]`)
  const footer = box.querySelector('[role="toolbar"][data-footer-mode]')
  if (!footer) return { bad: [], state: { drawn: false } }
  const bad = []
  const rect = (el) => el.getBoundingClientRect()
  const drawn = (el) => {
    const style = getComputedStyle(el)
    const r = rect(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0.5 && r.height > 0.5
  }
  const cells = [...footer.querySelectorAll('[data-footer-item], [data-footer-overflow]')].filter(drawn)
  for (let i = 0; i < cells.length; i += 1) {
    for (let j = i + 1; j < cells.length; j += 1) {
      if (cells[i].contains(cells[j]) || cells[j].contains(cells[i])) continue
      const a = rect(cells[i])
      const b = rect(cells[j])
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (across > 0.5 && down > 0.5) bad.push(`footer overlap: ${cells[i].dataset.footerItem ?? '⋯'} and ${cells[j].dataset.footerItem ?? '⋯'} by ${across.toFixed(1)}px`)
    }
  }
  const f = rect(footer)
  if (f.height > 34) bad.push(`the footer is ${f.height}px tall`)
  for (const el of cells) {
    const r = rect(el)
    if (r.right > f.right + 0.5 || r.left < f.left - 0.5) bad.push(`footer ${el.dataset.footerItem ?? '⋯'} is outside the row`)
    if (Math.abs(r.top + r.height / 2 - (f.top + f.height / 2)) > 4) bad.push(`footer ${el.dataset.footerItem ?? '⋯'} is not on the row`)
  }
  if (footer.scrollWidth > footer.clientWidth + 1) bad.push(`the footer scrolls sideways (${footer.scrollWidth} > ${footer.clientWidth})`)
  const status = footer.querySelector('[data-footer-item="status"] .truncate')
  if (status && drawn(status) && status.scrollWidth > status.clientWidth + 1 && getComputedStyle(status).textOverflow !== 'ellipsis') bad.push('the status text is cut without an ellipsis')
  const mode = footer.dataset.footerMode
  const width = Math.round(f.width)
  const want = width < 220 ? 'merged' : width < 300 ? 'icons' : 'words'
  /* A crowded row steps further down than its width alone says (`footerRow`), never less far. */
  const order = ['words', 'icons', 'merged']
  if (order.indexOf(mode) < order.indexOf(want)) bad.push(`footer mode ${mode} at ${width}px, wanted at least ${want}`)
  if (mode !== 'words' && footer.querySelector('[data-footer-item="usage"]')) bad.push('the optional meter is drawn under 300px')
  if (mode === 'merged' && footer.querySelector('[data-footer-kind="run"]')) bad.push('a run is in the row under 220px')
  if (mode === 'merged' && !footer.querySelector('[data-footer-overflow]')) bad.push('no ⋯ under 220px')
  return { bad, state: { drawn: true, width, mode, cells: cells.length } }
}

/*
 * The bar at the top of the window, with the pinned places and the Pin button right after the
 * breadcrumb: at each window width it stays one row 32 pixels tall, both controls are drawn whole
 * inside it and overlap nothing, the word "Pinned" is there only at 900 pixels and wider, and the Pin
 * button is there at every width.
 */
const BAR_WIDTHS = [1400, 1100, 900, 899, 800, 640, 480, 479, 400, 360, 320, 280]
const MEASURE_BAR = () => {
  const bar = document.querySelector('header[data-testid="bar"]')
  const bad = []
  if (!bar) return { bad: ['no bar'], state: {} }
  const rect = (el) => el.getBoundingClientRect()
  const drawn = (el) => {
    if (!el) return false
    const style = getComputedStyle(el)
    const r = rect(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0.5 && r.height > 0.5
  }
  const b = rect(bar)
  if (b.height > 33) bad.push(`the bar is ${b.height}px tall`)
  const menu = bar.querySelector('[data-testid="pinned-menu"]')
  const pin = bar.querySelector('[data-testid="pin-here"]')
  const word = bar.querySelector('[data-testid="pinned-label"]')
  for (const [name, el] of [['the Pinned menu', menu], ['the Pin button', pin]]) {
    if (!drawn(el)) {
      bad.push(`${name} is not drawn`)
      continue
    }
    const r = rect(el)
    if (r.left < b.left - 0.5 || r.right > b.right + 0.5) bad.push(`${name} is outside the bar`)
    if (Math.abs(r.top + r.height / 2 - (b.top + b.height / 2)) > 4) bad.push(`${name} is not on the bar's row`)
    if (el.scrollWidth > el.clientWidth + 1) bad.push(`${name} clips what is in it (${el.scrollWidth} > ${el.clientWidth})`)
    /* Nothing else in the bar under it. */
    for (const other of bar.querySelectorAll('button, [data-testid="pinned-label"]')) {
      if (other === el || el.contains(other) || other.contains(el) || !drawn(other)) continue
      const o = rect(other)
      const across = Math.min(r.right, o.right) - Math.max(r.left, o.left)
      const down = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top)
      if (across > 0.5 && down > 0.5) bad.push(`${name} overlaps "${other.getAttribute('aria-label') ?? other.textContent}" by ${across.toFixed(1)}px`)
    }
  }
  /* Tailwind's `max-[900px]:` is `width < 900px`. */
  const wide = window.innerWidth >= 900
  if (wide && !drawn(word)) bad.push('the word "Pinned" is gone at 900px or wider')
  if (!wide && drawn(word)) bad.push('the word "Pinned" is still drawn under 900px')
  /* Every control of the bar inside it (gh#847): nothing cut off by its overflow. */
  for (const one of bar.querySelectorAll('button')) {
    if (!drawn(one)) continue
    const r = rect(one)
    if (r.left < b.left - 1 || r.right > b.right + 1) bad.push(`"${one.getAttribute('aria-label') ?? one.textContent}" lies outside the bar`)
  }
  /* Under 480 the trailing controls are rows of one "⋯", the Inbox control beside it (`host/barFold.ts`); wider,
     each is its own button, or all are in the "⋯" when they would not fit — never some of each. */
  const more = bar.querySelector('[data-bar-more]')
  const folds = drawn(more)
  const own = ['[data-testid="updates-indicator"]', '[data-testid="settings-gear"]', '[data-tour="help"]', '[data-tour="modules"]']
  if (window.innerWidth < 480 && !folds) bad.push('no "⋯" under 480px')
  for (const one of own) {
    const there = drawn(bar.querySelector(one))
    if (folds && there) bad.push(`${one} is its own button beside the "⋯"`)
    if (!folds && !there) bad.push(`${one} is not drawn, and there is no "⋯"`)
  }
  const inbox = bar.querySelector('[data-inbox-count]')
  if (inbox && !drawn(inbox)) bad.push('the Inbox control is not drawn')
  return { bad, state: { width: Math.round(b.width), height: Math.round(b.height), word: drawn(word) ? 'word' : 'icon', pin: drawn(pin) ? 'drawn' : 'gone', trail: folds ? '⋯' : 'buttons' } }
}

async function driveBar(page, kind, scheme) {
  /* Nothing pinned: no menu, only the Pin button. Pinned, both are there at every width below. */
  const pin = page.locator('[data-testid="pin-here"]')
  const menu = page.locator('[data-testid="pinned-menu"]')
  try {
    if ((await pin.getAttribute('aria-pressed')) !== 'false') throw new Error('a place is pinned before any was')
    if (await menu.count()) throw new Error('the Pinned menu is drawn with nothing pinned')
    await pin.click()
    await menu.waitFor({ timeout: 6000 })
    await page.mouse.move(5, 400)
  } catch (error) {
    failures.push(`${kind} ${scheme} bar: nothing pinned, then one (${error.message})`)
    say(`FAIL ${kind} ${scheme} bar: nothing pinned, then one (${error.message})`)
  }
  for (const width of BAR_WIDTHS) {
    const run = `${kind} ${scheme} bar ${width}px`
    await page.setViewportSize({ width, height: 700 })
    await page.waitForTimeout(250)
    /* The "⋯" is loaded when a bar first folds: wait for it, or for the bar's own buttons. */
    await page
      .waitForFunction(() => Boolean(document.querySelector('header[data-testid="bar"] [data-bar-more], header[data-testid="bar"] [data-testid="settings-gear"]')), null, { timeout: 6000 })
      .catch(() => {})
    const { bad, state } = await page.evaluate(MEASURE_BAR)
    await page.locator('header[data-testid="bar"]').screenshot({ path: join(SHOTS, `${kind}-${scheme}-bar-${width}.png`) })
    say(`${bad.length ? 'FAIL' : 'ok  '} ${run}: bar ${state.width}x${state.height}px, pinned ${state.word}, pin button ${state.pin}, trailing ${state.trail}${bad.length ? `\n      ${bad.slice(0, 6).join('\n      ')}` : ''}`)
    if (bad.length) failures.push(`${run}: ${bad[0]}`)
  }
  /* Narrow: the Pin button pins the place on screen (filled), and the menu lists it with its unpin. */
  try {
    await page.setViewportSize({ width: 400, height: 700 })
    await page.waitForFunction(() => document.querySelector('[data-testid="pin-here"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 6000 })
    await menu.click()
    const unpin = page.locator('[data-testid="pinned-unpin"]').first()
    await unpin.waitFor({ timeout: 6000 })
    const said = await unpin.getAttribute('aria-label')
    if (!said?.startsWith('Unpin ')) throw new Error(`the unpin says "${said}"`)
    await page.screenshot({ path: join(SHOTS, `${kind}-${scheme}-pinned-menu-400.png`), clip: { x: 0, y: 0, width: 400, height: 260 } })
    await unpin.click()
    /* The last one unpinned takes the menu with it. */
    await menu.waitFor({ state: 'detached', timeout: 6000 })
    await page.waitForFunction(() => document.querySelector('[data-testid="pin-here"]')?.getAttribute('aria-pressed') === 'false', null, { timeout: 6000 })
    say(`ok   ${kind} ${scheme} bar 400px: pinned the place, listed it ("${said}"), unpinned it from the menu`)
  } catch (error) {
    failures.push(`${kind} ${scheme} bar 400px: pin, list and unpin failed (${error.message})`)
    say(`FAIL ${kind} ${scheme} bar 400px: pin, list and unpin failed (${error.message})`)
  }
  /* The "⋯" at 320, by keyboard alone: every row named, Kehikko modules opens its list, and Escape gives the
     keyboard back to the "⋯" (gh#847). */
  try {
    await page.setViewportSize({ width: 320, height: 700 })
    const more = page.locator('header[data-testid="bar"] [data-bar-more]')
    await more.waitFor({ timeout: 6000 })
    await more.focus()
    await page.keyboard.press('Enter')
    const menu = page.locator('[data-bar-more-menu]')
    await menu.waitFor({ timeout: 6000 })
    const rows = await menu.locator('[role="menuitem"]').evaluateAll((all) => all.map((one) => (one.textContent ?? '').trim()))
    if (rows.length < 4 || rows.some((one) => !one)) throw new Error(`the rows say ${JSON.stringify(rows)}`)
    await page.screenshot({ path: join(SHOTS, `${kind}-${scheme}-bar-more-320.png`), clip: { x: 0, y: 0, width: 320, height: 300 } })
    const modules = menu.locator('[data-bar-item="modules"]')
    await modules.focus()
    await page.keyboard.press('Enter')
    await page.locator('[data-module-row]').first().waitFor({ timeout: 6000 })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-bar-more'), null, { timeout: 6000 })
    say(`ok   ${kind} ${scheme} bar 320px: the "⋯" holds ${rows.length} named rows, opens the module list by keyboard, and takes the keyboard back`)
  } catch (error) {
    failures.push(`${kind} ${scheme} bar 320px: the "⋯" by keyboard failed (${error.message})`)
    say(`FAIL ${kind} ${scheme} bar 320px: the "⋯" by keyboard failed (${error.message})`)
  }
  await page.setViewportSize({ width: 1400, height: 700 })
}

/**
 * The fold button's tooltip in each container: beside the button, wherever on the canvas its container is. It is
 * anchored to a box of its own, which stood off by the container's place (gh#1018): 16 pixels is the gap and the arrow.
 */
async function driveTooltips(page, kind, scheme) {
  const ids = await page.evaluate(() => [...document.querySelectorAll('[data-module]')].filter((one) => one.querySelector('header.container-grip [data-tour="fold"]')).map((one) => one.dataset.module))
  if (ids.length < 2) failures.push(`${kind} ${scheme} tooltips: ${ids.length} container(s), too few to say where a tooltip stands`)
  for (const id of ids) {
    const run = `${kind} ${scheme} tooltip ${id}`
    try {
      await page.mouse.move(5, 5)
      await page.waitForFunction(() => !document.querySelector('[data-slot="tooltip-content"]'), null, { timeout: 6000 })
      await page.locator(`[data-module="${id}"] header.container-grip [data-tour="fold"]`).hover()
      await page.locator('[data-slot="tooltip-content"]').waitFor({ timeout: 6000 })
      await page.waitForTimeout(300)
      const off = await page.evaluate((id) => {
        const a = document.querySelector(`[data-module="${id}"] header.container-grip [data-tour="fold"]`).getBoundingClientRect()
        const b = document.querySelector('[data-slot="tooltip-content"]').getBoundingClientRect()
        return Math.round(Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom))
      }, id)
      if (off > 16) throw new Error(`the fold button's tooltip is ${off}px from it`)
      say(`ok   ${run}: ${off}px from its button`)
    } catch (error) {
      failures.push(`${run}: ${error.message}`)
      say(`FAIL ${run}: ${error.message}`)
    }
  }
  await page.mouse.move(5, 5)
}

/** A clip of the container's header and what opens below it, for a screenshot of a tooltip or a menu. */
async function clipAround(page, id, below = 90) {
  const box = await page.locator(`[data-module="${id}"] header.container-grip`).boundingBox()
  return { x: Math.max(0, box.x - 10), y: Math.max(0, box.y - 10), width: Math.max(box.width + 60, 320), height: box.height + below }
}

/** gh#1064: the regular width sweep waits 250ms, long after ResizeObserver has replaced the row. */
async function driveBetaResize(page, kind, scheme) {
  const viewport = page.viewportSize()
  const beta = page.locator('[data-module="kehikot.beta"]')
  const header = beta.locator('header.container-grip')
  const remove = header.locator('[data-remove-button]')
  const run = `${kind} ${scheme} Beta 1400×900`
  await page.setViewportSize({ width: 1400, height: 900 })
  const before = await beta.getAttribute('style')
  try {
    // One 15px step like the SE drag in pages-take-input. The frame adds two border pixels.
    await beta.evaluate((box) => {
      box.style.setProperty('width', '235px', 'important')
      box.style.setProperty('max-width', '235px', 'important')
    })
    await header.hover({ timeout: 6000 })
    await remove.waitFor({ state: 'visible', timeout: 6000 })
    // Force layout in the resize task itself, before the observer can replace the old controls.
    const result = await beta.evaluate((box) => {
      const grip = box.querySelector('header.container-grip')
      const button = grip.querySelector('[data-remove-button]')
      const from = grip.getBoundingClientRect().width
      box.style.setProperty('width', '220px', 'important')
      box.style.setProperty('max-width', '220px', 'important')
      const bounds = grip.getBoundingClientRect()
      const over = button.getClientRects().length ? button.getBoundingClientRect().right - bounds.right : 0
      return { from, width: bounds.width, over }
    })
    const { from, width, over } = result
    if (from !== 233 || width !== 218) throw new Error(`expected 233 → 218px, got ${from} → ${width}px`)
    if (over > 0.5) throw new Error(`remove extends ${over}px beyond the 218px header during resize`)
    await remove.waitFor({ state: 'detached', timeout: 6000 })
    const { bad, state } = await page.evaluate(MEASURE, 'kehikot.beta')
    if (state.width !== 218 || bad.length) throw new Error(`settled at ${state.width}px: ${bad.join(', ')}`)
    await header.locator('[data-menu="more"]').click({ timeout: 6000 })
    await page.locator('[data-frame="remove"]').waitFor({ timeout: 6000 })
    say(`ok   ${run}: ${from} → 218px, remove fits and moves into More`)
  } catch (error) {
    failures.push(`${run}: ${error.message}`)
  } finally {
    await page.keyboard.press('Escape')
    await beta.evaluate((box, style) => {
      if (style === null) box.removeAttribute('style')
      else box.setAttribute('style', style)
    }, before)
    await page.setViewportSize(viewport)
  }
}

async function drive(kind, browserType) {
  let browser
  try {
    browser = await browserType.launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 700 }, colorScheme: scheme })
    await context.addCookies([scratch.cookie])
    await appearance({ theme: scheme })
    const page = await context.newPage()
    page.on('pageerror', (error) => failures.push(`${kind} ${scheme}: the page threw: ${error.message}`))
    await page.route(/\/host\/modules(\?|$)/, async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: lengthen(await response.json()) })
    })
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector(`[data-module="${MODULE}"] header.container-grip`, { timeout: 30000 })
    await page.waitForFunction((id) => document.querySelector(`[data-module="${id}"] [data-testid="header-name"]`)?.textContent?.startsWith('An Extra'), MODULE, { timeout: 30000 })
    await drawnIn(page, scheme)
    /* The module declares its footer once it has been greeted: measured after that, never before. */
    await page.waitForSelector(`[data-module="${MODULE}"] [role="toolbar"][data-footer-mode]`, { timeout: 30000 })
    await driveBetaResize(page, kind, scheme)
    await driveTooltips(page, kind, scheme)
    for (const folded of [false, true]) {
      const fold = page.locator(`[data-module="${MODULE}"] button[data-tour="fold"]`)
      if ((await fold.getAttribute('aria-expanded')) === (folded ? 'true' : 'false')) await fold.click()
      for (const width of WIDTHS) {
        const run = `${kind} ${scheme} ${folded ? 'folded' : 'open'} ${width}px`
        /* The container itself is made this wide (it is the container the header's queries ask), raised above its neighbours. */
        await page.evaluate(([id, w]) => {
          const box = document.querySelector(`[data-module="${id}"]`)
          box.style.setProperty('width', `${w}px`, 'important')
          box.style.setProperty('max-width', `${w}px`, 'important')
          box.style.setProperty('z-index', '50', 'important')
          box.style.setProperty('position', 'relative', 'important')
        }, [MODULE, width])
        await page.waitForTimeout(250)
        const { bad, state } = await page.evaluate(MEASURE, MODULE)
        const header = page.locator(`[data-module="${MODULE}"] header.container-grip`)
        await header.screenshot({ path: join(SHOTS, `${kind}-${scheme}-${folded ? 'folded' : 'open'}-${width}.png`) })
        say(`${bad.length ? 'FAIL' : 'ok  '} ${run}: header ${state.width}px, name ${Math.round(state.name)}px, version ${state.version}, branch ${state.badge}${bad.length ? `\n      ${bad.slice(0, 6).join('\n      ')}` : ''}`)
        if (bad.length) failures.push(`${run}: ${bad[0]}`)
        /* The declared footer at the same width: one row; and none at all when folded. */
        const foot = await page.evaluate(MEASURE_FOOTER, MODULE)
        const footBad = [...foot.bad]
        if (folded && foot.state.drawn) footBad.push('a folded container draws a footer')
        if (!folded && !foot.state.drawn) footBad.push('the declared footer is not drawn')
        if (foot.state.drawn) await page.locator(`[data-module="${MODULE}"] [role="toolbar"][data-footer-mode]`).screenshot({ path: join(SHOTS, `${kind}-${scheme}-footer-${width}.png`) })
        say(`${footBad.length ? 'FAIL' : 'ok  '} ${run} footer: ${foot.state.drawn ? `${foot.state.width}px, ${foot.state.mode}, ${foot.state.cells} drawn` : 'none'}${footBad.length ? `\n      ${footBad.slice(0, 6).join('\n      ')}` : ''}`)
        if (footBad.length) failures.push(`${run} footer: ${footBad[0]}`)
      }
    }
    /* Narrow and open: the "⋯" holds the Container rows (a 220-pixel container's header is under 220), the
       scope is one of them, and it opens the settings window. */
    {
      const fold = page.locator(`[data-module="${MODULE}"] button[data-tour="fold"]`)
      if ((await fold.getAttribute('aria-expanded')) === 'false') await fold.click()
      await page.evaluate(([id, w]) => {
        const box = document.querySelector(`[data-module="${id}"]`)
        box.style.setProperty('width', `${w}px`, 'important')
        box.style.setProperty('max-width', `${w}px`, 'important')
      }, [MODULE, 220])
      await page.waitForTimeout(250)
      await page.mouse.move(5, 5)
      await page.locator(`[data-module="${MODULE}"] header.container-grip [data-menu="more"]`).click()
      const row = page.locator('[data-frame="scope"]')
      try {
        await row.waitFor({ timeout: 4000 })
        const text = await row.textContent()
        if (!text?.includes('Scope: This computer')) throw new Error(text ?? '')
        await page.screenshot({ path: join(SHOTS, `${kind}-${scheme}-scope-container-menu-220.png`), clip: await clipAround(page, MODULE, 260) })
        say(`ok   ${kind} ${scheme} 220px container menu: "${text}"`)
        /* The row opens the settings window: the Scope control at its top, the default marked. */
        await row.click()
        const control = page.locator('[data-testid="scope-control"]')
        await control.waitFor({ timeout: 6000 })
        const options = await control.locator('[data-scope-option]').allTextContents()
        if (!options.some((one) => one.includes('This computer') && one.includes('(default)'))) throw new Error(`options: ${options.join(' | ')}`)
        await page.locator('[data-module-settings-dialog]').screenshot({ path: join(SHOTS, `${kind}-${scheme}-scope-settings.png`) })
        say(`ok   ${kind} ${scheme} settings window: ${options.length} scopes, the default marked`)
      } catch (error) {
        failures.push(`${kind} ${scheme} 220px: the Container menu's scope row or the settings window failed (${error.message})`)
      }
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
      /* The modules menu: no row carries a scope chip; the scope is said where it is changed (above). */
      try {
        await page.locator('button[aria-label="Kehikko modules"]').first().click()
        await page.locator('[data-module-row]').first().waitFor({ timeout: 6000 })
        const chips = await page.locator('[data-testid="module-scope"]').count()
        if (chips) throw new Error(`${chips} rows still show a scope chip`)
        say(`ok   ${kind} ${scheme} modules menu: no scope chip on its rows`)
      } catch (error) {
        failures.push(`${kind} ${scheme}: the modules menu (${error.message})`)
      }
      await page.keyboard.press('Escape')
    }
    await driveBar(page, kind, scheme)
    await context.close()
  }
  await browser.close()
}

let PAGE
try {
  PAGE = process.env.PAGE ?? (await bootHost('kehikko-header-fit', { standin: (id) => (id === MODULE ? { STANDIN_FOOTER: JSON.stringify(FOOTER) } : {}) }))
  for (const kind of BROWSERS) await drive(kind, pw[kind])
} catch (error) {
  failures.push(`the drive itself failed: ${error.stack ?? error}`)
}
say(`screenshots: ${SHOTS}`)
if (failures.length) {
  console.log(`\n${failures.length} failure(s):`)
  for (const failure of failures) console.log(`  - ${failure}`)
} else console.log('\nthe header\'s name, version, branch and scope never overlap, the declared footer keeps one row at every width and none folded, and the bar keeps the pinned places and the Pin button on one row, in WebKit and Chromium, light and dark, at every width')
stop()
process.exit(failures.length ? 1 : 0)
