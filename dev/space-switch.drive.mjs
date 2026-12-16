/*
 * What a switch of SPACE costs when the kehikot of the two spaces share modules: on a scratch host
 * (`dev/scratch-host.mjs`), project-a's Methods on Wide, Results on Tall (the same three stand-ins,
 * moved) and Review on Pair (two of them). Every switch is counted by `dev/switch-counts.mjs`: pages
 * reloaded, container chrome mounted, unmounted and remounted, how long each module showed nothing,
 * how far a page on both was faded, the time to shown and to settled, and (Chromium) layout and paint.
 *
 *     node dev/space-switch.drive.mjs                     # the numbers, Chromium and WebKit
 *     CHECK=1 node dev/space-switch.drive.mjs             # what `test/space-switch.test.ts` runs (bee, CI)
 *     BROWSERS=chromium REDUCED=1 OUT=/tmp/s.json …       # one browser; reduced motion; the rows as JSON
 *
 * With CHECK=1 it fails when a switch, after each space was visited once, reloads a module page on
 * both kehikot, remounts its chrome, mounts or unmounts any chrome but what came or went, fades a page
 * on both below `DIM_MOST`, or goes over a ceiling in `dev/perf/space-switch-budget.json` (the
 * median over the switches, per browser).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { openAllSpaces, untilHere } from './bar-controls.mjs'
import { bootHost, fixtureEpic, HOST, lookedAt, scratch, stop } from './scratch-host.mjs'
import { ARM, armPages, counted, READ, readPages, said, traceSwitch } from './switch-counts.mjs'

const CHECK = process.env.CHECK === '1'
const BROWSERS = (process.env.BROWSERS ?? 'chromium,webkit').split(',').filter(Boolean)
const REDUCED = process.env.REDUCED === '1'
const WATCH_MS = Number(process.env.WATCH_MS ?? 1500)
const DIM_MOST = Number(process.env.DIM_MOST ?? 0.99)
const CEILING = 20_000
const BUDGET = JSON.parse(readFileSync(join(HOST, 'dev/perf/space-switch-budget.json'), 'utf8'))
const pw = await import('playwright-core')

const failures = []
const say = (line) => console.log(line)

const PAGE = await bootHost('space-switch')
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
await send('POST', '/host/canvases', {
  name: 'Pair',
  project: a.id,
  placements: [
    { i: 'kehikot.gamma', x: 0, y: 0, w: 16, h: 56 },
    { i: 'kehikot.alpha', x: 16, y: 0, w: 8, h: 56 },
  ],
})
await fixtureEpic(a.path, 'review', 'Review')
const SPACES = { Methods: { slug: 'methods', kehikko: 'Wide' }, Results: { slug: 'results', kehikko: 'Tall' }, Review: { slug: 'review', kehikko: 'Pair' } }
const ON = {
  Wide: ['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma'],
  Tall: ['kehikot.alpha', 'kehikot.beta', 'kehikot.gamma'],
  Pair: ['kehikot.alpha', 'kehikot.gamma'],
}
const place = async () => {
  for (const [, one] of Object.entries(SPACES)) await lookedAt(one.kehikko, [one.slug])
  await send('PATCH', '/host/subject', { project: a.id, epic: 'methods' })
}
/* Methods ↔ Results share three modules, each moved; Review shares two, and Beta goes and comes. */
const STEPS = (process.env.STEPS ?? 'Results,Methods,Results,Review,Methods,Review,Results').split(',')
const ports = new Map(scratch.modules.map((one) => [String(one.port), one.id]))

const median = (values) => {
  const sorted = values.filter((one) => typeof one === 'number').sort((x, y) => x - y)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const rows = []
for (const kind of BROWSERS) {
  await place()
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
  let docs = []
  page.on('request', (request) => {
    const module = ports.get(new URL(request.url()).port)
    if (module && request.resourceType() === 'document') docs.push(module)
  })
  const clearOver = async () => {
    for (let tries = 0; tries < 8 && (await page.locator('[role="dialog"], [role="menu"]').count()); tries += 1) {
      const myself = page.locator('[role="dialog"] button', { hasText: 'do it myself' })
      if (await myself.count()) await myself.first().click()
      else await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
    }
  }
  /* The row of a top-level space in the space picker, opened. */
  const rowOf = async (name) => {
    await clearOver()
    await openAllSpaces(page, CEILING)
    const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
    if (await up.count()) await up.click()
    const row = page.locator(`[data-space-picker] [data-space-row="${SPACES[name].slug}"] button`, { hasText: name }).first()
    await row.waitFor({ state: 'visible', timeout: CEILING })
    return row
  }
  const kept = []
  try {
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('[data-frame] iframe', { state: 'attached', timeout: 30000 })
    /* Every space visited once, so every page is loaded and greeted; then back on Methods. */
    for (const name of ['Results', 'Review', 'Methods']) {
      await (await rowOf(name)).click()
      await untilHere(page, name, CEILING)
      await page.waitForTimeout(2500)
    }
    let from = 'Methods'
    for (const to of STEPS) {
      const row = await rowOf(to)
      await armPages(page)
      await page.evaluate(ARM)
      docs = []
      const stopTrace = await traceSwitch(browser, page)
      await row.click()
      await page.waitForTimeout(WATCH_MS)
      const traced = await stopTrace()
      const read = await page.evaluate(READ)
      const pages = await readPages(page)
      const was = ON[SPACES[from].kehikko]
      const now = ON[SPACES[to].kehikko]
      const one = { browser: kind, switch: `${from} → ${to}`, ...counted({ from: was, to: now, read, pages, docs, traced }) }
      rows.push(one)
      kept.push(one)
      say(`${kind} ${one.switch}: ${said(one)}`)
      if (CHECK) {
        const fresh = now.filter((id) => !was.includes(id)).length
        const gone = was.filter((id) => !now.includes(id)).length
        if (one.reloads) failures.push(`${kind} ${one.switch}: pages on both reloaded: ${one.reloaded.join(', ')}`)
        if (one.remounted) failures.push(`${kind} ${one.switch}: ${one.remounted} of ${one.both} containers on both were mounted again`)
        if (one.mounted !== fresh) failures.push(`${kind} ${one.switch}: ${one.mounted} containers mounted, ${fresh} came`)
        if (one.unmounted !== gone) failures.push(`${kind} ${one.switch}: ${one.unmounted} containers unmounted, ${gone} went`)
        if (one.dimmest < DIM_MOST) failures.push(`${kind} ${one.switch}: a page on both was faded to ${one.dimmest}`)
      }
      from = to
    }
  } catch (error) {
    failures.push(`${kind}: the drive stopped: ${String(error.message).split('\n')[0]}`)
  }
  const medians = {}
  for (const reading of ['shownMs', 'settledMs', 'layoutMs', 'paintMs', 'blankMostMs', 'remounted', 'reloads']) medians[reading] = median(kept.map((one) => one[reading]))
  say(`${kind} median of ${kept.length} space switches: ${JSON.stringify(medians)}`)
  if (CHECK) {
    for (const budget of BUDGET.budgets) {
      if (budget.engine !== kind || (budget.reducedMotion ?? false) !== REDUCED) continue
      const value = medians[budget.reading]
      if (value === null || value === undefined) continue
      if (value > budget.max) failures.push(`${kind}: ${budget.reading} ${value} is over its budget of ${budget.max} (${budget.name})`)
    }
  }
  await context.close()
  await browser.close()
}

stop()
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(rows, null, 2))
if (failures.length) {
  say('\nFAILED')
  for (const line of failures) say(`  ${line}`)
  process.exit(1)
}
say(`\nspace switches read on ${BROWSERS.join(', ')}${REDUCED ? ', reduced motion' : ''}${CHECK ? ': every check held' : ''}`)
process.exit(0)
