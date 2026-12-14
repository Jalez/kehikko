/*
 * What the page itself costs: React renders, long tasks and the time each interaction takes, on a
 * scratch host whose project has hundreds of spaces and a kehikko of three containers.
 *
 *     node dev/perf/renders.mjs                  # Chromium, the page through Vite (development React)
 *     PREVIEW=1 node dev/perf/renders.mjs        # the built page (`vite build`, served by `vite preview`)
 *     OUT=/tmp/renders RUNS=3 node dev/perf/renders.mjs
 *
 * Browsers start only on bee (CLAUDE.md "Browser tests run on bee"): run it there with
 * `BENCH=dev/perf/renders.mjs dev/perf/bee-perf.sh <ref>`.
 *
 * ## How renders are counted
 *
 * An init script stands in for React DevTools (`__REACT_DEVTOOLS_GLOBAL_HOOK__`): React hands it every
 * commit, in development and production builds alike. Each commit's tree is walked the way DevTools
 * walks it: a component counts as rendered when it mounted or did work in that commit (`PerformedWork`),
 * and a subtree whose children are the very fibres of the commit before was not visited by React and is
 * skipped. Names are the components' own in development; the built page's are minified, so its totals
 * are read and its names are not.
 *
 * ## What is measured, `RUNS` times
 *
 *   - load: navigation to every container drawn and the switch shown; first contentful paint
 *   - idle: 10 s with nothing pressed
 *   - space switch, kehikko switch: press to the place shown and settled
 *   - the space list (hundreds of rows) opened, and the Inbox count's popover
 *   - dragging a container by its header across the canvas, 40 pointer moves
 *   - watch news: five spaces made through the host's door, one a second, while the page watches
 * For each: renders (total and the components that rendered most), commits, long tasks over 50 ms
 * (count, total and longest) and the wall time.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { hereName, openAllSpaces, untilHere } from '../bar-controls.mjs'
import { bootHost, HOST, scratch, stop } from '../scratch-host.mjs'

const RUNS = Number(process.env.RUNS ?? 3)
/* SWITCH=instant: Settings › Appearance › "Switch instantly" on (`INSTANT`, `host/switching.ts`). */
const INSTANT = process.env.SWITCH === 'instant'
const PREVIEW = process.env.PREVIEW === '1'
const TOP = Number(process.env.SPACES_TOP ?? 30)
const UNDER = Number(process.env.SPACES_UNDER ?? 10)
const OUT = process.env.OUT ?? '/tmp/kehikko-renders'
/* TRACE=1: a Chrome trace of each switch, `trace-<phase>-<run>.json` in OUT, read by `dev/perf/trace-summary.mjs`. */
/* TRACE=light: the same without the CPU profiler, whose sampling inflates what it measures. */
const TRACE = process.env.TRACE === '1' || process.env.TRACE === 'light'
const TRACED = new Set(['space switch', 'kehikko switch'])
const CATEGORIES = [
  'devtools.timeline',
  'disabled-by-default-devtools.timeline',
  'disabled-by-default-devtools.timeline.frame',
  'disabled-by-default-devtools.timeline.invalidationTracking',
  'disabled-by-default-v8.cpu_profiler',
  'blink.user_timing',
  'loading',
  'latencyInfo',
  'toplevel',
  'v8.execute',
]
const CEILING = 20_000
mkdirSync(OUT, { recursive: true })
const log = (line) => console.log(`renders: ${line}`)

if (PREVIEW) execFileSync(join(HOST, 'node_modules/.bin/vite'), ['build'], { cwd: HOST, stdio: 'inherit' })

/* The DevTools stand-in and the long-task observer, before any of the page's own scripts. */
const PROBE = () => {
  const counts = { renders: 0, commits: 0, by: {}, under: {}, long: [], frames: [], events: [], removed: [], presses: [] }
  /* The page's regions: each render is also counted under the nearest of these above it. */
  const REGIONS = new Set(['Bar', 'StepDock', 'CanvasGrid', 'Container', 'Frames', 'KehikkoFooter', 'Starting', 'ModuleDialogs', 'AgentSettingsHost', 'OnboardingHost', 'KehikkoSettingsHost', 'WhatsNewHost', 'Picking', 'Locate', 'AddressOffer', 'Expanded', 'App', 'PlaceCrumbs', 'SpacePicker', 'PinnedMenu', 'InboxCount', 'TrackerReading', 'Updates', 'HelpMenu', 'ModuleListPopover', 'ContainerHeader', 'HeaderMenus', 'FooterBar', 'FrameMenu', 'KehikkoReel'])
  window.__perf = counts
  const nameOf = (fiber) => {
    const type = fiber.type
    if (!type || typeof type === 'string') return null
    return type.displayName || type.name || type.render?.displayName || type.render?.name || type.type?.displayName || type.type?.name || 'anonymous'
  }
  /* Function, class, forwardRef, memo, simple memo. */
  const COMPONENT = new Set([0, 1, 11, 14, 15])
  const visit = (fiber, mounting, region = '(root)') => {
    for (let one = fiber; one; one = one.sibling) {
      const own = COMPONENT.has(one.tag) ? nameOf(one) : null
      const here = own && REGIONS.has(own) ? own : region
      const prev = one.alternate
      const mounted = mounting || !prev
      const did = mounted || (one.flags & 1) === 1
      if (COMPONENT.has(one.tag) && did) {
        counts.renders += 1
        counts.by[own] = (counts.by[own] ?? 0) + 1
        counts.under[here] = (counts.under[here] ?? 0) + 1
      }
      if (one.child && (mounted || !prev || one.child !== prev.child)) visit(one.child, mounted && !prev ? true : mounting, here)
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(),
    supportsFiber: true,
    isDisabled: false,
    inject(renderer) {
      const id = this.renderers.size + 1
      this.renderers.set(id, renderer)
      return id
    },
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      counts.commits += 1
      try {
        const current = root.current
        visit(current.child, !current.alternate)
      } catch {}
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  }
  /* What leaves the page's document: each removed subtree, how big it is and how many module pages (iframes) went
     with it. Read as `removed` per phase, the biggest first. */
  const describe = (node) => {
    if (!(node instanceof Element)) return null
    const attrs = [...node.attributes].filter((one) => one.name.startsWith('data-') || one.name === 'role' || one.name === 'aria-label').map((one) => `${one.name}${one.value ? `=${one.value.slice(0, 30)}` : ''}`)
    return { what: `${node.tagName.toLowerCase()}${attrs.length ? `[${attrs.slice(0, 3).join(' ')}]` : ''}`, nodes: node.getElementsByTagName('*').length + 1, iframes: node.tagName === 'IFRAME' ? 1 : node.getElementsByTagName('iframe').length, at: Math.round(performance.now()) }
  }
  const watchRemovals = () =>
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.removedNodes) {
        const said = describe(node)
        if (said) counts.removed.push(said)
      }
    }).observe(document, { childList: true, subtree: true })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchRemovals)
  else watchRemovals()
  /* How long each removal itself takes, without a profiler: the slow ones (over 2 ms), with what was removed. */
  const removeChild = Node.prototype.removeChild
  Node.prototype.removeChild = function (child) {
    const begun = performance.now()
    const done = removeChild.call(this, child)
    const took = performance.now() - begun
    if (took > 2) counts.removed.push({ ...(describe(child) ?? { what: String(child?.nodeName), nodes: 0, iframes: 0 }), took: Math.round(took * 10) / 10 })
    return done
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) counts.long.push(Math.round(entry.duration))
    }).observe({ type: 'longtask', buffered: true })
  } catch {}
  /* Every frame's distance from the one before (what a person sees as smooth or not), and every interaction's
     duration from input to the next paint (Event Timing: what INP is made of). */
  let last = 0
  const frame = (at) => {
    if (last) counts.frames.push(at - last)
    last = at
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) if (entry.interactionId) counts.events.push(Math.round(entry.duration))
    }).observe({ type: 'event', durationThreshold: 16, buffered: true })
  } catch {}
  /* Every press (pointer down, in the capture phase, before the page sees it): what a switch is timed from. */
  addEventListener('pointerdown', (event) => counts.presses.push(event.timeStamp), true)
  window.__perfReset = () => {
    counts.presses = []
    for (const name of ['preparing', 'leaving', 'arriving', 'shown']) performance.clearMarks(`calm:${name}`)
    counts.frames = []
    counts.events = []
    counts.removed = []
    last = 0
    counts.renders = 0
    counts.commits = 0
    counts.by = {}
    counts.under = {}
    counts.long = []
  }
}

const PAGE = await bootHost('kehikko-renders', { preview: PREVIEW })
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
if (INSTANT) await send('POST', '/host/settings', { appearance: { instantSwitch: true } })
const listed = await (await fetch(`${api}/host/canvases`)).json()
const project = listed.projects.find((one) => one.path.endsWith('project-a')).id
let made = 0
const space = (parent, id, name) => send('POST', '/host/spaces', { project, create: { parent, id, name, summary: `${name}, one of many` } }).then(() => (made += 1))
const started = Date.now()
for (let top = 0; top < TOP; top += 1) {
  await space([], `area-${top}`, `Area ${top}`)
  for (let under = 0; under < UNDER; under += 1) await space([`area-${top}`], `part-${top}-${under}`, `Part ${top}.${under}`)
}
log(`${made} spaces made in ${Date.now() - started} ms (and Methods, Results)`)

const pw = await import('playwright-core')
const browser = await pw.chromium.launch()
const results = []

const read = (page) =>
  page.evaluate(() => {
    const { renders, commits, by, under, long, frames, events, removed, presses } = window.__perf
    /* The calm switch's moves (`calm:<phase>` marks, `canvas/useCalmSwitch.ts`), timed from the last press before it began. */
    const marks = performance.getEntriesByType('mark').filter((one) => one.name.startsWith('calm:')).sort((a, b) => a.startTime - b.startTime)
    const begun = marks.find((one) => one.name === 'calm:preparing')
    const press = begun ? Math.max(...presses.filter((at) => at <= begun.startTime), -Infinity) : -Infinity
    const at = (ms) => Math.round((ms - press) * 10) / 10
    const calm = begun && Number.isFinite(press)
      ? {
          press: 0,
          asked: at(begun.detail.pressed),
          moves: marks.map((one) => ({ phase: one.name.slice(5), at: at(one.startTime), drawn: one.detail?.drawn == null ? null : at(one.detail.drawn), still: one.detail?.still, glide: one.detail?.glide, outgoing: one.detail?.outgoing })),
        }
      : null
    const sorted = [...frames].sort((a, b) => a - b)
    const p95 = sorted.length ? Math.round(sorted[Math.floor(sorted.length * 0.95)]) : 0
    /* A frame later than 1.5 intervals of 60 Hz missed at least one. */
    const dropped = frames.filter((ms) => ms > 25).length
    return { calm, frames: { count: frames.length, p95, dropped, worst: Math.round(sorted.at(-1) ?? 0) }, inp: Math.max(0, ...events), removed: [...removed].sort((a, b) => (b.took ?? 0) - (a.took ?? 0) || b.nodes - a.nodes).slice(0, 8), renders, commits, under: Object.entries(under).sort((a, b) => b[1] - a[1]), top: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 50), long: { count: long.length, total: long.reduce((a, b) => a + b, 0), max: Math.max(0, ...long) } }
  })
const settled = (page) =>
  page.waitForFunction(() => (document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown') === 'shown', null, { timeout: CEILING, polling: 30 }).catch(() => {})
const phase = async (page, name, run, results) => {
  await page.evaluate(() => window.__perfReset())
  const tracing = TRACE && TRACED.has(name)
  if (tracing) await browser.startTracing(page, { path: join(OUT, `trace-${name.replace(/ /g, '-')}-${results.run}.json`), categories: process.env.TRACE === 'light' ? CATEGORIES.filter((one) => !one.includes('cpu_profiler')) : CATEGORIES })
  const begun = Date.now()
  await run()
  const ms = Date.now() - begun
  await page.waitForTimeout(300)
  if (tracing) await browser.stopTracing()
  const counted = await read(page)
  results[name] = { ms, ...counted }
  if (counted.removed.length) log(`    removed: ${counted.removed.map((one) => `${one.what} ${one.nodes} nodes${one.iframes ? `, ${one.iframes} iframes` : ''}${one.took ? `, removeChild took ${one.took} ms` : ''}`).join('; ')}`)
  if (counted.calm) log(`    calm: asked +${counted.calm.asked} ms; ${counted.calm.moves.map((one) => `${one.phase} +${one.at}${one.phase !== 'preparing' && one.drawn !== null ? ` (layout first read +${one.drawn}, still ${one.still})` : ''}${one.glide ? ' glide' : ''}`).join(', ')}`)
  log(`  ${name}: ${ms} ms, frames ${counted.frames.count} (${counted.frames.dropped} dropped, p95 ${counted.frames.p95} ms), input→paint ${counted.inp} ms, ${counted.renders} renders in ${counted.commits} commits, long tasks ${counted.long.count} (${counted.long.total} ms, max ${counted.long.max})`)
}

for (let run = 0; run < RUNS; run += 1) {
  await send('PATCH', '/host/subject', { project, epic: 'methods' })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addInitScript(PROBE)
  const page = await context.newPage()
  page.on('pageerror', (error) => log(`the page threw: ${error.message}`))
  const one = {}
  Object.defineProperty(one, 'run', { value: run })
  log(`run ${run + 1}`)

  await phase(page, 'load', async () => {
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.querySelectorAll('[data-frame]').length >= 3, null, { timeout: 60_000 })
    await settled(page)
  }, one)
  one.load.fcp = await page.evaluate(() => Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0))
  one.load.domContentLoaded = await page.evaluate(() => Math.round(performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd ?? 0))
  await page.waitForTimeout(3000)

  await phase(page, 'idle', () => page.waitForTimeout(10_000), one)

  const toSpace = async (slug, title) => {
    await openAllSpaces(page, CEILING)
    const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
    if (await up.count()) await up.click()
    const row = page.locator(`[data-space-picker] [data-space-row="${slug}"] button`, { hasText: title }).first()
    await row.waitFor({ state: 'visible', timeout: CEILING })
    await row.click()
    await untilHere(page, title, CEILING).catch(() => {})
    await settled(page)
  }
  await phase(page, 'space list open', async () => {
    await openAllSpaces(page, CEILING)
    await page.locator('[data-space-picker] [data-space-row]').first().waitFor({ state: 'visible', timeout: CEILING })
  }, one)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(500)
  const here = (await hereName(page)).trim()
  const [toSlug, toTitle, backSlug, backTitle] = here.includes('Results') ? ['methods', 'Methods', 'results', 'Results'] : ['results', 'Results', 'methods', 'Methods']
  await phase(page, 'space switch', () => toSpace(toSlug, toTitle), one)
  await page.waitForTimeout(1500)
  await phase(page, 'space switch back', () => toSpace(backSlug, backTitle), one)
  await page.waitForTimeout(1500)

  const kehikko = async (name) => {
    await page.locator('button[aria-label="switch kehikko"]').click()
    await page.locator('[role="menuitem"]', { hasText: name }).first().click()
    await page.waitForFunction((want) => document.querySelector('button[aria-label="switch kehikko"]')?.textContent?.includes(want), name, { timeout: CEILING }).catch(() => {})
    await settled(page)
  }
  await phase(page, 'kehikko switch', () => kehikko('Tall'), one)
  await page.waitForTimeout(1500)
  await phase(page, 'kehikko switch back', () => kehikko('Wide'), one)
  await page.waitForTimeout(1500)

  const count = page.locator('[data-inbox-count]').first()
  if (await count.count()) {
    await phase(page, 'inbox popover', async () => {
      await count.click()
      await page.locator('[role="dialog"]').first().waitFor({ state: 'visible', timeout: CEILING }).catch(() => {})
    }, one)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(500)
  }

  await phase(page, 'drag container', async () => {
    const grip = page.locator('[data-frame-holder="kehikot.alpha"] .container-grip, .container-grip').first()
    const box = await grip.boundingBox()
    const x = box.x + Math.min(60, box.width / 2)
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (let step = 1; step <= 40; step += 1) await page.mouse.move(x + step * 12, y + step * 6)
    for (let step = 39; step >= 0; step -= 1) await page.mouse.move(x + step * 12, y + step * 6)
    await page.mouse.up()
    await page.waitForTimeout(800)
  }, one)

  await phase(page, 'watch news', async () => {
    for (let n = 0; n < 5; n += 1) {
      await space([], `news-${run}-${n}`, `News ${run}.${n}`)
      await page.waitForTimeout(1000)
    }
    await page.waitForTimeout(1500)
  }, one)

  results.push(one)
  await context.close()
}
await browser.close()

/* The median of each number, and the components that rendered most in the last run. */
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}
const phases = Object.keys(results[0])
const rows = phases.map((name) => {
  const all = results.map((one) => one[name]).filter(Boolean)
  return {
    phase: name,
    ms: median(all.map((one) => one.ms)),
    renders: median(all.map((one) => one.renders)),
    commits: median(all.map((one) => one.commits)),
    longCount: median(all.map((one) => one.long.count)),
    longTotal: median(all.map((one) => one.long.total)),
    longMax: median(all.map((one) => one.long.max)),
    frameP95: median(all.map((one) => one.frames.p95)),
    dropped: median(all.map((one) => one.frames.dropped)),
    frames: median(all.map((one) => one.frames.count)),
    inp: median(all.map((one) => one.inp)),
    top: all.at(-1).top,
    under: all.at(-1).under,
    ...(name === 'load' ? { fcp: median(all.map((one) => one.fcp)), domContentLoaded: median(all.map((one) => one.domContentLoaded)) } : {}),
  }
})
const md = [
  `# Renders (${PREVIEW ? 'built page' : 'development page'}${INSTANT ? ', Switch instantly' : ''}, Chromium, ${RUNS} runs, ${made} spaces)`,
  '',
  '| phase | ms | renders | commits | long tasks | long ms | longest | frames | dropped | p95 frame ms | input→paint ms |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...rows.map((r) => `| ${r.phase} | ${r.ms} | ${r.renders} | ${r.commits} | ${r.longCount} | ${r.longTotal} | ${r.longMax} | ${r.frames} | ${r.dropped} | ${r.frameP95} | ${r.inp} |`),
  '',
  rows[0].fcp !== undefined ? `First contentful paint ${rows[0].fcp} ms, DOMContentLoaded ${rows[0].domContentLoaded} ms.` : '',
  '',
  ...rows.flatMap((r) => [`## ${r.phase}`, '', `by region: ${r.under.map(([name, n]) => `${name} ${n}`).join(', ')}`, '', r.top.slice(0, 30).map(([name, n]) => `${name} ${n}`).join(', '), '']),
]
writeFileSync(join(OUT, `renders${PREVIEW ? '-built' : ''}.json`), JSON.stringify({ runs: results, rows }, null, 2))
writeFileSync(join(OUT, `renders${PREVIEW ? '-built' : ''}.md`), md.join('\n'))
console.log(md.join('\n'))
stop()
process.exit(0)
