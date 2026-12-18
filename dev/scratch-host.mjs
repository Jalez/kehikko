/*
 * A scratch host for a browser drive: the host's API and Vite on free ports,
 * every `KEHIKOT_*` location and `HOME` in a temporary directory, two
 * projects with two kehikot each (project-a with two epics), and three
 * stand-in modules (`test/fixtures/standin/`). Nothing of the person's
 * machine is read or written, and every process started here is stopped by
 * its pid when the drive ends (`stop`, also on exit).
 *
 *     const page = await bootHost('my-drive')   // the page's URL
 *
 * `KEEP=1` keeps the directory, with every process's log in it.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { LAUNCH_PARAM, launchCode, mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { carryLaunch, cookieFor } from './launched.mjs'

export const HOST = join(dirname(fileURLToPath(import.meta.url)), '..')
const KEEP = process.env.KEEP === '1'
const BUN = process.env.BUN ?? 'bun'

/*
 * Ports, claimed so that two drives started in the same moment — on one machine, in two runs —
 * never share one.
 *
 * Asking the system for a free port (listen on 0, close) and handing it to a child that binds it
 * later leaves a gap, and the system fills it: macOS hands out its ephemeral ports in order, so a
 * second drive probing a moment later is given the port the first was about to use for its page
 * (the API's plus one), and every connection a browser opens takes one from the same range. A
 * scratch host then timed out waiting for a page that another process held.
 *
 * So a port is taken from below every system's ephemeral range (Linux starts at 32768, macOS at
 * 49152), and claimed by creating a file named for it, exclusively, in one directory every drive
 * on this machine shares — whatever its TMPDIR (`KEHIKOT_SCRATCH_PORTS`, or `/tmp/kehikko-scratch-ports`;
 * `dev/bee-browser-tests.sh` keeps it under `~/kehikko-ci/`). The file holds the claiming process's pid; a
 * claim whose process is gone is stale and taken over. A claimed port must also be free to bind.
 * The claims are dropped in `stop`.
 */
const PORTS_DIR = process.env.KEHIKOT_SCRATCH_PORTS ?? '/tmp/kehikko-scratch-ports'
/* Above the app's own module band (`MODULE_PORTS`, 20000–21999) and below every system's temporary
   range: a scratch port never lands where the person's modules are registered. A drive once left a
   module on 20360, the person's Source module's port, and Source could not start. */
const PORTS_FROM = 22000
const PORTS_SPAN = 10000
const claimed = []
const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}
function claim(port) {
  const file = join(PORTS_DIR, String(port))
  for (let tries = 0; tries < 2; tries += 1) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' })
      claimed.push(file)
      return true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const holder = Number(readFileSync(file, 'utf8')) || 0
      if (holder && alive(holder)) return false
      rmSync(file, { force: true })
    }
  }
  return false
}
const portFree = (port) =>
  new Promise((done) => {
    const server = createServer()
    server.unref()
    server.on('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })
/** `count` ports in a row, claimed and free. */
async function claimPorts(count) {
  mkdirSync(PORTS_DIR, { recursive: true })
  for (let tries = 0; tries < 200; tries += 1) {
    const first = PORTS_FROM + Math.floor(Math.random() * (PORTS_SPAN - count))
    const got = []
    for (let port = first; port < first + count; port += 1) {
      if (!claim(port)) break
      got.push(port)
    }
    if (got.length === count) {
      const free = await Promise.all(got.map(portFree))
      if (free.every(Boolean)) return first
    }
    for (const port of got) release(port)
  }
  throw new Error(`no ${count} free ports in a row between ${PORTS_FROM} and ${PORTS_FROM + PORTS_SPAN}`)
}
function release(port) {
  const file = join(PORTS_DIR, String(port))
  const at = claimed.indexOf(file)
  if (at >= 0) claimed.splice(at, 1)
  rmSync(file, { force: true })
}
/** One port, claimed as the host's are: for a module a drive starts itself (`modules` below). */
export const freePort = () => claimPorts(1)
/* The page is the API's port plus one (`server.ts`), so both are claimed together. */
const pairOfPorts = () => claimPorts(2)

let ROOT = ''
const at = (path) => join(ROOT, path)
const children = []
/* Folders a drive made itself, beside the scratch root: what runs inside them is stopped too. */
const owned = new Set()

/**
 * A folder of the drive's own (`mkdtemp`), whose processes `stop` stops with the rest: the modules a
 * scratch host starts run detached, in their own process groups, from folders under it, and outlived
 * every drive until this — eighty of them were found still running, two days on, holding ports.
 */
export function owns(dir) {
  if (dir) owned.add(dir)
  return dir
}

/** Every process whose working folder is inside one of `roots`, by its own pid (and its group). */
export function stopInside(roots) {
  const inside = [...roots].filter(Boolean)
  if (!inside.length) return 0
  let listed = ''
  try {
    listed = execFileSync('lsof', ['-a', '-d', 'cwd', '-Fpn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (error) {
    listed = typeof error?.stdout === 'string' ? error.stdout : ''
  }
  let pid = 0
  let stopped = 0
  for (const line of listed.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1)) || 0
    else if (line.startsWith('n') && pid && pid !== process.pid) {
      const cwd = line.slice(1)
      if (!inside.some((root) => cwd === root || cwd.startsWith(`${root}/`))) continue
      try {
        process.kill(-pid, 'SIGTERM')
      } catch {
        try {
          process.kill(pid, 'SIGTERM')
        } catch {}
      }
      stopped += 1
    }
  }
  return stopped
}

export function stop() {
  for (const child of children) {
    try {
      process.kill(child.pid, 'SIGTERM')
    } catch {}
  }
  children.length = 0
  /* And whatever the scratch host started: modules run detached, from folders under these. */
  stopInside([ROOT, ...owned])
  owned.clear()
  for (const file of claimed.splice(0)) rmSync(file, { force: true })
  if (ROOT && !KEEP) rmSync(ROOT, { recursive: true, force: true })
  else if (ROOT) console.log(`scratch host kept at ${ROOT}`)
  ROOT = ''
}
process.on('exit', stop)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))

/** How the last `bootHost` started its host process, for `relaunchHost`. */
let hostRun = null

/**
 * The host stopped and started again on the same scratch directory, as the desktop app restarts it
 * after an update or a relaunch: only the host's own process, by its pid, SIGTERM and a wait for it to
 * end. What it started runs on (modules are detached), and the new host holds none of it. Answers
 * when the new one answers `/host/health`.
 */
export async function relaunchHost() {
  if (!hostRun) throw new Error('relaunchHost: no host was booted')
  const at = children.findIndex((child) => child.log === 'api.log')
  if (at >= 0) {
    const [host] = children.splice(at, 1)
    const ended = new Promise((done) => (host.exitCode !== null || host.signalCode !== null ? done() : host.once('exit', done)))
    try {
      process.kill(host.pid, 'SIGTERM')
    } catch {}
    await Promise.race([ended, new Promise((done) => setTimeout(done, 15_000))])
  }
  hostRun()
  const until = Date.now() + 90_000
  while (Date.now() < until) {
    try {
      if ((await fetch(`http://127.0.0.1:${scratch.api}/host/health`)).ok) return
    } catch {}
    await new Promise((done) => setTimeout(done, 150))
  }
  throw new Error(`the relaunched host did not answer in 90 s; logs in ${ROOT}`)
}

/**
 * Stop one stand-in's server (by its name: Alpha, Beta, Gamma), as a module's process stops under its page when it
 * restarts or crashes. Returns `start`, which runs the same process again and resolves once it answers `/healthz`.
 */
export async function stopModule(name) {
  const at = children.findIndex((child) => child.log === `${name}.log`)
  if (at < 0) throw new Error(`stopModule: no stand-in named ${name}`)
  const [child] = children.splice(at, 1)
  const ended = new Promise((done) => (child.exitCode !== null || child.signalCode !== null ? done() : child.once('exit', done)))
  try {
    process.kill(child.pid, 'SIGKILL')
  } catch {}
  await ended
  const port = scratch.modules.find((one) => one.name === name)?.port
  return async () => {
    child.again()
    const until = Date.now() + 30_000
    while (Date.now() < until) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return
      } catch {}
      await new Promise((done) => setTimeout(done, 100))
    }
    throw new Error(`${name} did not answer again in 30 s; logs in ${ROOT}`)
  }
}

/* What the last `bootHost` started, for a drive that needs more than the page's URL. */
/**
 * A top-level space (an epic) in a project of the scratch host, made through the host's own door
 * (`POST /host/spaces`, the one writer of the tree of spaces) — never by writing its file. A fresh
 * project is born on the tree of spaces (protocol 2.136.0), where the old `.kehikot/host/epics/` this
 * once wrote is not read: every drive that stood on Methods or jumped to Plan stood at Root instead.
 */
export async function fixtureEpic(project, slug, title) {
  const api = `http://127.0.0.1:${scratch.api}`
  const listed = await (await fetch(`${api}/host/canvases`)).json()
  const id = listed.projects.find((one) => one.path === project)?.id
  if (id === undefined) throw new Error(`fixtureEpic: the host holds no project at ${project}`)
  const response = await fetch(`${api}/host/spaces`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
    body: JSON.stringify({ project: id, create: { parent: [], id: slug, name: title, summary: `The ${title} of a scratch project` } }),
  })
  const said = await response.json().catch(() => null)
  if (!response.ok || said?.outcome !== 'changed') throw new Error(`fixtureEpic ${slug}: ${response.status} ${JSON.stringify(said)}`)
}

export const scratch = { api: 0, page: 0, root: '', modules: [], extra: [], launch: '', cookie: null }

/**
 * The introduction counts as seen (`KEHIKOT_ONBOARDING=off`): it opens over the page a moment after it
 * has read what the person has seen, so a drive that looked for it once and went on was clicked into it
 * or not by the machine's pace. A drive that is about it sets `env: { KEHIKOT_ONBOARDING: 'on' }`.
 *
 * `env` is added to every process's environment. `modules` adds real modules beside the stand-ins:
 * an async function called once the ports are claimed and before the host starts, with
 * `{ root, origins, env, start }` — the scratch directory, the origins the host's page answers on,
 * the environment every process here gets (every location scratch), and `start(cmd, args, log, { cwd, env })`,
 * which runs a process that `stop` stops by its pid. It answers `[{ id, name, port }]`, each registered
 * as the stand-ins are (`keep`, so the host never stops it) and waited for at `/healthz`. `traffic: true` makes the third stand-in (Gamma) a reader of the host's record of traffic, as
 * the Monitor is: it declares `traffic:read` and answers `GET /traffic?since=<seq>` with
 * `traffic.read` (`test/fixtures/standin/server.ts`). `before` is called with `{ root, origins, env }`
 * once the stand-ins are registered and before the host starts, for registrations of modules the
 * HOST is to start (`dev/cold-start.drive.mjs`): nothing waits for those.
 */
export async function bootHost(name = 'kehikko-drive', { traffic = false, env: more = {}, modules: others = null, before = null, standin = null, preview = false } = {}) {
  ROOT = realpathSync(mkdtempSync(join(tmpdir(), `${name}-`)))
  for (const dir of ['home', 'project-a', 'project-b', 'modules', 'versions', 'installed', 'logs', 'claude']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('project-a/README.md'), 'a\n')
  writeFileSync(at('project-b/README.md'), 'b\n')
  /* `SIDECAR=<path>`: the desktop app's own compiled host (`bun run
     build:sidecar`), which serves its page itself, on its own port — the
     build the app runs, rather than the page through Vite. */
  const sidecar = process.env.SIDECAR ?? null
  const api = await pairOfPorts()
  const page = sidecar ? api : api + 1
  const origins = [`http://127.0.0.1:${page}`, `http://localhost:${page}`, `http://127.0.0.1:${api}`, `http://localhost:${api}`]
  /* Nothing this shell says about where a host is goes through: a scratch module told the real
     app's origins (`KEHIKOT_ORIGINS`, on 4170) once talked to it, and one whose shell the real app had
     started (`KEHIKOT_HOST`) asked it about a pass. A session the app started carries the port its host
     listens on behind the app's front (`KEHIKKO_LISTEN_PORT`), which a host takes over `PORT`: a scratch host
     run from there bound that port and was never found where it was asked. Every location is set below. */
  const inherited = { ...process.env }
  for (const key of ['PORT', 'HOST_PORT', 'KEHIKOT_ORIGIN', 'KEHIKOT_ORIGINS', 'KEHIKOT_HOST', 'KEHIKKO_RESTART_FILE', 'KEHIKKO_PORT', 'KEHIKKO_API_PORT', 'KEHIKKO_HOST_DIR', 'KEHIKKO_LISTEN_PORT', 'KEHIKKO_FRONT_RECORDS', 'KEHIKOT_LAUNCH_SECRET']) delete inherited[key]
  const env = {
    ...inherited,
    KEHIKOT_ORIGIN: origins.join(' '),
    KEHIKOT_ORIGINS: origins.join(' '),
    /* The host the modules run beside it ask (`askedHosts` in the protocol): this one, never another. */
    KEHIKOT_HOST: `http://127.0.0.1:${api}`,
    HOME: at('home'),
    PORT: String(api),
    HOST_PORT: String(api),
    CLAUDE_CONFIG: at('home/.claude.json'),
    CLAUDE_CONFIG_DIR: at('claude'),
    KEHIKOT_FRAME_DB: at('frame.sqlite'),
    KEHIKOT_MODULES_DIR: at('modules'),
    KEHIKOT_VERSIONS_DIR: at('versions'),
    KEHIKOT_INSTALLS_DIR: at('installed'),
    KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
    KEHIKOT_LOGS_DIR: at('logs'),
    /* The host's launch secret, `launch/<port>` (protocol 2.148.0): read below to carry the launch. */
    KEHIKOT_LAUNCH_DIR: at('launch'),
    /* The carry phase (`launchRule`): kept and carried, nobody refused — NOT as the app ships, which requires the
       launch. Kept for the drives, many of which open the page without `scratch.launch` or `scratch.cookie` and would
       be refused their session; the stand-ins here carry the key either way. Never inherited. A drive that tests the
       launch as it ships passes '1' (or the drive's page opens `scratch.launch`) in `env`. */
    KEHIKOT_LAUNCH_REQUIRE: '0',
    KEHIKKO_SHELL_LAUNCH: '1',
    KEHIKOT_OFFICIAL_LIST: 'off',
    KEHIKOT_SEED_PROJECT: at('project-a'),
    KEHIKKO_RESTART_FILE: at('restart'),
    KEHIKOT_ONBOARDING: 'off',
    ...more,
  }
  const run = (cmd, args, log, extra = {}, cwd = HOST) => {
    const out = openSync(at(log), 'a')
    const child = spawn(cmd, args, { cwd, env: { ...env, ...extra }, stdio: ['ignore', out, out] })
    child.log = log
    /* The same process started again, for `stopModule`. */
    child.again = () => run(cmd, args, log, extra, cwd)
    children.push(child)
    return child
  }
  /* The launch secret made before anything starts, as a host that ran on this port before left it: the
     host keeps a sound `launch/<port>` (`launchSecretFor`), and the stand-ins and modules started here,
     before the host, carry it as the host's own children would (`personEnv` keeps the variable). */
  mkdirSync(at('launch'), { recursive: true, mode: 0o700 })
  const launchKey = mintLaunchSecret()
  writeFileSync(at(`launch/${api}`), `${launchKey}\n`, { mode: 0o600 })
  const started = { KEHIKOT_LAUNCH_SECRET: launchKey }
  const modules = []
  for (const [id, name] of [
    ['kehikot.alpha', 'Alpha'],
    ['kehikot.beta', 'Beta'],
    ['kehikot.gamma', 'Gamma'],
  ]) {
    const port = await freePort()
    modules.push({ id, name, port })
    writeFileSync(at(`modules/${id}.json`), JSON.stringify({ url: `http://127.0.0.1:${port}`, keep: true }))
    const reads = traffic && id === 'kehikot.gamma'
    /* `standin(id, at)`: more environment for one stand-in (`STANDIN_JUMP`, `STANDIN_SHOWS`; see its server). */
    run(BUN, [join(HOST, 'test/fixtures/standin/server.ts'), id, name, String(port), origins.join(' ')], `${name}.log`, {
      ...started,
      ...(reads ? { STANDIN_TRAFFIC: `http://127.0.0.1:${api}` } : {}),
      ...(standin?.(id, at) ?? {}),
    })
  }
  const extra = others ? await others({ root: ROOT, origins, env: { ...env, ...started }, start: (cmd, args, log, { cwd = HOST, env: own = {} } = {}) => run(cmd, args, log, { ...started, ...own }, cwd) }) : []
  for (const { id, port } of extra) writeFileSync(at(`modules/${id}.json`), JSON.stringify({ url: `http://127.0.0.1:${port}`, keep: true }))
  if (before) await before({ root: ROOT, origins, env: { ...env } })
  Object.assign(scratch, { api, page, root: ROOT, modules, extra })
  hostRun = () => (sidecar ? run(sidecar, [], 'api.log') : run(BUN, ['run', 'server/server.ts'], 'api.log'))
  if (sidecar) hostRun()
  else {
    hostRun()
    /* `preview`: the built page (`dist/`, built beforehand) served by `vite preview`, which proxies `/host` as the
       development server does (`preview.proxy` is `server.proxy`) — production React, for a measurement. */
    run(join(HOST, 'node_modules/.bin/vite'), [...(preview ? ['preview'] : []), '--port', String(page), '--strictPort', '--host', '127.0.0.1'], 'vite.log')
  }

  /* Until it answers; a process that ended first is named with what it said, rather than waited
     on. The ceiling is for a machine under load, not a pace. */
  const answers = async (url) => {
    const until = Date.now() + 90_000
    while (Date.now() < until) {
      const ended = children.find((child) => child.exitCode !== null || child.signalCode !== null)
      if (ended) {
        const said = readFileSync(at(ended.log), 'utf8').trim().split('\n').slice(-15).join('\n')
        throw new Error(`${ended.log.replace(/\.log$/, '')} ended (${ended.exitCode ?? ended.signalCode}) before ${url} answered:\n${said}`)
      }
      try {
        if ((await fetch(url)).ok) return
      } catch {}
      await new Promise((done) => setTimeout(done, 100))
    }
    throw new Error(`nothing answered at ${url} in 90 s; logs in ${ROOT} (KEEP=1 keeps them)`)
  }
  await answers(`http://127.0.0.1:${api}/host/health`)
  /* The launch (protocol 2.148.0): this drive's own calls carry it as Kehikot's programs and page do
     (`launched.mjs`), and a browser opens `scratch.launch` (or is given `scratch.cookie`) for its session. */
  const secret = readFileSync(at(`launch/${api}`), 'utf8').trim()
  /* The modules started above hold the same secret, so a call of this drive to one carries it too. */
  const launchedPorts = new Set([api, ...[...modules, ...extra].map((one) => one.port)])
  carryLaunch((port) => (launchedPorts.has(port) ? secret : null))
  scratch.launch = `http://127.0.0.1:${api}/?${LAUNCH_PARAM}=${launchCode(secret)}`
  const [cookieName, cookieValue] = cookieFor(secret).split('=')
  scratch.cookie = { name: cookieName, value: cookieValue, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Strict' }
  for (const { port } of [...modules, ...extra]) await answers(`http://127.0.0.1:${port}/healthz`)
  await answers(`http://127.0.0.1:${page}/`)

  const send = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${api}${path}`, {
      method,
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${page}` },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return response.json()
  }
  const first = await (await fetch(`http://127.0.0.1:${api}/host/canvases`)).json()
  const a = first.projects[0].id
  const b = (await send('POST', '/host/projects', { path: at('project-b') })).project.id
  const wide = [
    { i: 'kehikot.alpha', x: 0, y: 0, w: 12, h: 28 },
    { i: 'kehikot.beta', x: 12, y: 0, w: 12, h: 28 },
    { i: 'kehikot.gamma', x: 0, y: 28, w: 24, h: 28 },
  ]
  const tall = [
    { i: 'kehikot.alpha', x: 0, y: 0, w: 8, h: 56 },
    { i: 'kehikot.beta', x: 8, y: 0, w: 8, h: 56 },
    { i: 'kehikot.gamma', x: 16, y: 0, w: 8, h: 56 },
  ]
  /* The kehikko a fresh project opens on holds the three as well, so the
     first load is a canvas of pages and not an empty one. */
  for (const canvas of first.canvases.filter((one) => one.project === a)) await send('PATCH', `/host/canvases/${canvas.id}`, { name: 'Wide', placements: wide })
  await send('POST', '/host/canvases', { name: 'Tall', project: a, placements: tall })
  await send('POST', '/host/canvases', { name: 'Tall', project: b, placements: wide })
  /* And the one project-b was given when it was added, if it was given one. */
  const again = await (await fetch(`http://127.0.0.1:${api}/host/canvases`)).json()
  const own = again.canvases.filter((one) => one.project === b && one.name !== 'Tall')
  for (const canvas of own) await send('PATCH', `/host/canvases/${canvas.id}`, { name: 'Wide', placements: tall })
  if (own.length === 0) await send('POST', '/host/canvases', { name: 'Wide', project: b, placements: tall })
  /* Two epics in project-a, and the project on the first. */
  await fixtureEpic(at('project-a'), 'methods', 'Methods')
  await fixtureEpic(at('project-a'), 'results', 'Results')
  await send('PATCH', '/host/subject', { project: a, epic: 'methods' })
  return `http://127.0.0.1:${page}/`
}

/**
 * How the app looks from the next page on (Settings › Appearance, kept by the host, one for every
 * page): `appearance({ theme: 'light', rows: 'hover' })`. The theme's cookie only paints before the
 * host has answered, and a fresh host takes it once, from the first page: a drive that set the cookie
 * alone for a second scheme was drawn in the first. Nothing to say for a page this did not boot.
 */
export async function appearance(patch) {
  if (!scratch.page) return
  const response = await fetch(`http://127.0.0.1:${scratch.api}/host/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
    body: JSON.stringify({ appearance: patch }),
  })
  if (!response.ok) throw new Error(`POST /host/settings: ${response.status} ${await response.text()}`)
}

/**
 * The kehikko each of project-a's spaces uses (`src/shared/spaceKehikot.ts`), by its name: what a load and a
 * switch of space open. A drive that runs several browsers on one host
 * says it before each, so every browser starts where the first did. Nothing for a page this did not boot.
 */
export async function lookedAt(name, spaces = ['', 'methods', 'results']) {
  if (!scratch.page) return
  const api = `http://127.0.0.1:${scratch.api}`
  const listed = await (await fetch(`${api}/host/canvases`)).json()
  const a = listed.projects.find((one) => one.path.endsWith('project-a'))
  const kehikko = listed.canvases.find((one) => one.project === a.id && one.name === name)?.key
  if (!kehikko) throw new Error(`project-a has no kehikko ${name}`)
  for (const space of spaces) {
    const response = await fetch(`${api}/host/space-kehikot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
      body: JSON.stringify({ project: a.id, space, kehikko }),
    })
    if (!response.ok) throw new Error(`POST /host/space-kehikot: ${response.status} ${await response.text()}`)
  }
}

/** Until the page is drawn in this scheme; throws when it never is. */
export async function drawnIn(page, scheme) {
  if (!scratch.page) return
  await page.waitForFunction((dark) => document.documentElement.classList.contains('dark') === dark, scheme === 'dark', { timeout: 15_000 }).catch(() => {
    throw new Error(`the page is not drawn in ${scheme}`)
  })
}

