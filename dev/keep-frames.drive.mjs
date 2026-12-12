/*
 * What a switch of kehikko costs a module that is on both kehikot: whether its page is the same
 * document after the switch, whether it was fetched again, what the host asked for, what the page
 * was told, and whether the person saw it go — on a scratch host (`dev/scratch-host.mjs`) with the
 * three stand-ins on project-a's Wide and Tall, and a third kehikko, Pair, with two of them.
 *
 *     node dev/keep-frames.drive.mjs                # the numbers, in Chromium and WebKit
 *     CHECK=1 node dev/keep-frames.drive.mjs        # what `test/keep-frames.test.ts` runs on bee
 *     BROWSERS=chromium REDUCED=1 …                 # one browser; prefers-reduced-motion
 *
 * ## What is read, per switch
 *
 *   - `same`: each module's iframe ELEMENT carries a mark put on it before the switch; a page that
 *     is the same node after it still has it.
 *   - `loads`: `load` events on each iframe during the switch. A reloaded document is one.
 *   - `docs`: document requests the browser made for a module's page during the switch.
 *   - `host`: the host's own requests the page made (`/host/…`), method and path.
 *   - `told`: the messages each module's page received during the switch, by type.
 *   - `dimmest`: the least a page on both kehikot was seen during the switch — the product of its
 *     own and its ancestors' opacity on every painted frame. 0 is a page that went out and came
 *     back, which is what reads as "it reloads everything".
 *   - `shownMs`: from the press to the canvas being shown (`data-switch` leaving the hand-over);
 *     `settledMs`: to the last painted frame on which anything seen moved or changed opacity.
 *
 * With CHECK=1 it fails when, on a switch between two kehikot of one project and space, a module
 * on both is not the same node, loaded or fetched again, or dimmed below `DIM_MOST`; or when a module
 * on only the kehikko left is still seen, or one on only the kehikko arriving is not.
 */
import { bootHost, scratch, stop } from './scratch-host.mjs'

const CHECK = process.env.CHECK === '1'
const BROWSERS = (process.env.BROWSERS ?? 'chromium,webkit').split(',').filter(Boolean)
const REDUCED = process.env.REDUCED === '1'
const WATCH_MS = Number(process.env.WATCH_MS ?? 1500)
const DIM_MOST = Number(process.env.DIM_MOST ?? 0.99)
const pw = await import('playwright-core')

const failures = []
const say = (line) => console.log(line)

const PAGE = await bootHost('keep-frames')
const api = `http://127.0.0.1:${scratch.api}`
const send = async (method, path, body) => {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const listed = await (await fetch(`${api}/host/canvases`)).json()
const a = listed.projects.find((one) => one.path.endsWith('project-a'))
/* Two of the three, in places of their own: Beta is on Wide and Tall and not here. */
await send('POST', '/host/canvases', {
  name: 'Pair',
  project: a.id,
  placements: [
    { i: 'kehikot.gamma', x: 0, y: 0, w: 16, h: 56 },
    { i: 'kehikot.alpha', x: 16, y: 0, w: 8, h: 56 },
  ],
})
const ON = {
  Wide: ['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma'],
  Tall: ['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma'],
  Pair: ['kehikot.alpha', 'kehikot.gamma'],
}
const STEPS = ['Tall', 'Wide', 'Tall', 'Pair', 'Wide', 'Pair', 'Tall']
const ports = new Map(scratch.modules.map((one) => [String(one.port), one.id]))

/* In the host's page: a mark on every iframe, a count of its loads, and a sampler of every painted frame. */
const ARM = () => {
  const seen = (element) => {
    let opacity = 1
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.display === 'none') return 0
      opacity *= Number(style.opacity)
    }
    return getComputedStyle(element).visibility === 'hidden' ? 0 : opacity
  }
  window.__loads = {}
  window.__marked = {}
  for (const box of document.querySelectorAll('[data-frame]')) {
    const id = box.getAttribute('data-frame')
    const frame = box.querySelector('iframe')
    if (!frame) continue
    frame.__keep = id
    window.__marked[id] = true
    window.__loads[id] = 0
    if (!frame.__counted) {
      frame.__counted = true
      frame.addEventListener('load', () => (window.__loads[id] = (window.__loads[id] ?? 0) + 1))
    }
  }
  for (const element of document.querySelectorAll('[data-module]')) element.__keep = element.getAttribute('data-module')
  window.__samples = []
  window.__sampling = true
  const t0 = performance.now()
  const tick = () => {
    if (!window.__sampling) return
    const rows = {}
    for (const box of document.querySelectorAll('[data-frame]')) {
      const r = box.getBoundingClientRect()
      rows[`page ${box.getAttribute('data-frame')}`] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), Math.round(seen(box) * 100) / 100]
    }
    for (const box of document.querySelectorAll('[data-module]')) {
      const r = box.getBoundingClientRect()
      rows[`container ${box.getAttribute('data-module')}`] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), Math.round(seen(box) * 100) / 100]
    }
    window.__samples.push({ t: Math.round(performance.now() - t0), phase: document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? null, rows })
    requestAnimationFrame(tick)
  }
  tick()
}
const READ = () => {
  window.__sampling = false
  const same = {}
  for (const id of Object.keys(window.__marked)) {
    const frame = document.querySelector(`[data-frame="${CSS.escape(id)}"] iframe`)
    same[id] = frame ? frame.__keep === id : null
  }
  const chrome = {}
  for (const element of document.querySelectorAll('[data-module]')) chrome[element.getAttribute('data-module')] = element.__keep === element.getAttribute('data-module')
  return { same, chrome, loads: window.__loads, samples: window.__samples }
}

/** In every module's page: what it is told, by type. */
async function listen(page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const id = await frame
      .frameElement()
      .then((element) => element.evaluate((one) => one.closest('[data-frame]')?.getAttribute('data-frame') ?? null))
      .catch(() => null)
    if (!id) continue
    await frame
      .evaluate((own) => {
        window.__own = own
        window.__told = {}
        if (!window.__listening) {
          window.__listening = true
          window.addEventListener('message', (event) => {
            const type = typeof event.data?.type === 'string' ? event.data.type : '?'
            window.__told[type] = (window.__told[type] ?? 0) + 1
          })
        }
      }, id)
      .catch(() => {})
  }
}
async function told(page) {
  const out = {}
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const got = await frame.evaluate(() => (window.__own ? { id: window.__own, told: window.__told } : null)).catch(() => null)
    if (got) out[got.id] = got.told
  }
  return out
}

function judge(kind, from, to, read, requests, toldNow) {
  const both = ON[from].filter((id) => ON[to].includes(id))
  const gone = ON[from].filter((id) => !ON[to].includes(id))
  const fresh = ON[to].filter((id) => !ON[from].includes(id))
  const { samples } = read
  const pressedAt = 0
  const shownAt = samples.find((s, i) => i > 0 && s.phase === 'shown' && samples.slice(0, i).some((p) => p.phase !== 'shown'))?.t ?? null
  let settledAt = pressedAt
  for (let i = 1; i < samples.length; i += 1) {
    for (const [what, now] of Object.entries(samples[i].rows)) {
      const was = samples[i - 1].rows[what]
      if (!was) continue
      if ((was[4] > 0.02 || now[4] > 0.02) && was.join() !== now.join()) settledAt = samples[i].t
    }
  }
  const dimmest = {}
  for (const id of both) dimmest[id] = Math.min(...samples.map((s) => s.rows[`page ${id}`]?.[4] ?? 0))
  const last = samples.at(-1)?.rows ?? {}
  const docs = requests.filter((one) => one.doc)
  const host = requests.filter((one) => one.host).map((one) => `${one.method} ${one.path}`)
  const contexts = Object.fromEntries(Object.entries(toldNow).map(([id, by]) => [id, by]))
  const row = {
    browser: kind,
    switch: `${from} → ${to}`,
    same: both.map((id) => `${id.slice(8)}:${read.same[id] ? 'same' : 'NEW'}`).join(' '),
    chrome: both.map((id) => `${id.slice(8)}:${read.chrome[id] ? 'same' : 'new'}`).join(' '),
    loads: Object.entries(read.loads).filter(([, n]) => n > 0).map(([id, n]) => `${id.slice(8)}×${n}`).join(' ') || '0',
    docs: docs.map((one) => one.module).join(' ') || '0',
    host: host.length,
    hostPaths: [...new Set(host)].join(', '),
    told: Object.entries(contexts).map(([id, by]) => `${id.slice(8)} ${Object.entries(by).map(([t, n]) => `${t}×${n}`).join(',')}`).join('; '),
    dimmest: Object.entries(dimmest).map(([id, d]) => `${id.slice(8)}:${d}`).join(' '),
    shownMs: shownAt,
    settledMs: settledAt,
  }
  /* DUMP=1: every painted frame of the switch, what changed on it, for reading where the time goes. */
  if (process.env.DUMP === '1') {
    for (let i = 1; i < samples.length; i += 1) {
      const changed = Object.entries(samples[i].rows).filter(([what, now]) => samples[i - 1].rows[what]?.join() !== now.join()).map(([what, now]) => `${what} ${now.join(',')}`)
      say(`    ${samples[i].t}ms ${samples[i].phase}${changed.length ? `: ${changed.join('; ')}` : ''}`)
    }
  }
  say(`${kind} ${row.switch}: shown ${row.shownMs} ms, settled ${row.settledMs} ms; frames ${row.same}; chrome ${row.chrome}; loads ${row.loads}; module documents ${row.docs}; host requests ${row.host} (${row.hostPaths}); dimmest ${row.dimmest}; told ${row.told || 'nothing'}`)
  if (!CHECK) return row
  for (const id of both) {
    if (read.same[id] !== true) failures.push(`${kind} ${row.switch}: ${id}'s iframe is a new element`)
    if ((read.loads[id] ?? 0) > 0) failures.push(`${kind} ${row.switch}: ${id}'s page loaded again`)
    if (docs.some((one) => one.module === id)) failures.push(`${kind} ${row.switch}: ${id}'s page was fetched again`)
    if (dimmest[id] < DIM_MOST) failures.push(`${kind} ${row.switch}: ${id}, on both kehikot, was dimmed to ${dimmest[id]} on the way`)
  }
  for (const id of gone) if ((last[`page ${id}`]?.[4] ?? 0) > 0.02) failures.push(`${kind} ${row.switch}: ${id}, not on ${to}, is still seen`)
  for (const id of fresh) if ((last[`page ${id}`]?.[4] ?? 0) < 0.98) failures.push(`${kind} ${row.switch}: ${id}, new on ${to}, is not seen`)
  return row
}

const rows = []
for (const kind of BROWSERS) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    continue
  }
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: REDUCED ? 'reduce' : 'no-preference' })
  await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  let requests = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    const module = ports.get(url.port)
    if (module && request.resourceType() === 'document') requests.push({ doc: true, module })
    else if (url.pathname.startsWith('/host/')) requests.push({ host: true, method: request.method(), path: url.pathname })
  })
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame] iframe', { state: 'attached', timeout: 30000 })
  const kehikko = () => page.locator('button[aria-label="switch kehikko"]').innerText().then((name) => name.trim())
  /* Whatever is open over the canvas — a menu still closing, the question a fresh host asks once — is closed first. */
  const clearOver = async () => {
    for (let tries = 0; tries < 8 && (await page.locator('[role="dialog"], [role="menu"]').count()); tries += 1) {
      const myself = page.locator('[role="dialog"] button', { hasText: 'do it myself' })
      if (await myself.count()) await myself.first().click()
      else await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
    }
  }
  const pick = async (name) => {
    await clearOver()
    await page.locator('button[aria-label="switch kehikko"]').click()
    const item = page.locator('[role="menuitem"]', { hasText: name }).first()
    await item.waitFor()
    return item
  }
  try {
  /* Every page loaded and greeted: each kehikko once, then back to Wide. */
  for (const name of ['Tall', 'Pair', 'Wide']) {
    await (await pick(name)).click()
    await page.waitForTimeout(2500)
  }
  if (!(await kehikko()).includes('Wide')) failures.push(`${kind}: not on Wide to start (${await kehikko()})`)
  let from = 'Wide'
  for (const to of STEPS) {
    const item = await pick(to)
    await listen(page)
    await page.evaluate(ARM)
    requests = []
    await item.click()
    await page.waitForTimeout(WATCH_MS)
    const read = await page.evaluate(READ)
    rows.push(judge(kind, from, to, read, requests, await told(page)))
    from = to
  }
  } catch (error) {
    failures.push(`${kind}: the drive stopped: ${String(error.message).split('\n')[0]}`)
  }
  await context.close()
  await browser.close()
}

stop()
if (process.env.OUT) (await import('node:fs')).writeFileSync(process.env.OUT, JSON.stringify(rows, null, 2))
if (failures.length) {
  say('\nFAILED')
  for (const line of failures) say(`  ${line}`)
  process.exit(1)
}
say(`\nkept frames read on ${BROWSERS.join(', ')}${REDUCED ? ', reduced motion' : ''}${CHECK ? ': every check held' : ''}`)
process.exit(0)
