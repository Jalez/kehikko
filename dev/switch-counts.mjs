/*
 * What one switch costs, counted in the host's page and in each module's page: shared by
 * `dev/space-switch.drive.mjs` (a scratch host, what CI's browser job runs, `dev/ci/drives.mjs`) and
 * `dev/calm-switch.drive.mjs` (any host's page).
 *
 * Per switch, from the press:
 *
 *   - `reloads`: a module page that is a new iframe element, or whose iframe fired `load`. A module on
 *     both kehikot keeps its document (`canvas/Frames.tsx`): 0.
 *   - `mounted`, `unmounted`: container chrome (`[data-module]`) added to or taken out of the canvas.
 *     Only a module new on the kehikko arriving mounts and only one not on it unmounts.
 *   - `remounted`: a module on both kehikot whose container is a new element after the switch — its
 *     header and body drawn again from nothing. 0 when the grid keeps containers by module.
 *   - `blankMs`: per module shown on the kehikko arriving, how long after the press it showed nothing:
 *     its container's cover over the page (`[data-cover-layout]`), or a page with no text in it.
 *   - `dimmest`: the least a page on both kehikot was seen during the switch (1: never faded).
 *   - `shownMs`: press to the canvas shown (`data-switch` back at `shown`); `settledMs`: press to the last
 *     painted frame on which anything seen moved or changed opacity.
 *   - `layoutMs`, `paintMs` (Chromium only, from a trace of the switch): the main thread's style and
 *     layout (`UpdateLayoutTree`, `Layout`), and its paint (`PrePaint`, `Paint`, `Layerize`,
 *     `UpdateLayer`), summed. `null` in a browser without the trace.
 */

import { scratch } from './scratch-host.mjs'

/** A writer to the scratch host's API, as its page would send it. */
export function sender() {
  return async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${scratch.api}${path}`, {
      method,
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return response.json()
  }
}

/** Pair: a kehikko of project-a with two of the three stand-ins, each in a place of its own (Beta is not on it). */
export const makePair = (send, project) =>
  send('POST', '/host/canvases', {
    name: 'Pair',
    project,
    placements: [
      { i: 'kehikot.gamma', x: 0, y: 0, w: 16, h: 56 },
      { i: 'kehikot.alpha', x: 16, y: 0, w: 8, h: 56 },
    ],
  })

/** Whatever is open over the canvas — a menu still closing, the question a fresh host asks once — closed. */
export async function clearOver(page) {
  for (let tries = 0; tries < 8 && (await page.locator('[role="dialog"], [role="menu"]').count()); tries += 1) {
    const myself = page.locator('[role="dialog"] button', { hasText: 'do it myself' })
    if (await myself.count()) await myself.first().click()
    else await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
  }
}

/**
 * A browser and a page on the scratch host's page, as the switch drives open them: 1400 × 900, reduced motion
 * when asked, the releases list refused (no network), and the page's own errors failures. `null` when the
 * browser cannot start, which is a failure too.
 */
export async function launched(pw, kind, reduced, failures) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return null
  }
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, reducedMotion: reduced ? 'reduce' : 'no-preference' })
  await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  return { browser, context, page }
}

/** Each module's page in the host's page, with the module it is (`data-frame`): `[frame, id]`. */
export async function eachPage(page) {
  const out = []
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const id = await frame
      .frameElement()
      .then((element) => element.evaluate((one) => one.closest('[data-frame]')?.getAttribute('data-frame') ?? null))
      .catch(() => null)
    if (id) out.push([frame, id])
  }
  return out
}

/** In the host's page, before the press: marks every page and container, counts loads and chrome mutations, and samples every painted frame. */
export const ARM = () => {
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
      frame.addEventListener('load', () => (window.__loads[frame.__keep ?? id] = (window.__loads[frame.__keep ?? id] ?? 0) + 1))
    }
  }
  window.__chromeBefore = {}
  for (const element of document.querySelectorAll('[data-module]')) {
    const id = element.getAttribute('data-module')
    element.__keep = id
    window.__chromeBefore[id] = true
  }
  window.__mounted = []
  window.__unmounted = []
  const containersIn = (node) => (node.nodeType !== 1 ? [] : [...(node.matches('[data-module]') ? [node] : []), ...node.querySelectorAll('[data-module]')])
  window.__observer?.disconnect()
  window.__observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) for (const one of containersIn(node)) window.__mounted.push(one.getAttribute('data-module'))
      for (const node of record.removedNodes) for (const one of containersIn(node)) window.__unmounted.push(one.getAttribute('data-module'))
    }
  })
  window.__observer.observe(document.body, { childList: true, subtree: true })
  window.__costSamples = []
  window.__costSampling = true
  window.__pressedAt = Date.now()
  const tick = () => {
    if (!window.__costSampling) return
    const rows = {}
    const covered = {}
    for (const box of document.querySelectorAll('[data-frame]')) {
      const r = box.getBoundingClientRect()
      rows[`page ${box.getAttribute('data-frame')}`] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), Math.round(seen(box) * 100) / 100]
    }
    for (const box of document.querySelectorAll('[data-module]')) {
      const id = box.getAttribute('data-module')
      const r = box.getBoundingClientRect()
      rows[`container ${id}`] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), Math.round(seen(box) * 100) / 100]
      const cover = box.querySelector('[data-cover-layout]')
      if (cover && seen(cover) > 0.02) covered[id] = true
    }
    window.__costSamples.push({ at: Date.now(), phase: document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? null, rows, covered })
    requestAnimationFrame(tick)
  }
  tick()
}

/** In the host's page, after the switch: what `ARM` counted. */
export const READ = () => {
  window.__costSampling = false
  window.__observer?.disconnect()
  const same = {}
  for (const id of Object.keys(window.__marked)) {
    const frame = document.querySelector(`[data-frame="${CSS.escape(id)}"] iframe`)
    same[id] = frame ? frame.__keep === id : null
  }
  const chrome = {}
  for (const element of document.querySelectorAll('[data-module]')) {
    const id = element.getAttribute('data-module')
    if (window.__chromeBefore[id]) chrome[id] = element.__keep === id
  }
  const after = [...document.querySelectorAll('[data-module]')].map((element) => element.getAttribute('data-module'))
  return { same, chrome, before: Object.keys(window.__chromeBefore), after, loads: window.__loads, mounted: window.__mounted, unmounted: window.__unmounted, samples: window.__costSamples, pressedAt: window.__pressedAt }
}

/**
 * In every module's page: a sample every 10 ms of whether it shows any text, by the wall clock (a
 * cross-origin frame's animation frames are held back in WebKit; its timers less so).
 */
export async function armPages(page) {
  for (const [frame, id] of await eachPage(page)) {
    await frame
      .evaluate((own) => {
        window.__own = own
        window.__blank = []
        clearInterval(window.__blankTimer)
        window.__blankTimer = setInterval(() => {
          const text = (document.body?.innerText ?? '').trim()
          window.__blank.push([Date.now(), text.length === 0])
        }, 10)
      }, id)
      .catch(() => {})
  }
}

export async function readPages(page) {
  const out = {}
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const got = await frame
      .evaluate(() => {
        clearInterval(window.__blankTimer)
        return window.__own ? { id: window.__own, blank: window.__blank } : null
      })
      .catch(() => null)
    if (got) out[got.id] = got.blank
  }
  return out
}

/** Chromium: a trace of the switch, for its layout and paint. Answers what stops it, which answers the two sums. */
export async function traceSwitch(browser, page) {
  if (typeof browser.startTracing !== 'function' || browser.browserType().name() !== 'chromium') return async () => ({ layoutMs: null, paintMs: null })
  await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] })
  return async () => {
    const buffer = await browser.stopTracing()
    let events = []
    try {
      events = JSON.parse(buffer.toString()).traceEvents ?? []
    } catch {}
    return sumTrace(events)
  }
}

const LAYOUT = new Set(['UpdateLayoutTree', 'Layout', 'RecalculateStyles'])
const PAINT = new Set(['PrePaint', 'Paint', 'Layerize', 'UpdateLayer', 'PaintImage', 'CompositeLayers'])

/** The renderer's main thread only: the page's own work, not the module pages' (out of process) nor the compositor's. */
export function sumTrace(events) {
  const main = new Set(events.filter((one) => one.name === 'thread_name' && one.args?.name === 'CrRendererMain').map((one) => `${one.pid}:${one.tid}`))
  let layout = 0
  let paint = 0
  for (const one of events) {
    if (one.ph !== 'X' || typeof one.dur !== 'number') continue
    if (main.size && !main.has(`${one.pid}:${one.tid}`)) continue
    if (LAYOUT.has(one.name)) layout += one.dur
    else if (PAINT.has(one.name)) paint += one.dur
  }
  return { layoutMs: Math.round(layout / 100) / 10, paintMs: Math.round(paint / 100) / 10 }
}

/**
 * One switch, counted: which modules are on the kehikko left (`from`) and arriving (`to`) — by default
 * the containers `READ` found before the press and after the switch. `read` is `READ`'s answer, `pages` is `readPages`'s, `docs` the module ids whose page was fetched.
 */
export function counted({ read, from = read.before, to = read.after, pages, docs = [], traced = { layoutMs: null, paintMs: null } }) {
  const both = from.filter((id) => to.includes(id))
  const { samples, pressedAt } = read
  const t = (at) => at - pressedAt
  const shownAt = samples.find((s, i) => i > 0 && s.phase === 'shown' && samples.slice(0, i).some((p) => p.phase !== 'shown'))
  let settledAt = pressedAt
  for (let i = 1; i < samples.length; i += 1) {
    for (const [what, now] of Object.entries(samples[i].rows)) {
      const was = samples[i - 1].rows[what]
      if (!was) continue
      if ((was[4] > 0.02 || now[4] > 0.02) && was.join() !== now.join()) settledAt = samples[i].at
    }
  }
  const dimmest = {}
  for (const id of both) dimmest[id] = Math.min(...samples.map((s) => s.rows[`page ${id}`]?.[4] ?? 0))
  /* Blank: from each host frame to the next, the module's cover is seen over it, or its page (seen) had no text at the last sample before. */
  const blankMs = {}
  for (const id of to) {
    const own = pages[id] ?? []
    let ms = 0
    for (let i = 0; i + 1 < samples.length; i += 1) {
      const s = samples[i]
      const pageSeen = (s.rows[`page ${id}`]?.[4] ?? 0) > 0.02
      let empty = false
      for (let j = own.length - 1; j >= 0; j -= 1) {
        if (own[j][0] <= s.at) {
          empty = own[j][1]
          break
        }
      }
      if (s.covered[id] || (pageSeen && empty)) ms += samples[i + 1].at - s.at
    }
    blankMs[id] = ms
  }
  const reloads = both.filter((id) => read.same[id] === false || (read.loads[id] ?? 0) > 0 || docs.includes(id))
  const remounted = both.filter((id) => read.chrome[id] === false)
  return {
    both: both.length,
    reloads: reloads.length,
    reloaded: reloads,
    mounted: read.mounted.length,
    unmounted: read.unmounted.length,
    remounted: remounted.length,
    dimmest: both.length ? Math.min(...Object.values(dimmest)) : 1,
    blankMs,
    blankMostMs: Math.max(0, ...both.map((id) => blankMs[id] ?? 0)),
    shownMs: shownAt ? t(shownAt.at) : null,
    settledMs: t(settledAt),
    layoutMs: traced.layoutMs,
    paintMs: traced.paintMs,
  }
}

/** One line of a switch's counts. */
export function said(row) {
  const blank = Object.entries(row.blankMs).map(([id, ms]) => `${id.replace(/^kehikot\./, '')} ${ms}`).join(', ')
  return `reloads ${row.reloads}/${row.both}, chrome mounted ${row.mounted} unmounted ${row.unmounted} remounted ${row.remounted}/${row.both}, dimmest ${row.dimmest}, blank ms {${blank}}, shown ${row.shownMs ?? '—'} ms, settled ${row.settledMs} ms, layout ${row.layoutMs ?? '—'} ms, paint ${row.paintMs ?? '—'} ms`
}
