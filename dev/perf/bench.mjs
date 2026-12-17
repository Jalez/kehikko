/*
 * The performance benchmark: how long Kehikot makes a person wait, measured on a scratch host with a
 * realistic set of real modules, repeatably, with the median and spread of every number.
 *
 *     node dev/perf/bench.mjs                       # everything, Chromium and WebKit, 5 runs each
 *     RUNS=7 ENGINES=chromium node dev/perf/bench.mjs
 *     ENGINES=none node dev/perf/bench.mjs          # no browser: host, modules and bundles only
 *     OUT=/tmp/perf node dev/perf/bench.mjs         # where results.json and summary.md go
 *
 * Browsers start only on bee (CLAUDE.md "Browser tests run on bee"): run it there with
 * `dev/perf/bee-perf.sh <ref>`. The same numbers in the app's own engine, WKWebView, come from the
 * `perf-wkwebview` job in `.github/workflows/perf.yml` (`dev/perf/wk/perf.swift`). Without a browser
 * (`ENGINES=none`) it is safe anywhere; put a heavy run through the queue.
 *
 * ## What it builds
 *
 * Everything in one temporary folder; every `KEHIKOT_*` location and `HOME` in it, so nothing of the
 * person's machine is read or written, and every process is stopped by its pid (`stopInside`). The
 * host is the desktop app's own compiled host (`bun run build:sidecar`, or `SIDECAR=<path>`), which
 * serves its built page itself — the page the app shows, not Vite's development page. The modules
 * (`MODULES`) are installed by the host's own install (`POST /host/official/install`): cloned at their
 * newest release, `bun install --frozen-lockfile`, built where they build. Two projects: project-a
 * with two spaces and two kehikot ("Bench" with every module, "Small" with three), project-b with one.
 * A stand-in reads the host's record of traffic, as the Monitor does.
 *
 * ## What it measures, each of `RUNS` times per engine
 *
 *   - cold start: the host process started with no module running, the page loaded as soon as the
 *     host answers (as the desktop app's waiting room does). First paint, first contentful paint, LCP,
 *     the canvas shown (first container drawn, every container drawn) and, per module, the timeline:
 *     the host started it, its port listened (probed by TCP here, every 25 ms), the host saw it answer
 *     its manifest, and the page was greeted by its frame. All in ms since the host process started.
 *   - warm start: the page reloaded with the host and every module running.
 *   - switching kehikko (Bench → Small → Bench), project (a → b → a) and space (Methods → Results →
 *     Methods): press to the moment the new place is drawn and every frame it shows is greeted.
 *   - opening the main menus: press to the menu drawn, for each of the bar's menus.
 *   - typing in a module: 20 keys into the first text field a module page has; input to next frame.
 *   - idle (`IDLE_MS`, after `SETTLE_MS`): CPU and memory of the host, each module and the browser;
 *     every request the page started, every request any frame started, and the host's record of traffic.
 *   - long tasks over 50 ms and frame gaps over 50 ms on the page during each phase.
 *   - bundle sizes: the host page's assets (raw, gzip, brotli), the sidecar, each module's built page.
 *   - module start anatomy (`ANATOMY=0` skips): each module's own `run.sh` started alone, the host
 *     stopped, `RUNS` times: until its port listens, its manifest answers, its page answers. Against
 *     the cold start's timeline this separates the module's own start from contention and from the host.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { cpus, loadavg, tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { brotliCompressSync, gzipSync } from 'node:zlib'

import { fixtureEpic, freePort, HOST, owns, scratch, stopInside } from '../scratch-host.mjs'
import { split } from './firstLoad.mjs'
import { sample, usage } from './procs.mjs'
import { loopHolds, said, summarise, summary } from './stats.mjs'

/* WKWebView's WebKit processes are launchd's children, not the driver's: found by name (CI only). */
const WEBKIT_SERVICES = /com\.apple\.WebKit\./

const RUNS = Number(process.env.RUNS ?? 5)
const ENGINES = (process.env.ENGINES ?? 'chromium,webkit').split(',').filter((one) => one && one !== 'none')
const IDLE_MS = Number(process.env.IDLE_MS ?? 30_000)
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 5_000)
const READY_MS = Number(process.env.READY_MS ?? 90_000)
/** `ENGINES=http`: how long the host and its modules are left alone after each cold start (`idleHttp`); 0 skips it. */
const IDLE_HTTP_MS = Number(process.env.IDLE_HTTP_MS ?? 20_000)
/**
 * The idle windows (`idleHttp`, `hostOnly`) begin no sooner than this long after the host started: before that, what
 * wakes is mostly the start's garbage-collection tail (a module wakes ~186 times a minute 7–27 s after its start, ~12
 * at 60–100 s), not what it costs at rest.
 */
const IDLE_AFTER_MS = Number(process.env.IDLE_AFTER_MS ?? 60_000)
/** How long after the bench's own last request the host is left before a window begins: past `STALL_ARMED_MS` (5 s). */
const OWN_READ_MS = 6_000
/** Sleep until `IDLE_AFTER_MS` after `t0`, and at least `SETTLE_MS`. */
const untilRest = (t0) => sleep(Math.max(SETTLE_MS, t0 + IDLE_AFTER_MS - Date.now()))
const ANATOMY = process.env.ANATOMY !== '0'
const BUN = process.env.BUN ?? 'bun'
/* Eleven: three agent modules (Claude's and Codex's bundles are macOS-only, so Linux gets one), Queue, References and Map, and what a working kehikko holds beside them. */
export const MODULES = (
  process.env.MODULES ??
  'kehikot.claude,kehikot.codex,kehikot.opencode,kehikot.queue,kehikot.references,kehikot.map,kehikot.journeys,kehikot.notes,kehikot.source,kehikot.explorer,kehikot.monitor'
).split(',')
const SMALL = ['kehikot.references', 'kehikot.notes', 'kehikot.map'].filter((id) => MODULES.includes(id))
const OTHER = ['kehikot.journeys', 'kehikot.explorer', 'kehikot.source'].filter((id) => MODULES.includes(id))
const MANIFEST = '/.well-known/kehikot-module.json'
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const log = (line) => console.log(`perf: ${line}`)

const ROOT = owns(realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-perf-'))))
const OUT = process.env.OUT ?? join(ROOT, 'out')
mkdirSync(OUT, { recursive: true })
const at = (path) => join(ROOT, path)
for (const dir of ['home', 'project-a', 'project-b', 'modules', 'versions', 'installed', 'logs', 'claude']) mkdirSync(at(dir), { recursive: true })
writeFileSync(at('project-a/README.md'), 'a\n')
writeFileSync(at('project-b/README.md'), 'b\n')
const INSTALLS = at('installed')

/* ---------- the host ---------- */

const API = await freePort()
const ORIGIN = `http://127.0.0.1:${API}`
const ORIGINS = [ORIGIN, `http://localhost:${API}`]
Object.assign(scratch, { api: API, page: API, root: ROOT })
const inherited = { ...process.env }
for (const key of ['PORT', 'HOST_PORT', 'KEHIKOT_ORIGIN', 'KEHIKOT_ORIGINS', 'KEHIKOT_HOST', 'KEHIKKO_RESTART_FILE', 'KEHIKKO_PORT', 'KEHIKKO_API_PORT', 'KEHIKKO_HOST_DIR']) delete inherited[key]
const ENV = {
  ...inherited,
  KEHIKOT_ORIGIN: ORIGINS.join(' '),
  KEHIKOT_ORIGINS: ORIGINS.join(' '),
  KEHIKOT_HOST: ORIGIN,
  HOME: at('home'),
  PORT: String(API),
  HOST_PORT: String(API),
  CLAUDE_CONFIG: at('home/.claude.json'),
  CLAUDE_CONFIG_DIR: at('claude'),
  KEHIKOT_FRAME_DB: at('frame.sqlite'),
  KEHIKOT_MODULES_DIR: at('modules'),
  KEHIKOT_VERSIONS_DIR: at('versions'),
  KEHIKOT_INSTALLS_DIR: INSTALLS,
  KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
  KEHIKOT_LOGS_DIR: at('logs'),
  /* The list this checkout was built with: what is measured is this commit's. */
  KEHIKOT_OFFICIAL_LIST: 'off',
  KEHIKOT_SEED_PROJECT: at('project-a'),
  KEHIKKO_RESTART_FILE: at('restart'),
  KEHIKOT_ONBOARDING: 'off',
  /* The repositories are public: read over https, with no key (the protocol is a `git+ssh` dependency). */
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'url.https://github.com/.insteadOf',
  GIT_CONFIG_VALUE_0: 'git@github.com:',
  GIT_CONFIG_KEY_1: 'url.https://github.com/.insteadOf',
  GIT_CONFIG_VALUE_1: 'ssh://git@github.com/',
}
const PAGE_HEADERS = { 'content-type': 'application/json', origin: ORIGIN, 'sec-fetch-site': 'same-origin' }
const get = async (path) => (await fetch(`${ORIGIN}${path}`, { headers: PAGE_HEADERS })).json()
async function send(method, path, body) {
  const response = await fetch(`${ORIGIN}${path}`, { method, headers: PAGE_HEADERS, body: JSON.stringify(body) })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`)
  return text ? JSON.parse(text) : null
}

/** The compiled host: `SIDECAR`, or built here once (and timed: it is the desktop app's build). */
function sidecar(bundles) {
  if (process.env.SIDECAR) return process.env.SIDECAR
  const out = at('kehikko-host')
  const began = Date.now()
  execFileSync(BUN, ['dev/build-sidecar.ts', '--out', out], { cwd: HOST, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env } })
  bundles.sidecarBuildMs = Date.now() - began
  return out
}

let host = null
let HOST_BIN = null
let hostRuns = 0
/** Start the host process; `t0` is when it was spawned, every cold time is counted from it. */
function startHost() {
  hostRuns += 1
  const out = createLog(`host-${hostRuns}.log`)
  const t0 = Date.now()
  const child = spawn(HOST_BIN, [], { cwd: ROOT, env: ENV, stdio: ['ignore', out, out] })
  host = { child, t0, pid: child.pid }
  return host
}
const createLog = (name) => execOpen(at(`logs-bench-${name}`))
const execOpen = (file) => openSync(file, 'a')

/** Until the host answers `/host/health`, asked every 25 ms; the time it first did. */
async function untilHealthy(limit = 60_000) {
  const until = Date.now() + limit
  while (Date.now() < until) {
    if (host.child.exitCode !== null) throw new Error(`the host ended (${host.child.exitCode}) before it answered; see ${ROOT}`)
    try {
      if ((await fetch(`${ORIGIN}/host/health`)).ok) return Date.now()
    } catch {}
    await sleep(25)
  }
  throw new Error('the host did not answer in time')
}

/** Every process with its working folder in an installed copy. */
function moduleProcesses() {
  const now = sample({ host: host?.pid ?? 0, installs: INSTALLS })
  return Object.values(now.modules).flatMap((one) => one.pids)
}

/** Stop the host (it stops what it started) and anything still running in an installed copy. */
async function stopHost() {
  if (host && host.child.exitCode === null) {
    host.child.kill('SIGTERM')
    const until = Date.now() + 15_000
    while (host.child.exitCode === null && host.child.signalCode === null && Date.now() < until) await sleep(50)
    if (host.child.exitCode === null && host.child.signalCode === null) host.child.kill('SIGKILL')
  }
  host = null
  for (let tries = 0; tries < 40 && moduleProcesses().length; tries += 1) {
    stopInside([INSTALLS])
    await sleep(250)
  }
  for (const pid of moduleProcesses()) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

/** The stand-in that reads the host's record of traffic, as the Monitor does (`STANDIN_TRAFFIC`). */
let TRAFFIC = 0
let TRAFFIC_PID = 0
async function trafficReader() {
  TRAFFIC = await freePort()
  const out = execOpen(at('logs-bench-traffic.log'))
  mkdirSync(at('traffic'), { recursive: true })
  TRAFFIC_PID = spawn(BUN, [join(HOST, 'test/fixtures/standin/server.ts'), 'kehikot.gamma', 'Traffic', String(TRAFFIC), ORIGINS.join(' ')], {
    cwd: owns(at('traffic')),
    env: { ...ENV, STANDIN_TRAFFIC: ORIGIN },
    stdio: ['ignore', out, out],
    detached: false,
  }).pid
  writeFileSync(at('modules/kehikot.gamma.json'), JSON.stringify({ url: `http://127.0.0.1:${TRAFFIC}`, keep: true }))
}
let trafficSince = 0
/** Every row of the record since the last read. */
async function trafficRows() {
  const rows = []
  for (;;) {
    let got
    try {
      got = await (await fetch(`http://127.0.0.1:${TRAFFIC}/traffic?since=${trafficSince}`)).json()
    } catch {
      return rows
    }
    if (!got?.ok) return rows
    rows.push(...got.data.calls)
    trafficSince = got.data.calls.length ? got.data.calls.at(-1).seq : got.data.newest
    if (got.data.calls.length < 5000) return rows
  }
}

/* ---------- setting it up ---------- */

async function install(results) {
  const began = Date.now()
  for (const id of MODULES) await send('POST', '/host/official/install', { module: id }).catch((error) => log(`install ${id}: ${error.message}`))
  const done = {}
  const until = Date.now() + 20 * 60_000
  while (Date.now() < until) {
    const { modules } = await get('/host/official')
    for (const one of modules.filter((each) => MODULES.includes(each.id))) {
      if (done[one.id]) continue
      if (one.installed) done[one.id] = { ms: Date.now() - began }
      else if (one.install?.state === 'failed') done[one.id] = { failed: one.install.why }
    }
    if (MODULES.every((id) => done[id])) break
    await sleep(1000)
  }
  results.install = { totalMs: Date.now() - began, modules: done }
  const failed = Object.entries(done).filter(([, one]) => one.failed)
  for (const [id, one] of failed) log(`${id} did not install: ${one.failed}`)
  return MODULES.filter((id) => done[id] && !done[id].failed)
}

const grid = (ids, columns = 3, w = 8, h = 20) => ids.map((id, n) => ({ i: id, x: (n % columns) * w, y: Math.floor(n / columns) * h, w, h }))

let PLACE = null
async function place() {
  if (!PLACE) return
  for (const space of ['', 'methods', 'results']) await send('POST', '/host/space-kehikot', { project: PLACE.a, space, kehikko: PLACE.key }).catch(() => null)
  await send('PATCH', '/host/subject', { project: PLACE.a, epic: 'methods' }).catch(() => null)
}

async function arrange(ids) {
  const first = await get('/host/canvases')
  const a = first.projects.find((one) => one.path === at('project-a'))?.id ?? first.projects[0].id
  const b = (await send('POST', '/host/projects', { path: at('project-b') })).project.id
  await fixtureEpic(at('project-a'), 'methods', 'Methods')
  await fixtureEpic(at('project-a'), 'results', 'Results')
  const listed = await get('/host/canvases')
  const ofA = listed.canvases.filter((one) => one.project === a)
  const bench = ofA[0]
  await send('PATCH', `/host/canvases/${bench.id}`, { name: 'Bench', placements: grid(ids) })
  for (const extra of ofA.slice(1)) await send('PATCH', `/host/canvases/${extra.id}`, { name: `Spare ${extra.id}`, placements: [] })
  await send('POST', '/host/canvases', { name: 'Small', project: a, placements: grid(SMALL.filter((id) => ids.includes(id))) })
  const again = await get('/host/canvases')
  const ofB = again.canvases.filter((one) => one.project === b)
  const otherPlaced = grid(OTHER.filter((id) => ids.includes(id)))
  if (ofB.length) await send('PATCH', `/host/canvases/${ofB[0].id}`, { name: 'Other', placements: otherPlaced })
  else await send('POST', '/host/canvases', { name: 'Other', project: b, placements: otherPlaced })
  const key = (await get('/host/canvases')).canvases.find((one) => one.id === bench.id)?.key
  for (const space of ['', 'methods', 'results']) await send('POST', '/host/space-kehikot', { project: a, space, kehikko: key }).catch((error) => log(`space kehikko ${space}: ${error.message}`))
  PLACE = { a, key }
  await place()
  return { a, b }
}

/** Each installed module's registered port, for the TCP probe. */
function registeredPorts(ids) {
  const ports = {}
  for (const id of ids) {
    try {
      const said = JSON.parse(readFileSync(at(`modules/${id}.json`), 'utf8'))
      ports[id] = Number(new URL(said.url).port)
    } catch {}
  }
  return ports
}

/** Watch each port by TCP every 25 ms from `t0`; `listened[id]` is when it first took a connection. */
function probePorts(ports, t0, ids = null) {
  const listened = {}
  let stopped = false
  const one = (id, port) =>
    new Promise((done) => {
      const socket = connect({ host: '127.0.0.1', port })
      socket.once('connect', () => {
        socket.destroy()
        done(true)
      })
      socket.once('error', () => done(false))
    })
  const loop = async (id, port) => {
    while (!stopped && listened[id] === undefined && ports[id] === port) {
      if (await one(id, port)) listened[id] = Date.now() - t0
      else await sleep(25)
    }
  }
  for (const [id, port] of Object.entries(ports)) void loop(id, port)
  /* A module that takes any port (protocol 2.65.0) registers where it went: read again while probing. */
  if (ids) {
    const reread = async () => {
      while (!stopped) {
        const now = registeredPorts(ids)
        for (const [id, port] of Object.entries(now)) if (port !== ports[id] && listened[id] === undefined) {
          ports[id] = port
          void loop(id, port)
        }
        await sleep(50)
      }
    }
    void reread()
  }
  return { listened, stop: () => (stopped = true) }
}

/* ---------- the page ---------- */

const COLLECTOR = readFileSync(join(HOST, 'dev/perf/collector.js'), 'utf8')

async function openBrowser(engine) {
  if (engine === 'wkwebview') {
    if (!process.env.WK_DRIVER) throw new Error('ENGINES=wkwebview needs WK_DRIVER, the built dev/perf/wk/perf.swift')
    const { openWk } = await import('./wk.mjs')
    return openWk(process.env.WK_DRIVER, join(HOST, 'dev/perf/collector.js'))
  }
  const pw = await import('playwright-core')
  const browser = await pw[engine].launch()
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  await context.addInitScript({ content: COLLECTOR })
  /* GitHub's release notes for What's new are nobody's wait here. */
  await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
  const requests = []
  context.on('request', (request) => {
    const url = new URL(request.url())
    requests.push({ at: Date.now(), method: request.method(), origin: url.origin, path: url.pathname, frame: url.origin !== ORIGIN })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  return { browser, context, page, requests, errors }
}

const perfOf = (page) => page.evaluate(() => {
  const { watching, watch, pause, lastInput, ...rest } = window.__perf
  return JSON.parse(JSON.stringify(rest))
})

/** Until every one of `ids` has greeted the page (or `limit`); what the page saw. */
async function untilGreeted(page, ids, limit = READY_MS) {
  await page
    .waitForFunction((want) => want.every((id) => window.__perf?.greeted?.[id] !== undefined), ids, { timeout: limit, polling: 100 })
    .catch(() => null)
  return perfOf(page)
}

/** Dismiss anything that opens over the page on its own (a dialog asking something). */
async function clearDialogs(page) {
  for (let tries = 0; tries < 4 && (await page.locator('[role="dialog"]').count()); tries += 1) await page.keyboard.press('Escape')
}

/**
 * Press, then the time from the press (the collector's own record of the input event) until the first
 * frame `test` holds. `test` is a function source run in the page.
 */
async function timed(page, name, press, test) {
  await page.evaluate(([mark, source]) => window.__perf.watch(mark, new Function(`return (${source})()`)), [name, test.toString()])
  const before = await page.evaluate(() => performance.now())
  await press()
  const reached = await page
    .waitForFunction((mark) => window.__perf.marks[mark] !== undefined, name, { timeout: 30_000, polling: 50 })
    .then(() => true)
    .catch(() => false)
  const { marks, inputs } = await perfOf(page)
  const pressed = inputs.filter((one) => one.at >= before - 1).map((one) => one.at)[0] ?? before
  /* Met before the press: the test was true already, which says nothing about the press. */
  return reached && marks[name] >= pressed ? marks[name] - pressed : null
}

const greetedAll = (ids) => `() => ${JSON.stringify(ids)}.every((id) => window.__perf.greeted[id] !== undefined)`

async function menus(page) {
  const opened = {}
  const MENUS = ['project', 'space', 'kehikko', 'modules', 'updates', 'settings', 'help']
  for (const name of MENUS) {
    const trigger = page.locator(`[data-tour="${name}"]`).first()
    if (!(await trigger.count())) continue
    const clickable = (await trigger.evaluate((element) => element.tagName === 'BUTTON')) ? trigger : trigger.locator('button').first()
    const ms = await timed(
      page,
      `menu ${name}`,
      () => clickable.click({ timeout: 5000 }).catch(() => null),
      () => !!document.querySelector('[role="menu"],[role="dialog"],[role="listbox"],[data-space-picker]'),
    )
    opened[name] = ms
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[role="menu"],[role="dialog"],[role="listbox"],[data-space-picker]'), null, { timeout: 3000 }).catch(() => page.keyboard.press('Escape'))
    await sleep(300)
  }
  return opened
}

async function pick(page, kind, row, test) {
  const trigger = kind === 'project' ? page.locator('[data-crumb-beside=""]').first() : page.locator(`button[aria-label="switch ${kind}"]`)
  await trigger.click({ timeout: 10_000 })
  const item = page.locator('[role="menuitem"]', { hasText: row }).first()
  await item.waitFor({ timeout: 10_000 })
  /* Timed from the press on the row, not the opening of the menu. */
  return timed(page, `${kind} ${row} ${Math.random()}`, () => item.click({ timeout: 10_000 }), test)
}

async function space(page, slug, title, test) {
  await page.locator('[data-crumb-current]').click({ timeout: 10_000 })
  await page.waitForSelector('[data-space-picker]', { timeout: 10_000 })
  const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
  if (await up.count()) await up.click()
  const row = page.locator(`[data-space-picker] [data-space-row="${slug}"] button`, { hasText: title }).first()
  return timed(page, `space ${slug} ${Math.random()}`, () => row.click({ timeout: 10_000 }), test)
}

async function switches(page, ids) {
  const shows = (list) => `() => document.querySelector('[data-switch]')?.getAttribute('data-switch') !== 'preparing' && ${JSON.stringify(list)}.every((id) => [...document.querySelectorAll('[data-module="' + id + '"]')].some((el) => el.getBoundingClientRect().width > 0)) && ${JSON.stringify(list)}.every((id) => window.__perf.greeted[id] !== undefined)`
  const test = (list, name = null) =>
    new Function(`return () => ${name ? `(document.querySelector('button[aria-label="switch kehikko"]')?.textContent ?? '').includes(${JSON.stringify(name)}) && ` : ''}(${shows(list)})()`)()
  const inProject = (list, name) =>
    new Function(`return () => (document.querySelector('nav[data-place-crumbs]')?.getAttribute('data-project') ?? '').includes(${JSON.stringify(name)}) && (${shows(list)})()`)()
  const out = {}
  const small = SMALL.filter((id) => ids.includes(id))
  const other = OTHER.filter((id) => ids.includes(id))
  out.kehikkoFirst = await pick(page, 'kehikko', 'Small', test(small, 'Small')).catch(() => null)
  out.kehikkoBack = await pick(page, 'kehikko', 'Bench', test(ids, 'Bench')).catch(() => null)
  out.kehikkoAgain = await pick(page, 'kehikko', 'Small', test(small, 'Small')).catch(() => null)
  await pick(page, 'kehikko', 'Bench', test(ids, 'Bench')).catch(() => null)
  out.projectFirst = await pick(page, 'project', 'project-b', inProject(other, 'project-b')).catch(() => null)
  out.projectBack = await pick(page, 'project', 'project-a', inProject(ids, 'project-a')).catch(() => null)
  out.projectAgain = await pick(page, 'project', 'project-b', inProject(other, 'project-b')).catch(() => null)
  await pick(page, 'project', 'project-a', inProject(ids, 'project-a')).catch(() => null)
  const here = (title) => new Function(`return () => document.querySelector('[data-crumb-current] [data-crumb-name]')?.textContent?.includes(${JSON.stringify(title)}) && (${shows(ids)})()`)()
  out.spaceFirst = await space(page, 'results', 'Results', here('Results')).catch(() => null)
  out.spaceBack = await space(page, 'methods', 'Methods', here('Methods')).catch(() => null)
  await clearDialogs(page)
  return out
}

/** Twenty keys into the first text field of a module's page that takes them. */
async function typing(page) {
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue
    const field = frame.locator('input[type="text"]:visible, input[type="search"]:visible, input:not([type]):visible, textarea:visible, [contenteditable="true"]:visible').first()
    if (!(await field.count().catch(() => 0))) continue
    try {
      await frame.evaluate(`window.__perfInFrame = true; ${COLLECTOR}`)
      await field.click({ timeout: 5000 })
      await frame.evaluate(() => (window.__perf.inputs.length = 0))
      await field.pressSequentially('the quick brown fox', { delay: 60 })
      await sleep(1000)
      const { inputs, events, long } = await frame.evaluate(() => JSON.parse(JSON.stringify({ inputs: window.__perf.inputs, events: window.__perf.events, long: window.__perf.long })))
      const keys = inputs.filter((one) => one.kind === 'keydown').map((one) => one.ms)
      return { module: new URL(frame.url()).port, keys: summary(keys), p98: [...keys].sort((x, y) => x - y)[Math.floor(keys.length * 0.98)] ?? null, events: events.filter((one) => one.name.startsWith('key')).map((one) => one.ms), long: long.length }
    } catch {}
  }
  return null
}

/**
 * Each module page's own load, from inside its frame (Navigation Timing), in ms since the host process
 * started: the frame's document began (`origin`), its HTML arrived, DOMContentLoaded, load, and what it
 * fetched (resource count and bytes). Read from the frame by the driver; frames are another origin.
 */
async function frameTimes(page, t0) {
  const out = {}
  for (const element of await page.$$('[data-frame] iframe')) {
    const id = await element.evaluate((frame) => frame.closest('[data-frame]')?.getAttribute('data-frame'))
    const frame = await element.contentFrame().catch(() => null)
    if (!id || !frame) continue
    const said = await frame
      .evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0]
        const resources = performance.getEntriesByType('resource')
        return {
          origin: performance.timeOrigin,
          responseEnd: nav?.responseEnd ?? null,
          dcl: nav?.domContentLoadedEventEnd ?? null,
          load: nav?.loadEventEnd ?? null,
          resources: resources.length,
          bytes: resources.reduce((sum, one) => sum + (one.transferSize || one.encodedBodySize || 0), 0),
        }
      })
      .catch(() => null)
    if (!said) continue
    const at = (ms) => (ms === null ? null : Math.round(said.origin - t0 + ms))
    out[id] = { begun: at(0), html: at(said.responseEnd), dcl: at(said.dcl), load: at(said.load), resources: said.resources, kb: Math.round(said.bytes / 1024) }
  }
  return out
}

/** Start the V8 profiler on a CDP session; the answer stops it and says the busiest functions by self time. */
async function startProfile(session) {
  await session.send('Profiler.enable')
  await session.send('Profiler.setSamplingInterval', { interval: 500 })
  await session.send('Profiler.start')
  return async () => {
    const { profile } = await session.send('Profiler.stop')
    const byNode = new Map(profile.nodes.map((node) => [node.id, node]))
    const parent = new Map()
    for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id)
    const self = new Map()
    const stacks = new Map()
    const step = (profile.endTime - profile.startTime) / Math.max(1, profile.samples.length) / 1000
    for (const id of profile.samples) {
      const node = byNode.get(id)
      const name = `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber}`
      if (/^\((idle|program|garbage collector)\)/.test(name)) continue
      self.set(name, (self.get(name) ?? 0) + step)
      /* Who it was called from, three frames up: what started the work. */
      const up = []
      for (let at = parent.get(id); at && up.length < 6; at = parent.get(at)) {
        const frame = byNode.get(at).callFrame
        if (frame.functionName) up.push(`${frame.functionName}:${frame.lineNumber}`)
      }
      const root = up.slice(-3).join(' < ')
      stacks.set(root, (stacks.get(root) ?? 0) + step)
    }
    const total = [...self.values()].reduce((sum, t) => sum + t, 0)
    return {
      busyMs: Math.round(total),
      top: [...self].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, t]) => `${Math.round(t)} ms ${name}`),
      from: [...stacks].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, t]) => `${Math.round(t)} ms ${name}`),
    }
  }
}

/**
 * Where the page and each module's frame spend their CPU at idle (`PROFILE_IDLE=1`, Chromium only): the V8
 * profiler on each target for `ms`, then the busiest functions by self time, and each target's total.
 */
async function idleProfile(page, ms) {
  const targets = []
  for (const frame of page.frames()) {
    try {
      const session = await page.context().newCDPSession(frame)
      await session.send('Profiler.enable')
      await session.send('Profiler.setSamplingInterval', { interval: 1000 })
      await session.send('Profiler.start')
      targets.push({ frame, session, key: frame === page.mainFrame() ? 'page' : new URL(frame.url()).port })
    } catch {}
  }
  await sleep(ms)
  const out = {}
  for (const { session, key } of targets) {
    try {
      const { profile } = await session.send('Profiler.stop')
      const byNode = new Map(profile.nodes.map((node) => [node.id, node]))
      const self = new Map()
      const step = (profile.endTime - profile.startTime) / Math.max(1, profile.samples.length)
      for (const id of profile.samples) {
        const node = byNode.get(id)
        const name = `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber}`
        self.set(name, (self.get(name) ?? 0) + step / 1000)
      }
      const busy = [...self].filter(([name]) => !name.startsWith('(idle)') && !name.startsWith('(program)') && !name.startsWith('(garbage'))
      const total = busy.reduce((sum, [, t]) => sum + t, 0)
      out[key] = { busyMs: Math.round(total), top: busy.sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, t]) => `${Math.round(t)} ms ${name}`) }
    } catch {}
  }
  return out
}

/** Running animations (CSS animations and transitions, Web Animations) in the page and each frame, by where they run. */
async function animationsNow(page) {
  const out = {}
  const read = () =>
    document.getAnimations().filter((one) => one.playState === 'running').map((one) => {
      const target = one.effect?.target
      const where = target ? `${target.tagName?.toLowerCase() ?? ''}${target.getAttribute?.('data-slot') ? `[${target.getAttribute('data-slot')}]` : ''}${target.className && typeof target.className === 'string' ? `.${target.className.split(' ').slice(0, 2).join('.')}` : ''}` : ''
      return `${one.animationName ?? one.transitionProperty ?? one.constructor.name} on ${where}`
    })
  for (const frame of page.frames()) {
    const key = frame === page.mainFrame() ? 'page' : await frame.evaluate(() => location.port).catch(() => 'frame')
    const said = await frame.evaluate(read).catch(() => [])
    if (said.length) out[key] = said.slice(0, 8)
  }
  return out
}

/** What the page's main thread blocked for, from `from` on (ms of the page's clock). */
function blocking(perf, from = 0, to = Infinity) {
  const long = perf.long.filter((one) => one.at >= from && one.at <= to)
  const gaps = perf.gaps.filter((one) => one.at >= from && one.at <= to)
  return {
    longTasks: long.length,
    longTaskMs: long.reduce((sum, one) => sum + one.ms, 0),
    longestTask: long.reduce((most, one) => Math.max(most, one.ms), 0),
    tbt: long.reduce((sum, one) => sum + Math.max(0, one.ms - 50), 0),
    frameGaps: gaps.length,
    longestGap: gaps.reduce((most, one) => Math.max(most, one.ms), 0),
  }
}

/* `INJECT_CSS`: a stylesheet put on the page before the interactions, to price one cause at a time. */
const INJECT_CSS = process.env.INJECT_CSS ?? (process.env.INJECT_CSS_B64 ? Buffer.from(process.env.INJECT_CSS_B64, 'base64').toString('utf8') : '')

/* `INJECT_JS_B64`: an expression run on the page before the interactions (its value is kept as `injected`). */
const INJECT_JS = process.env.INJECT_JS_B64 ? Buffer.from(process.env.INJECT_JS_B64, 'base64').toString('utf8') : ''

async function interactions(page, ids, run, idlePerf) {
  await clearDialogs(page)
  if (INJECT_CSS) await page.addStyleTag({ content: INJECT_CSS })
  if (INJECT_JS) run.injected = await page.evaluate(INJECT_JS)
  const fromMenus = (await perfOf(page)).long.length
  run.menus = await menus(page)
  /* The same menus pressed by script, as WKWebView's are: what compares the three engines. */
  run.menusScripted = await wkMenus(page)
  run.switch = await switches(page, ids)
  run.typing = await typing(page)
  const interacted = await perfOf(page)
  /* Each press: to the frame drawn after it, and how much of that the page's handlers took and the frame's start. */
  run.inputsDetail = interacted.inputs.map(({ label, ms, handlers, toFrame }) => ({ label, ms, handlers, toFrame }))
  const part = (key) => summary(interacted.inputs.map((one) => one[key]))
  run.inputParts = { handlers: part('handlers'), toFrame: part('toFrame'), total: part('ms') }
  run.interactions = { ...blocking({ long: interacted.long.slice(fromMenus), gaps: interacted.gaps }, idlePerf.gaps.at(-1)?.at ?? 0), inputs: summary(interacted.inputs.map((one) => one.ms)), eventTiming: summary(interacted.events.map((one) => one.ms)), inp: interacted.events.length ? Math.max(...interacted.events.map((one) => one.ms)) : null }
}

/**
 * The bar's menus opened in WKWebView, which the driver cannot press: the press is dispatched by script on the
 * trigger (pointer down, mouse down, pointer up, mouse up, click, as a pointer makes them), and timed from just
 * before it to the first frame a menu is drawn in; Escape closes it. Each press is its own evaluation.
 */
async function wkMenus(page) {
  const opened = {}
  for (const name of ['project', 'space', 'kehikko', 'modules', 'updates', 'settings', 'help']) {
    opened[name] = await page
      .evaluate(
        `(async () => {
          const host = document.querySelector('[data-tour="${name}"]')
          if (!host) return null
          const trigger = host.tagName === 'BUTTON' ? host : host.querySelector('button')
          if (!trigger) return null
          const open = () => !!document.querySelector('[role="menu"],[role="dialog"],[role="listbox"],[data-space-picker]')
          for (let tries = 0; tries < 20 && open(); tries += 1) {
            ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
            await new Promise((done) => setTimeout(done, 100))
          }
          if (open()) return null
          const box = trigger.getBoundingClientRect()
          const at = { bubbles: true, cancelable: true, composed: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, button: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }
          const began = performance.now()
          trigger.dispatchEvent(new PointerEvent('pointerdown', at))
          trigger.dispatchEvent(new MouseEvent('mousedown', at))
          trigger.dispatchEvent(new PointerEvent('pointerup', at))
          trigger.dispatchEvent(new MouseEvent('mouseup', at))
          trigger.dispatchEvent(new MouseEvent('click', at))
          const ms = await new Promise((done) => {
            const until = began + 5000
            const look = () => {
              if (open()) return done(performance.now() - began)
              if (performance.now() > until) return done(null)
              requestAnimationFrame(look)
            }
            requestAnimationFrame(look)
          })
          /* Closed before the next: Escape where focus is, then on the document, until nothing is open (2 s at most). */
          for (let tries = 0; tries < 20 && open(); tries += 1) {
            ;(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
            await new Promise((done) => setTimeout(done, 100))
          }
          await new Promise((done) => setTimeout(done, 300))
          return ms === null ? null : Math.round(ms)
        })()`,
      )
      .catch(() => null)
  }
  return opened
}

/** One cold start, then warm, switching, menus, typing and idle, in one browser. */
async function oneRun(engine, ids, ports, n) {
  const { browser, page, requests, errors } = await openBrowser(engine)
  /* The machine's load when the run began: a shared machine (bee) slows everything, and such a run is not comparable. */
  const run = { engine, n, load: loadavg()[0] }
  try {
    const { t0 } = startHost()
    trafficSince = 0
    const probe = probePorts({ ...ports }, t0, ids)
    const healthy = await untilHealthy()
    /* Every run opens where the first did: project-a, Methods, on Bench (a run leaves it elsewhere). */
    await place()
    const navigated = Date.now()
    await page.goto(`${ORIGIN}/`, { waitUntil: 'commit' })
    await page.evaluate((count) => (window.__perf.expect = count), ids.length)
    const perf = await untilGreeted(page, ids)
    await sleep(1500)
    probe.stop()
    const steps = (await get('/host/startup')).steps
    const mark = (step) => steps.find((one) => one.step === step)?.at ?? null
    const page0 = perf.origin - t0
    const pageAt = (ms) => (ms === undefined || ms === null ? null : Math.round(page0 + ms))
    run.cold = {
      hostListening: mark('listening'),
      hostHealthy: healthy - t0,
      pageRequested: navigated - t0,
      firstPaint: pageAt(perf.paint['first-paint']),
      fcp: pageAt(perf.paint['first-contentful-paint']),
      lcp: pageAt(perf.paint.lcp),
      canvasFirst: pageAt(perf.canvas.first),
      canvasAll: pageAt(perf.canvas.all),
      allGreeted: ids.every((id) => perf.greeted[id] !== undefined) ? pageAt(Math.max(...ids.map((id) => perf.greeted[id]))) : null,
      openKehikkoUp: mark('open kehikko up'),
      ...blocking(perf),
    }
    run.timeline = Object.fromEntries(
      ids.map((id) => [
        id,
        {
          started: mark(`started ${id}`),
          listened: probe.listened[id] ?? null,
          answered: mark(`answered ${id}`),
          greeted: pageAt(perf.greeted[id]),
        },
      ]),
    )
    run.hostSteps = steps
    /* What the host called and was called during the start, by where and why (the record of traffic). */
    const coldRows = await trafficRows()
    run.coldTraffic = {}
    for (const row of coldRows) {
      const key = `${row.side} ${row.host ?? ''}${String(row.path ?? '').split('?')[0]} — ${row.reason ?? 'no reason given'}`
      run.coldTraffic[key] = (run.coldTraffic[key] ?? 0) + 1
    }
    if (engine !== 'wkwebview') run.frames = await frameTimes(page, t0)
    run.coldRequests = requests.filter((one) => !one.frame).length
    run.coldFrameRequests = requests.filter((one) => one.frame).length

    /* Idle: settled, then nothing pressed for IDLE_MS. */
    await sleep(SETTLE_MS)
    await page.evaluate(() => window.__perf.pause(true))
    /* What changes on the page at idle: DOM mutations, by the nearest element that says what it is. */
    await page.evaluate(() => {
      const seen = (window.__idleMutations = {})
      const nameOf = (node) => {
        const at = node.nodeType === 1 ? node : node.parentElement
        const near = at?.closest?.('[data-tour],[data-module],[data-frame],[aria-label],[data-slot],[role]')
        if (!near) return at?.tagName?.toLowerCase() ?? '?'
        const key = ['data-tour', 'data-module', 'data-frame', 'aria-label', 'data-slot', 'role'].find((one) => near.hasAttribute(one))
        return `${near.tagName.toLowerCase()}[${key}=${String(near.getAttribute(key)).slice(0, 40)}]`
      }
      window.__idleObserver = new MutationObserver((list) => {
        for (const one of list) {
          const key = `${one.type}${one.attributeName ? ` ${one.attributeName}` : ''} at ${nameOf(one.target)}`
          seen[key] = (seen[key] ?? 0) + 1
        }
      })
      window.__idleObserver.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    }).catch(() => null)
    const cdp = engine === 'chromium' ? await page.context().newCDPSession(page).catch(() => null) : null
    const metricsOf = async () => (cdp ? Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((one) => [one.name, one.value])) : null)
    if (cdp) await cdp.send('Performance.enable').catch(() => null)
    const metricsBefore = await metricsOf().catch(() => null)
    /* PROFILE_IDLE=1 (Chromium): the V8 profiler on the page through the idle window itself. */
    const profiling = cdp && process.env.PROFILE_IDLE === '1' ? await startProfile(cdp).catch(() => null) : null
    await trafficRows()
    const pageBefore = (await perfOf(page)).requests.length
    const requestsBefore = requests.length
    const browserAlso = engine === 'wkwebview' ? WEBKIT_SERVICES : null
    const before = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID], browserAlso })
    await sleep(IDLE_MS)
    const after = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID], browserAlso })
    const traffic = await trafficRows()
    const idlePerf = await perfOf(page)
    const metricsAfter = await metricsOf().catch(() => null)
    if (profiling) run.idleProfile = await profiling().catch(() => null)
    if (metricsBefore && metricsAfter) {
      const per = (key) => Math.round(((metricsAfter[key] - metricsBefore[key]) / IDLE_MS) * 60_000 * 10) / 10
      run.idleRendering = { layoutsPerMin: per('LayoutCount'), styleRecalcsPerMin: per('RecalcStyleCount'), layoutMsPerMin: Math.round(per('LayoutDuration') * 1000), styleMsPerMin: Math.round(per('RecalcStyleDuration') * 1000), scriptMsPerMin: Math.round(per('ScriptDuration') * 1000), taskMsPerMin: Math.round(per('TaskDuration') * 1000) }
    }
    run.idleMutations = await page
      .evaluate(() => {
        window.__idleObserver?.disconnect()
        return Object.fromEntries(Object.entries(window.__idleMutations ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 12))
      })
      .catch(() => null)
    await page.evaluate(() => window.__perf.pause(false))
    const idleRequests = requests.slice(requestsBefore)
    const perMinute = (count) => Math.round((count / IDLE_MS) * 60_000 * 10) / 10
    const countBy = (rows, key) => {
      const counts = {}
      for (const row of rows) counts[key(row)] = (counts[key(row)] ?? 0) + 1
      return Object.fromEntries(Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([k, v]) => [k, perMinute(v)]))
    }
    const used = usage(before, after)
    run.idle = {
      hostCpu: used.host.cpu,
      hostRssMb: used.host.rss,
      browserCpu: used.browser.cpu,
      browserRssMb: used.browser.rss,
      modulesCpu: Object.values(used.modules).reduce((sum, one) => sum + (one.cpu ?? 0), 0),
      modulesRssMb: Object.values(used.modules).reduce((sum, one) => sum + (one.rss ?? 0), 0),
      pageRequestsPerMin: perMinute(idlePerf.requests.length - pageBefore),
      frameRequestsPerMin: perMinute(idleRequests.filter((one) => one.frame).length),
      trafficRowsPerMin: perMinute(traffic.length),
    }
    run.idleModules = used.modules
    run.idleBrowserKinds = used.browserKinds
    /* What keeps painting at idle: the animations running in the page and in each module's frame. */
    if (engine !== 'wkwebview') run.idleAnimations = await animationsNow(page)

    run.idleDetail = {
      page: countBy(idlePerf.requests.slice(pageBefore), (row) => `${row.method} ${row.path}`),
      frames: countBy(idleRequests.filter((one) => one.frame), (row) => `${row.method} ${row.origin}${row.path}`),
      traffic: countBy(traffic, (row) => `${row.side} ${row.by ?? row.caller?.kind ?? '?'} ${row.host ?? ''}${String(row.path ?? '').split('?')[0]} — ${row.reason ?? 'no reason given'}`),
    }

    /* Interactions: Playwright's presses and keys; in WKWebView, the menus pressed by script (`wkMenus`). */
    if (engine !== 'wkwebview') await interactions(page, ids, run, idlePerf)
    else run.menus = await wkMenus(page)

    /* Warm: the page again, everything running. */
    const reloaded = Date.now()
    await page.reload({ waitUntil: 'commit' })
    await page.evaluate((count) => (window.__perf.expect = count), ids.length)
    const warm = await untilGreeted(page, ids, 60_000)
    const w0 = warm.origin - reloaded
    const warmAt = (ms) => (ms === undefined ? null : Math.round(w0 + ms))
    run.warm = {
      fcp: warmAt(warm.paint['first-contentful-paint']),
      lcp: warmAt(warm.paint.lcp),
      canvasFirst: warmAt(warm.canvas.first),
      canvasAll: warmAt(warm.canvas.all),
      allGreeted: ids.every((id) => warm.greeted[id] !== undefined) ? warmAt(Math.max(...ids.map((id) => warm.greeted[id]))) : null,
      ...blocking(warm),
    }
    run.warmGreeted = Object.fromEntries(ids.map((id) => [id, warmAt(warm.greeted[id])]))
    run.errors = errors.slice(0, 20)
  } catch (error) {
    run.failed = String(error?.stack ?? error)
    log(`${engine} run ${n} failed: ${error?.message ?? error}`)
  } finally {
    await browser.close().catch(() => {})
    await stopHost()
  }
  return run
}

/**
 * A cold start with no browser (`ENGINES=http`): the page's own report of what it has open, made over
 * HTTP as `src/App.tsx` makes it (`dev/cold-start.drive.mjs` does the same), and the host's timeline of
 * each module: started, listened, answered. Safe anywhere; what the host waits on, without a page's cost.
 */
async function coldHttp(ids, ports, n) {
  const run = { engine: 'http', n, load: loadavg()[0] }
  try {
    const { t0 } = startHost()
    trafficSince = 0
    const probe = probePorts({ ...ports }, t0, ids)
    await untilHealthy()
    await place()
    const kehikko = (await get('/host/canvases')).canvases.find((one) => one.name === 'Bench')?.id
    const stream = new AbortController()
    void fetch(`${ORIGIN}/host/watch?page=perf&kehikko=${kehikko}`, { headers: PAGE_HEADERS, signal: stream.signal }).then((answer) => answer.body?.pipeTo(new WritableStream())).catch(() => null)
    const asked = Date.now()
    await get('/host/modules')
    await send('POST', '/host/open', { page: 'perf', kehikko })
    const until = Date.now() + READY_MS
    let steps = []
    while (Date.now() < until) {
      steps = (await get('/host/startup')).steps
      if (ids.every((id) => steps.some((one) => one.step === `answered ${id}`))) break
      await sleep(100)
    }
    probe.stop()
    const mark = (step) => steps.find((one) => one.step === step)?.at ?? null
    run.cold = { opened: asked - t0, openKehikkoUp: mark('open kehikko up') }
    run.timeline = Object.fromEntries(ids.map((id) => [id, { started: mark(`started ${id}`), listened: probe.listened[id] ?? null, answered: mark(`answered ${id}`) }]))
    run.hostSteps = steps
    const coldRows = await trafficRows()
    run.coldTraffic = {}
    for (const row of coldRows) {
      const key = `${row.side} ${row.host ?? ''}${String(row.path ?? '').split('?')[0]} — ${row.reason ?? 'no reason given'}`
      run.coldTraffic[key] = (run.coldTraffic[key] ?? 0) + 1
    }
    if (IDLE_HTTP_MS > 0) ({ numbers: run.idle, calls: run.idleDetail, modules: run.idleModules, hostThreads: run.idleHostThreads } = await idleHttp(t0))
    stream.abort()
    run.loopHolds = loopHolds(readFileSync(at(`logs-bench-host-${hostRuns}.log`), 'utf8'))
  } catch (error) {
    run.failed = String(error?.stack ?? error)
  } finally {
    await stopHost()
  }
  return run
}

/**
 * Left alone after a cold start (`ENGINES=http`): the host and the open kehikko's modules up, a page's `/host/watch`
 * stream held open as the page holds it, and, from `IDLE_AFTER_MS` after the host started, nobody doing anything for
 * `IDLE_HTTP_MS`. What that costs: every call in
 * the host's record of traffic a minute (the Traffic stand-in's own reads left out), the CPU of the host and every
 * module, their memory together, and on Linux their wakes a minute. The scoreboard's idle numbers (`scoreboard.json`).
 */
async function idleHttp(t0) {
  await untilRest(t0)
  await trafficRows()
  /* That read is this bench's own, and the host listens for stalls a while after any request (`loopStalls.ts`, 50 ms ticks): not its idle. */
  await sleep(OWN_READ_MS)
  const before = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID] })
  await sleep(IDLE_HTTP_MS)
  const after = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID] })
  const rows = (await trafficRows()).filter((row) => !String(row.path ?? '').startsWith('/traffic') && !String(row.host ?? '').endsWith(`:${TRAFFIC}`))
  const used = usage(before, after)
  const all = [used.host, ...Object.values(used.modules)]
  const total = (key) => (all.some((one) => one[key] === null) ? null : all.reduce((sum, one) => sum + one[key], 0))
  /* WAKE_TRACE=<seconds> (Linux, with sudo and strace): what wakes each thread, traced after the window it would disturb. */
  if (process.env.WAKE_TRACE) {
    const { trace } = await import('./wakeTrace.mjs')
    const pids = { host: after.host.pids[0], ...Object.fromEntries(Object.entries(after.modules).flatMap(([id, one]) => one.pids.map((pid, at) => [at ? `${id}-${at}` : id, pid]))) }
    await trace(pids, Number(process.env.WAKE_TRACE), join(OUT, `wakes-${hostRuns}`)).catch((error) => log(`no wake trace: ${error?.message ?? error}`))
  }
  if (process.env.SOAK) {
    const look = (label) => {
      const now = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID] })
      const mb = (one) => Math.round((one.rss / 1024) * 10) / 10
      const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean)
      const ours = new Set([host.pid])
      for (let grew = true; grew; ) { grew = false; for (const [, pid, ppid] of rows) if (ours.has(Number(ppid)) && !ours.has(Number(pid))) { ours.add(Number(pid)); grew = true } }
      for (const [, pid, , command] of rows) if (ours.has(Number(pid))) console.log('SOAKPID', label, pid, command.slice(0, 90))
      if (process.platform === 'darwin') console.log(execFileSync('top', ['-l', '2', '-s', '60', '-stats', 'pid,mem,idlew,csw,th,command', ...[...ours].flatMap((pid) => ['-pid', String(pid)])], { encoding: 'utf8' }).split('\n').filter((line) => /^\d+\*?[+-]?\s/.test(line.trim()) && ours.has(parseInt(line))).map((line) => 'SOAKTOP ' + label + ' | ' + line.trim()).join('\n'))
      console.log('SOAK', JSON.stringify({ label, host: mb(now.host), ...Object.fromEntries(Object.entries(now.modules).map(([id, one]) => [id, mb(one)])) }))
    }
    const ports = Object.values(registeredPorts(MODULES)).filter(Boolean).map((port) => `http://127.0.0.1:${port}`)
    const urls = [`${ORIGIN}/host/modules`, `${ORIGIN}/host/canvases`, `${ORIGIN}/host/startup`, `${ORIGIN}/`, ...ports.flatMap((url) => [`${url}${MANIFEST}`, `${url}/`])]
    console.log('SOAK urls', urls.length)
    const burst = async () => {
      let next = 0
      let ok = 0
      await Promise.all(Array.from({ length: 16 }, async () => {
        while (next < 12000) {
          const url = urls[next++ % urls.length]
          await fetch(url, { headers: url.startsWith(ORIGIN) ? PAGE_HEADERS : {} }).then(async (answer) => { await answer.arrayBuffer(); if (answer.ok) ok += 1 }).catch(() => {})
        }
      }))
      console.log('SOAK answered ok', ok)
    }
    look('rest')
    await burst()
    look('burst 1')
    await sleep(120_000)
    look('2 min')
    await burst()
    look('burst 2')
    let at = 0
    for (const min of [1, 10, 30]) {
      await sleep((min - at) * 60_000)
      at = min
      look(`${min} min after`)
    }
  }
  const calls = {}
  for (const row of rows) {
    const key = `${row.side} ${String(row.path ?? '').split('?')[0]} — ${row.reason ?? 'no reason given'}`
    calls[key] = (calls[key] ?? 0) + 1
  }
  for (const key of Object.keys(calls)) calls[key] = Math.round((calls[key] / used.wallMs) * 60_000 * 10) / 10
  return {
    numbers: {
      ms: used.wallMs,
      requestsPerMin: (rows.length / used.wallMs) * 60_000,
      allCpu: total('cpu'),
      allRssMb: total('rss'),
      allWakesPerMin: total('wakesPerMin'),
      hostCpu: used.host.cpu,
      hostRssMb: used.host.rss,
      hostWakesPerMin: used.host.wakesPerMin,
      /* The biggest single process (the host, the module host with every Worker in it, or a module of its own). */
      processRssMaxMb: all.some((one) => one.rss === null) ? null : Math.max(...all.map((one) => one.rss)),
      ...(await workerHeaps()),
    },
    calls: { 'the host\'s record': calls },
    modules: used.modules,
    hostThreads: used.host.wakesByThread,
  }
}

/**
 * Each official module's Worker heap, as the module host's watchdog last sampled it (H5): read from a five-second
 * performance recording (`/host/perf/record`, `server/base/perfRecorder.ts`) taken after the idle window, so the window
 * itself is not measured with a recording running. The biggest heap and every heap together; null when no Worker runs.
 */
async function workerHeaps() {
  try {
    const said = await send('POST', '/host/perf/record', { seconds: 5, wait: true })
    if (!said?.dir) return { workerHeapMaxMb: null, workerHeapsMb: null, workers: 0 }
    const summary = JSON.parse(readFileSync(join(said.dir, 'summary.json'), 'utf8'))
    const heaps = (summary.processes ?? []).filter((one) => typeof one.heapMb === 'number').map((one) => one.heapMb)
    if (!heaps.length) return { workerHeapMaxMb: null, workerHeapsMb: null, workers: 0 }
    return { workerHeapMaxMb: Math.max(...heaps), workerHeapsMb: heaps.reduce((sum, one) => sum + one, 0), workers: heaps.length }
  } catch (error) {
    log(`no Worker heaps: ${error?.message ?? error}`)
    return { workerHeapMaxMb: null, workerHeapsMb: null, workers: 0 }
  }
}

/** The host without a page: its own cold start to listening, and its idle cost with nothing open. */
async function hostOnly(n) {
  const { t0 } = startHost()
  const healthy = await untilHealthy()
  await untilRest(t0)
  const before = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID] })
  await sleep(Math.min(IDLE_MS, 15_000))
  const after = sample({ host: host.pid, installs: INSTALLS, exclude: [TRAFFIC_PID] })
  const steps = (await get('/host/startup')).steps
  const used = usage(before, after)
  await stopHost()
  return { n, healthy: healthy - t0, listening: steps.find((one) => one.step === 'listening')?.at ?? null, idleCpu: used.host.cpu, idleRssMb: used.host.rss, idleWakesPerMin: used.host.wakesPerMin, idleWakesByThread: used.host.wakesByThread, steps }
}

/* ---------- a module's own start, alone ---------- */

async function anatomy(ids, ports) {
  const out = {}
  const bare = []
  for (let n = 0; n < RUNS; n += 1) {
    const began = Date.now()
    execFileSync(BUN, ['-e', '0'])
    bare.push(Date.now() - began)
  }
  out.bunStart = summary(bare)
  for (const id of ids) {
    const dir = join(INSTALLS, id)
    const port = ports[id]
    if (!port || !existsSync(join(dir, 'run.sh'))) continue
    const rows = []
    for (let n = 0; n < RUNS; n += 1) {
      const logFile = at(`logs-bench-anatomy-${id}-${n}.log`)
      const fd = execOpen(logFile)
      const t0 = Date.now()
      const child = spawn('./run.sh', [], { cwd: dir, env: { ...ENV, PORT: String(port) }, detached: true, stdio: ['ignore', fd, fd] })
      const probe = probePorts({ [id]: port }, t0)
      let manifest = null
      let pageAt = null
      const until = Date.now() + 60_000
      while (Date.now() < until && (manifest === null || pageAt === null)) {
        if (manifest === null) {
          try {
            if ((await fetch(`http://127.0.0.1:${port}${MANIFEST}`)).ok) manifest = Date.now() - t0
          } catch {}
        }
        if (manifest !== null && pageAt === null) {
          try {
            if ((await fetch(`http://127.0.0.1:${port}/`)).ok) pageAt = Date.now() - t0
          } catch {}
        }
        if (manifest === null) await sleep(25)
      }
      probe.stop()
      const said = readFileSync(logFile, 'utf8')
      rows.push({ listened: probe.listened[id] ?? null, manifest, page: pageAt, built: /serves its built page/.test(said), installed: /bun install|Resolving|Saved lockfile|packages installed/i.test(said) })
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {}
      for (let tries = 0; tries < 40 && moduleProcesses().length; tries += 1) await sleep(100)
      stopInside([dir])
      await sleep(300)
    }
    out[id] = {
      listened: summary(rows.map((one) => one.listened)),
      manifest: summary(rows.map((one) => one.manifest)),
      page: summary(rows.map((one) => one.page)),
      built: rows.every((one) => one.built),
      installsOnStart: rows.some((one) => one.installed),
      runSh: readFileSync(join(dir, 'run.sh'), 'utf8').split('\n').length,
    }
  }
  return out
}

/* ---------- bundles ---------- */

/* `only`: a pattern a file's name matches, or a test of its path relative to `dir`. */
function sizesOf(dir, only = /\.(js|css|html|wasm|woff2?)$/) {
  const files = []
  const kept = typeof only === 'function' ? (path) => only(relative(dir, path)) : (path) => only.test(path)
  const walk = (here) => {
    for (const name of readdirSync(here)) {
      const path = join(here, name)
      const stat = statSync(path)
      if (stat.isDirectory()) walk(path)
      else if (kept(path)) {
        const bytes = readFileSync(path)
        files.push({ file: relative(dir, path), raw: bytes.length, gzip: gzipSync(bytes).length, brotli: brotliCompressSync(bytes).length })
      }
    }
  }
  if (existsSync(dir)) walk(dir)
  files.sort((a, b) => b.raw - a.raw)
  const total = (key) => files.reduce((sum, one) => sum + one[key], 0)
  return { raw: total('raw'), gzip: total('gzip'), brotli: total('brotli'), js: files.filter((one) => one.file.endsWith('.js')).reduce((sum, one) => sum + one.raw, 0), files: files.slice(0, 12) }
}

function bundles(results, ids) {
  const page = at('page-dist')
  const began = Date.now()
  execFileSync(join(HOST, 'node_modules/.bin/vite'), ['build', '--outDir', page, '--emptyOutDir', '--manifest'], { cwd: HOST, stdio: ['ignore', 'ignore', 'inherit'] })
  results.bundles.pageBuildMs = Date.now() - began
  results.bundles.page = sizesOf(page)
  /* What the first load fetches (the entry and its static imports) and what waits for an import() (firstLoad.mjs). */
  const { first, lazy } = split(JSON.parse(readFileSync(join(page, '.vite', 'manifest.json'), 'utf8')))
  results.bundles.page.firstLoad = sizesOf(page, (file) => first.has(file))
  results.bundles.page.lazy = sizesOf(page, (file) => lazy.has(file))
  results.bundles.modules = Object.fromEntries(ids.map((id) => [id, sizesOf(join(INSTALLS, id, 'dist'))]))
  results.bundles.sidecarBytes = statSync(HOST_BIN).size
}

/* ---------- the report ---------- */

function report(results) {
  const ok = (runs) => runs.filter((one) => !one.failed)
  const lines = [`# Kehikot performance — ${results.commit}`, '', `${results.when} · ${results.machine} · ${RUNS} runs per engine · modules: ${results.modules.join(', ')}`, '']
  const kb = (bytes) => `${Math.round(bytes / 1024)} KB`
  lines.push('## Bundles', '', `- host page: ${kb(results.bundles.page.raw)} raw, ${kb(results.bundles.page.gzip)} gzip, ${kb(results.bundles.page.brotli)} brotli (JS ${kb(results.bundles.page.js)})`)
  if (results.bundles.page.firstLoad) lines.push(`  - first load: ${kb(results.bundles.page.firstLoad.gzip)} gzip; lazy chunks: ${kb(results.bundles.page.lazy.gzip)} gzip`)
  for (const file of results.bundles.page.files.slice(0, 6)) lines.push(`  - ${file.file}: ${kb(file.raw)} (${kb(file.gzip)} gzip)`)
  lines.push(`- sidecar binary: ${Math.round(results.bundles.sidecarBytes / 1e6)} MB`)
  for (const [id, one] of Object.entries(results.bundles.modules)) lines.push(`- ${id}: ${one.raw ? `${kb(one.raw)} raw, ${kb(one.gzip)} gzip` : 'no dist/ (runs from source)'}`)
  lines.push('', '## Host alone (no page)', '')
  const alone = summarise(results.hostOnly.map(({ steps, n, ...rest }) => rest))
  for (const [key, stat] of Object.entries(alone)) lines.push(`- ${key}: ${said(stat, key.includes('Cpu') ? '%' : key.includes('Mb') ? 'MB' : 'ms')}`)
  for (const engine of ENGINES) {
    const runs = ok(results.runs.filter((one) => one.engine === engine))
    if (!runs.length) continue
    const all = summarise(runs.map(({ hostSteps, idleDetail, errors, engine: _, n, ...rest }) => rest))
    lines.push('', `## ${engine} (${runs.length} runs)`, '')
    const group = (prefix, title, unit = 'ms') => {
      const keys = Object.keys(all).filter((key) => key.startsWith(prefix))
      if (!keys.length) return
      lines.push(`### ${title}`, '')
      for (const key of keys) lines.push(`- ${key.slice(prefix.length)}: ${said(all[key], typeof unit === 'function' ? unit(key) : unit)}`)
      lines.push('')
    }
    group('cold.', 'Cold start (ms since the host process started)')
    lines.push('### Module timeline, cold (ms since the host process started; median)', '', '| module | started | listened | answered | frame begun | frame load | greeted |', '|---|---|---|---|---|---|---|')
    for (const id of results.modules) {
      const cell = (key) => {
        const stat = all[`timeline.${id}.${key}`]
        return stat?.n ? `${Math.round(stat.median)} (${Math.round(stat.min)}–${Math.round(stat.max)})` : '—'
      }
      const frameCell = (key) => {
        const stat = all[`frames.${id}.${key}`]
        return stat?.n ? `${Math.round(stat.median)} (${Math.round(stat.min)}–${Math.round(stat.max)})` : '—'
      }
      lines.push(`| ${id} | ${cell('started')} | ${cell('listened')} | ${cell('answered')} | ${frameCell('begun')} | ${frameCell('load')} | ${cell('greeted')} |`)
    }
    lines.push('')
    group('warm.', 'Warm start (page reloaded, everything running; ms since the reload)')
    group('switch.', 'Switching (press to drawn and greeted)')
    group('menus.', 'Opening menus (press to drawn)')
    group('typing.', 'Typing in a module')
    group('interactions.', 'During the interactions')
    group('idle.', 'Idle', (key) => (key.includes('Cpu') ? '%' : key.includes('Mb') ? 'MB' : '/min'))
    const idle = runs.at(-1).idleDetail
    if (idle) lines.push('Idle requests of the last run, per minute:', '')
    for (const [where, rows] of Object.entries(idle ?? {})) for (const [key, count] of Object.entries(rows).slice(0, 10)) lines.push(`- ${where}: ${count} × ${key}`)
    lines.push('', 'Each module at idle (last run):', '')
    for (const [id, one] of Object.entries(runs.at(-1).idleModules ?? {})) lines.push(`- ${id}: ${one.cpu?.toFixed(2)} % CPU, ${Math.round(one.rss)} MB, ${one.processes} processes`)
  }
  if (results.anatomy) {
    lines.push('', '## A module started alone (ms since its run.sh was spawned)', '', `bun's own start: ${said(results.anatomy.bunStart)}`, '', '| module | listened | manifest | page | built | installs on start |', '|---|---|---|---|---|---|')
    for (const [id, one] of Object.entries(results.anatomy)) if (id !== 'bunStart') lines.push(`| ${id} | ${said(one.listened)} | ${said(one.manifest)} | ${said(one.page)} | ${one.built ? 'yes' : 'no'} | ${one.installsOnStart ? 'yes' : 'no'} |`)
  }
  if (results.install) {
    lines.push('', `## Install (once): ${Math.round(results.install.totalMs / 1000)} s for ${results.modules.length}`)
  }
  return lines.join('\n')
}

/*
 * A shared machine (bee runs another project's CI) slows everything it runs, WebKit most. `CALM_WAIT_MS`: before
 * each run, wait up to this long for the load average to fall under `CALM` × the cores, and record how long that
 * took. 0 (the default) does not wait; `dev/perf/bee-perf.sh` waits.
 */
const CALM_WAIT_MS = Number(process.env.CALM_WAIT_MS ?? 0)
const CALM = Number(process.env.CALM ?? 0.3)
async function calm() {
  const began = Date.now()
  while (CALM_WAIT_MS > 0 && loadavg()[0] > CALM * cpus().length && Date.now() - began < CALM_WAIT_MS) await sleep(5000)
  return Date.now() - began
}

/* ---------- the run ---------- */

const results = {
  commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: HOST, encoding: 'utf8' }).trim(),
  when: new Date().toISOString(),
  machine: `${process.platform} ${process.arch}, ${execFileSync('node', ['-p', 'require("os").cpus().length + " cores, " + Math.round(require("os").totalmem()/1e9) + " GB"'], { encoding: 'utf8' }).trim()}`,
  engines: ENGINES,
  bundles: {},
  runs: [],
  hostOnly: [],
}
try {
  log(`scratch at ${ROOT}`)
  HOST_BIN = sidecar(results.bundles)
  log(`sidecar ${HOST_BIN}`)
  await trafficReader()
  startHost()
  await untilHealthy()
  log('installing the modules through the host')
  const ids = await install(results)
  results.modules = ids
  await arrange(ids)
  await stopHost()
  const ports = registeredPorts(ids)
  bundles(results, ids)
  for (let n = 1; n <= RUNS; n += 1) {
    log(`host alone, run ${n}`)
    results.hostOnly.push(await hostOnly(n))
  }
  for (const engine of ENGINES) {
    for (let n = 1; n <= RUNS; n += 1) {
      log(`${engine}, run ${n}`)
      const waited = await calm()
      const run = engine === 'http' ? await coldHttp(ids, ports, n) : await oneRun(engine, ids, ports, n)
      results.runs.push({ ...run, calmWaitedMs: waited })
      writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2))
    }
  }
  /* A benchmark whose every run failed measured nothing: say so with its status. */
  if (ENGINES.length && results.runs.every((one) => one.failed)) results.failed = `every run failed; the first: ${results.runs[0]?.failed}`
  if (ANATOMY) {
    log('module start anatomy')
    results.anatomy = await anatomy(ids, ports)
  }
} catch (error) {
  results.failed = String(error?.stack ?? error)
  log(`failed: ${error?.stack ?? error}`)
} finally {
  await stopHost().catch(() => {})
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2))
  try {
    writeFileSync(join(OUT, 'summary.md'), report(results))
  } catch (error) {
    log(`no summary: ${error?.message}`)
  }
  log(`results in ${OUT}`)
}
process.exit(results.failed ? 1 : 0)
