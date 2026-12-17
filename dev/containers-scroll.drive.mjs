/*
 * Does the wheel scroll the module it is over, in every container of a busy kehikko, whatever came before it?
 *
 *     WK_DRIVER=<driver> node dev/containers-scroll.drive.mjs     # boots its own scratch host
 *
 * In a real WKWebView (`dev/wk/driver.swift`), which is the desktop app's engine: the wheel goes through AppKit and
 * WebKit's scrolling thread, which picks the page from the layers as composited. Playwright's WebKit does not, and
 * `document.elementFromPoint` named the right page while the wheel went to another. CI only (`frames-scroll` in
 * .github/workflows/visual.yml): it opens a window.
 *
 * Two kehikot of six containers, three of them on both, so each has pages kept hidden behind it (`Frames.tsx`). Half
 * the modules scroll their document and half a list. Over each container shown, at five points, one turn of the
 * trackpad and one of a mouse wheel; what scrolled is read from the pages themselves, the hidden ones included, so a
 * wheel that missed is said with the page that took it.
 */
import { join } from 'node:path'

import { HOST, appearance, bootHost, freePort, scratch, stop, stopModule } from './scratch-host.mjs'
import { openDriver } from './wk/driver.mjs'

const CEILING = 20_000
const BUN = process.env.BUN ?? 'bun'
const failures = []
const say = (line) => console.log(line)
const rest = (ms) => new Promise((done) => setTimeout(done, ms))

async function until(what, test, ceiling = CEILING) {
  const deadline = Date.now() + ceiling
  for (;;) {
    const answer = await test()
    if (answer) return answer
    if (Date.now() > deadline) {
      if (what) throw new Error(`never: ${what}`)
      return null
    }
    await rest(25)
  }
}

/* ------------------------------------------------------------ the kehikko */

const THIRD = { w: 8, h: 28 }
const six = (ids) => ids.map((i, n) => ({ i, x: (n % 3) * 8, y: n < 3 ? 0 : 28, ...THIRD }))
const FIRST = ['kehikot.alpha', 'kehikot.delta', 'kehikot.beta', 'kehikot.epsilon', 'kehikot.gamma', 'kehikot.zeta']
const SECOND = ['kehikot.theta', 'kehikot.beta', 'kehikot.iota', 'kehikot.gamma', 'kehikot.kappa', 'kehikot.alpha']
const MORE = ['delta', 'epsilon', 'zeta', 'theta', 'iota', 'kappa']
const scrolls = (n) => ({ STANDIN_LONG: n % 2 ? 'page' : 'list' })

async function boot() {
  const url = await bootHost('kehikko-containers-scroll', {
    standin: (id) => scrolls(['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma'].indexOf(id)),
    modules: async ({ origins, start }) => {
      const made = []
      for (const [n, short] of MORE.entries()) {
        const port = await freePort()
        const name = short[0].toUpperCase() + short.slice(1)
        start(BUN, [join(HOST, 'test/fixtures/standin/server.ts'), `kehikot.${short}`, name, String(port), origins.join(' ')], `${name}.log`, { env: scrolls(n) })
        made.push({ id: `kehikot.${short}`, name, port })
      }
      return made
    },
  })
  const api = `http://127.0.0.1:${scratch.api}`
  const listed = await (await fetch(`${api}/host/canvases`)).json()
  const a = listed.projects.find((one) => one.path.endsWith('project-a')).id
  for (const [name, ids] of [['Wide', FIRST], ['Tall', SECOND]]) {
    const { id } = listed.canvases.find((one) => one.project === a && one.name === name)
    const answer = await fetch(`${api}/host/canvases/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: new URL(url).origin }, body: JSON.stringify({ placements: six(ids) }) })
    if (!answer.ok) throw new Error(`placing ${name}: ${answer.status} ${await answer.text()}`)
  }
  return url
}

/* -------------------------------------------------------------- the page */

/** Every page on the canvas: where, and whether it is shown. */
const framesOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-frame]')].map((holder) => {
      const box = holder.getBoundingClientRect()
      const style = getComputedStyle(holder)
      const src = holder.querySelector('iframe')?.src ?? ''
      return { id: holder.getAttribute('data-frame'), origin: src ? new URL(src).origin : '', shown: style.opacity !== '0' && box.width > 40 && box.height > 40, takes: style.pointerEvents, inert: holder.hasAttribute('inert'), x: box.x, y: box.y, width: box.width, height: box.height }
    }),
  )

const settled = (page, shown) =>
  until(`${shown} pages shown and still`, async () => {
    const phase = await page.evaluate(() => document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown')
    if (phase !== 'shown') return false
    const now = (await framesOf(page)).filter((one) => one.shown)
    if (now.length !== shown) return false
    for (const { origin } of now) if (!(await page.within(origin, () => document.getElementById('greeted')?.textContent === 'greeted').catch(() => false))) return false
    await rest(300)
    const again = (await framesOf(page)).filter((one) => one.shown)
    return again.length === shown && again.every((one, n) => one.id === now[n].id && Math.abs(one.x - now[n].x) < 1 && Math.abs(one.y - now[n].y) < 1 && Math.abs(one.height - now[n].height) < 1)
  })

/* In a module's page: its scroller put back, and where it stands. */
const SCROLLER = `const box = getComputedStyle(document.getElementById('list')).overflowY === 'auto' ? document.getElementById('list') : document.scrollingElement`
const putAt = new Function('top', `${SCROLLER}; box.scrollTop = top === 'end' ? box.scrollHeight : top; return box.scrollTop`)
const standsAt = new Function(`${SCROLLER}; return box.scrollTop`)
const boxOf = new Function(`${SCROLLER}; const r = box === document.scrollingElement ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : box.getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.min(r.width, innerWidth - r.x), height: Math.min(r.height, innerHeight - r.y), max: box.scrollHeight - box.clientHeight }`)

const POINTS = [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]]
const tally = { turns: 0, reached: 0 }

async function wheelOverAll(page, label, { points = POINTS, waits = 800 } = {}) {
  const all = await framesOf(page)
  const shown = all.filter((one) => one.shown)
  const named = new Map(all.map((one) => [one.origin, one]))
  say(`  ${label}`)
  for (const { id } of shown) {
    /* A hand is over the container before it turns the wheel; its header may come out and push the page down. */
    const hovered = all.find((two) => two.id === id)
    await page.mouse('move', hovered.x + hovered.width / 2, hovered.y + hovered.height / 2, 400)
    const one = (await framesOf(page)).find((two) => two.id === id)
    const box = await page.within(one.origin, boxOf)
    const missed = []
    for (const phased of [true, false]) {
      for (const [fx, fy] of points) {
        await page.within(one.origin, putAt, 0)
        await rest(40)
        const before = page.told.length
        const x = one.x + box.x + box.width * fx
        const y = one.y + box.y + box.height * fy
        await page.wheel(x, y, 120, { phased })
        const went = await until(null, async () => (await page.within(one.origin, standsAt)) > 0, waits)
        tally.turns += 1
        if (went) {
          tally.reached += 1
          continue
        }
        const said = page.told.slice(before).filter((two) => two.what === 'scroll' && two.top > 0)
        const took = [...new Set(said.map((two) => (two.main ? `the host's ${two.node}` : `${named.get(two.origin)?.id ?? two.origin}${named.get(two.origin)?.shown ? '' : ' (HIDDEN)'}`)))]
        const under = all.filter((two) => !two.shown && x > two.x && x < two.x + two.width && y > two.y && y < two.y + two.height).map((two) => two.id)
        const top = await page.evaluate((x, y) => { const hit = document.elementFromPoint(x, y); return hit?.closest('[data-frame]')?.getAttribute('data-frame') ?? `${hit?.tagName}.${hit?.className}` }, x, y)
        missed.push(`${phased ? 'trackpad' : 'wheel'} at ${fx},${fy}: ${took.length ? `scrolled ${took.join(', ')}` : 'scrolled nothing'}; hidden pages at that point: ${under.join(', ') || 'none'}; the DOM has ${top}`)
      }
    }
    say(`    ${missed.length ? 'FAIL' : 'ok  '} ${one.id}${missed.length ? ` missed ${missed.length} of ${points.length * 2}` : ''}`)
    for (const line of missed) say(`         ${line}`)
    if (missed.length) say(`         the host: ${await page.evaluate(standing)}`)
    if (missed.length) failures.push(`${label}: ${one.id} missed ${missed.length} of ${points.length * 2} (${missed[0]})`)
  }
}

/* Whether the host's own document or canvas has anywhere to scroll, for a wheel that missed. */
const standing = () => {
  const one = (name, box) => `${name} at ${box.scrollTop} of ${box.scrollHeight - box.clientHeight}`
  return `${one('document', document.scrollingElement)}, ${one('canvas', document.querySelector('[data-canvas]'))}`
}

/** At its end, a page that cannot scroll on leaves the canvas where it is, and the next turn back is its own. */
async function edges(page, label) {
  const tookIt = (from, to) => page.told.slice(from, to).filter((one) => one.what === 'scroll').map((one) => `${one.main ? 'the host' : one.origin} ${one.node} to ${Math.round(one.top)}`).join(', ') || 'nothing scrolled'
  say(`  ${label}`)
  for (const one of (await framesOf(page)).filter((two) => two.shown)) {
    const box = await page.within(one.origin, boxOf)
    const [x, y] = [one.x + box.x + box.width / 2, one.y + box.y + box.height / 2]
    const end = await page.within(one.origin, putAt, 'end')
    const canvas = () => page.evaluate(() => document.querySelector('[data-canvas]').scrollTop)
    const was = await canvas()
    await rest(60)
    const first = page.told.length
    await page.wheel(x, y, 120)
    await rest(400)
    const moved = (await canvas()) - was
    const second = page.told.length
    await page.wheel(x, y, -120)
    const back = await until(null, async () => (await page.within(one.origin, standsAt)) < end, 800)
    const wrong = [moved ? `the canvas moved ${moved} px` : null, back ? null : `the turn back scrolled nothing (down: ${tookIt(first, second)}; back: ${tookIt(second)})`,
      page.told.slice(first).some((two) => two.what === 'scroll' && two.main && two.node === 'document') ? 'the host document bounced' : null].filter(Boolean)
    say(`    ${wrong.length ? `FAIL ${one.id}: ${wrong.join('; ')}` : `ok   ${one.id}`}`)
    if (wrong.length) failures.push(`${label}: ${one.id}: ${wrong.join('; ')}`)
  }
}

const boxIn = (page, selector, text = null) =>
  page.evaluate((selector, text) => {
    const one = [...document.querySelectorAll(selector)].find((node) => (text === null || node.textContent.includes(text)) && node.getBoundingClientRect().width > 0)
    if (!one) return null
    const box = one.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  }, selector, text)

async function press(page, selector, text = null) {
  const box = await until(`${selector} ${text ?? ''}`, () => boxIn(page, selector, text))
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse('move', x, y, 60)
  await page.mouse('down', x, y, 40)
  await page.mouse('up', x, y, 120)
}

async function switchTo(page, name) {
  await press(page, 'button[aria-label="switch kehikko"]')
  await rest(250)
  await press(page, '[role="menuitem"]', name)
  await rest(400)
}

async function pull(page, from, to) {
  await page.mouse('move', from.x, from.y, 60)
  await page.mouse('down', from.x, from.y, 40)
  for (let step = 1; step <= 10; step += 1) await page.mouse('drag', from.x + ((to.x - from.x) * step) / 10, from.y + ((to.y - from.y) * step) / 10, 20)
  await page.mouse('up', to.x, to.y, 400)
}

/* ------------------------------------------------------------------- run */

let page
try {
  const url = await boot()
  page = await openDriver(process.env.WK_DRIVER, { wheels: process.env.WHEELS === '1' })
  say(`WKWebView on ${page.system.system}, ${page.system.width}×${page.system.height}`)
  await page.open(url, scratch.cookie)
  await settled(page, 6)
  const scene = async (label, act, shown = 6) => {
    try {
      await act?.()
      await settled(page, shown)
      await wheelOverAll(page, label)
    } catch (error) {
      failures.push(`${label}: ${error.message}`)
      say(`  ${label}\n    FAIL ${error.message}`)
      if (process.env.SHOTS) await page.shot(join(process.env.SHOTS, `${label.replace(/\W+/g, '-')}.png`)).catch(() => {})
    }
  }

  await scene('after the first load')
  await scene('after a kehikko switch, three pages kept hidden', () => switchTo(page, 'Tall'))
  await scene('after switching back, three others kept hidden', () => switchTo(page, 'Wide'))
  await scene('after a container was dragged', async () => {
    const grip = await boxIn(page, '[data-module="kehikot.alpha"] .container-grip')
    await pull(page, { x: grip.x + grip.width / 2, y: grip.y + 8 }, { x: grip.x + grip.width / 2 + 420, y: grip.y + 12 })
  })
  await scene('after a resize let go outside the window', async () => {
    const corner = await page.evaluate(() => {
      const box = document.querySelector('[data-module="kehikot.delta"]').closest('.react-grid-item').querySelector('.react-resizable-handle-se').getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    await pull(page, corner, { x: corner.x - 60, y: 980 })
  })
  await scene('after a menu closed with Escape', async () => {
    await press(page, 'button[aria-label="switch kehikko"]')
    await rest(250)
    await page.key('\u001b', 53)
    await rest(300)
  })
  await scene('after the keyboard went to the canvas', () => page.evaluate(() => void document.querySelector('[data-focus-home]')?.focus()))
  let start
  await scene('while a module is not answering, on a page just opened', async () => {
    start = await stopModule('Beta')
    await page.open(url)
  }, 5)
  await scene('once that module answered', () => start?.())
  await edges(page, 'at the end of each page')
  await scene('after the pages were held and given back, none of them resized', async () => {
    const before = page.told.length
    const grip = await boxIn(page, '[data-module="kehikot.alpha"] .container-grip')
    const at = { x: grip.x + grip.width / 2, y: grip.y + 8 }
    await pull(page, at, { x: at.x + 6, y: at.y + 6 })
    await rest(600)
    const resized = new Set(page.told.slice(before).filter((one) => one.what === 'resize' && !one.main).map((one) => one.origin))
    if (resized.size) throw new Error(`${resized.size} page(s) were told of a resize by a drag that moved nothing`)
  })
  await appearance({ rows: 'hover' })
  await scene('headers shown on hover', () => page.open(url))
} catch (error) {
  failures.push(`the drive itself failed: ${error.stack ?? error}`)
  say(failures.at(-1))
}
say(`\n${tally.reached} of ${tally.turns} turns of the wheel scrolled the page they were over`)
if (failures.length) {
  say(`${failures.length} failure(s):`)
  for (const failure of failures) say(`  - ${failure}`)
}
page?.close()
stop()
process.exit(failures.length ? 1 : 0)
