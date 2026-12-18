/**
 * What the host's reads cost on a big project beside an empty one (#big-projects): every read route the page and the
 * modules use, timed over HTTP against a scratch host, and a watcher burst (100 files changed at once).
 *
 *   bun dev/big-project-bench.ts [--epics 200] [--spaces 1000] [--tracker-mb 5] [--runs 30] [--json out.json] [--check]
 *
 * Everything in one temporary folder: the host (`server/server.ts`) with every `KEHIKOT_*` location and `HOME` there,
 * two generated projects (`dev/big-project.ts`: an empty one and a big one), and a stand-in module served from this
 * process that declares the read capabilities and asks as a page's frame (`/host/call`) and as a server
 * (`/host/server-ask`) would. Nothing of the person's machine is read or written; the host is stopped by its pid.
 *
 * Each route is asked `runs` times per project after two warm-up asks; the median and p95 are said in ms, and the
 * host's own CPU time over the whole run. Put it through the Queue: it starts a host.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MANIFEST_KIND, PROTOCOL, WELL_KNOWN, manifestSchema } from 'kehikot-module-protocol'
import { askHost, serverPassReply, writeSpacePlan } from 'kehikot-module-protocol/serve'

import { generateBigProject } from './big-project.ts'
import { freePort, HOST as REPO_DIR, owns, stopInside } from './scratch-host.mjs'

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1]! : fallback
}
const RUNS = Number(arg('runs', '30'))
const SIZE = { epics: Number(arg('epics', '200')), spaces: Number(arg('spaces', '1000')), trackerMb: Number(arg('tracker-mb', '5')) }
const OUT = arg('json', '')
/* `--check`: exit 1 when any read on the big project takes more than `BUDGET_MS` at the median, or more than `RATIO`
   times the empty project's and over 1 ms: a read that is O(project) per request again. Before big-projects,
   spaces.tree took 10 ms, spaces.states 10 ms and spaces.links 5 ms here. */
const CHECK = process.argv.includes('--check')
const BUDGET_MS = 3
const RATIO = 12
const MODULE = 'kehikot.bench'

const ROOT = owns(realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-big-bench-'))))
const at = (path: string) => join(ROOT, path)
for (const dir of ['home', 'modules', 'versions', 'installed', 'logs', 'claude']) mkdirSync(at(dir), { recursive: true })

const small = generateBigProject(at('small'), { epics: 1, spaces: 1, trackerMb: 0.05, steps: 2 })
const big = generateBigProject(at('big'), SIZE)
console.log(`bench: big project ${big.spaces.length} spaces, ${big.epics.length} epics, ${big.rows} tracker rows`)

/* ---------- the stand-in module ---------- */

const modulePort = (await freePort()) as number
const apiPort = (await freePort()) as number
const ORIGIN = `http://127.0.0.1:${apiPort}`
const manifest = manifestSchema.parse({
  kind: MANIFEST_KIND,
  protocol: PROTOCOL,
  id: MODULE,
  name: 'Bench',
  version: '0.1.0',
  dataVersion: 1,
  summary: 'A stand-in that reads what a module showing spaces and steps reads.',
  tags: [],
  guidance: 'A benchmark stand-in; it does nothing.',
  entry: '/app',
  modes: [{ id: 'bench', label: 'Bench', scope: 'epic' }],
  extensions: { emits: [], consumes: [] },
  reacts: [],
  partless: 'A benchmark stand-in: it holds nothing of a part.',
  declares: {
    protocol: `>=${PROTOCOL} <${PROTOCOL + 1}`,
    uses: ['epics:read', 'steps:read', 'spaces:read', 'trackers:read', 'parts:read', 'agents:message', 'sessions:place'],
    storage: true,
    prompt: false,
  },
  health: '/healthz',
})
const places = new Map<string, { conversation: string; epic: string | null; parts: string[]; kehikko: string | null; space: string[] | null }>()
const server = Bun.serve({
  port: modulePort,
  hostname: '127.0.0.1',
  fetch(request) {
    const url = new URL(request.url)
    const pass = serverPassReply(request.method, url.pathname, url.searchParams)
    if (pass) return Response.json(pass.body, { status: pass.status })
    if (url.pathname === WELL_KNOWN) return Response.json(manifest, { headers: { 'access-control-allow-origin': '*' } })
    if (url.pathname === '/healthz') return new Response('ok')
    /* The record of a conversation's place (`RECORDED_PLACE_PATH`): each token's session sits in a deep space. */
    if (url.pathname === '/api/kehikot/place') return Response.json({ ok: true, place: places.get(url.searchParams.get('kehikot-place') ?? '') ?? null })
    return new Response('<!doctype html><title>Bench</title>', { headers: { 'content-type': 'text/html' } })
  },
})
writeFileSync(at(`modules/${MODULE}.json`), JSON.stringify({ url: `http://127.0.0.1:${modulePort}`, keep: true }))

/* ---------- the host ---------- */

const inherited = { ...process.env }
for (const key of ['PORT', 'HOST_PORT', 'KEHIKOT_ORIGIN', 'KEHIKOT_ORIGINS', 'KEHIKOT_HOST', 'KEHIKKO_RESTART_FILE', 'KEHIKKO_PORT', 'KEHIKKO_API_PORT', 'KEHIKKO_HOST_DIR']) delete inherited[key]
const env: Record<string, string> = {
  ...(inherited as Record<string, string>),
  KEHIKOT_ORIGIN: ORIGIN,
  KEHIKOT_ORIGINS: ORIGIN,
  KEHIKOT_HOST: ORIGIN,
  HOME: at('home'),
  PORT: String(apiPort),
  HOST_PORT: String(apiPort),
  CLAUDE_CONFIG: at('home/.claude.json'),
  CLAUDE_CONFIG_DIR: at('claude'),
  KEHIKOT_FRAME_DB: at('frame.sqlite'),
  KEHIKOT_MODULES_DIR: at('modules'),
  KEHIKOT_VERSIONS_DIR: at('versions'),
  KEHIKOT_INSTALLS_DIR: at('installed'),
  KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
  KEHIKOT_LOGS_DIR: at('logs'),
  KEHIKOT_OFFICIAL_LIST: 'off', KEHIKOT_LAUNCH_REQUIRE: '0' /* its requests carry no launch: the carry phase, as before it was required */,
  KEHIKOT_SEED_PROJECT: small.dir,
  KEHIKKO_RESTART_FILE: at('restart'),
  KEHIKOT_ONBOARDING: 'off',
}
/* `PROFILE=<folder>`: the host writes a CPU profile there when it is stopped. */
const profile = process.env.PROFILE ? ['--cpu-prof', '--cpu-prof-dir', process.env.PROFILE] : []
const host = spawn('bun', [...profile, 'server/server.ts'], { cwd: REPO_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] })
const logged: string[] = []
host.stdout!.on('data', (chunk) => logged.push(String(chunk)))
host.stderr!.on('data', (chunk) => logged.push(String(chunk)))
const stop = () => {
  server.stop(true)
  if (host.pid) {
    try {
      process.kill(host.pid, 'SIGINT')
    } catch {}
  }
  stopInside([ROOT])
}
process.on('exit', () => {
  writeFileSync(at('host.log'), logged.join(''))
  if (process.env.KEEP !== '1') rmSync(ROOT, { recursive: true, force: true })
})

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, ms = 90_000): Promise<T> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (host.exitCode !== null) throw new Error(`the host ended (${host.exitCode}):\n${logged.join('').slice(-3000)}`)
    try {
      const got = await look()
      if (got) return got
    } catch {}
    await sleep(100)
  }
  throw new Error(`timed out: ${what}\n${logged.join('').slice(-3000)}`)
}

const send = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${ORIGIN}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 400)}`)
  return text
}

try {
  await until('the host answers', async () => (await fetch(`${ORIGIN}/host/health`)).ok)
  await send('POST', '/host/projects', { path: big.dir })
  const listed = JSON.parse(await send('GET', '/host/canvases')) as { projects: { id: number; path: string; uid?: string }[]; canvases: { project: number; key: string }[] }
  const idOf = (dir: string) => listed.projects.find((one) => one.path === dir)!.id
  const projects = [
    { name: 'empty', made: small, id: idOf(small.dir) },
    { name: 'big', made: big, id: idOf(big.dir) },
  ]

  const call = async (project: number, method: string, params: Record<string, unknown>) => {
    const text = await send('POST', '/host/call', { module: MODULE, method, params, project })
    const said = JSON.parse(text) as { ok?: boolean; error?: string; reason?: string }
    if (said.ok === false) throw new Error(`${method}: ${text.slice(0, 300)}`)
    return text
  }
  /* The host has swept the stand-in when it answers it. */
  await until('the host knows the stand-in', async () => (await call(projects[0]!.id, 'epics.list', {})).length > 0)

  const token = (n: number) => `benchtoken${String(n).padStart(16, '0')}`
  type Route = { name: string; ask: (p: (typeof projects)[number]) => Promise<unknown> }
  const routes: Route[] = [
    { name: 'spaces.tree', ask: (p) => call(p.id, 'spaces.tree', {}) },
    { name: 'spaces.states (Root)', ask: (p) => call(p.id, 'spaces.states', {}) },
    { name: 'spaces.states (an epic)', ask: (p) => call(p.id, 'spaces.states', { space: [p.made.epics[0]] }) },
    { name: 'spaces.links', ask: (p) => call(p.id, 'spaces.links', {}) },
    { name: 'spaces.runs', ask: (p) => call(p.id, 'spaces.runs', {}) },
    { name: 'epics.list', ask: (p) => call(p.id, 'epics.list', {}) },
    { name: 'steps.list', ask: (p) => call(p.id, 'steps.list', { epic: p.made.epics[0] }) },
    { name: 'steps.status', ask: (p) => call(p.id, 'steps.status', { epic: p.made.epics[0] }) },
    { name: 'steps.status (space)', ask: (p) => call(p.id, 'steps.status', { space: p.made.spaces.at(-1) }) },
    { name: 'tracker.get (refs)', ask: (p) => call(p.id, 'tracker.get', { refs: ['gh#1', 'gh#2', 'gh#3'] }) },
    { name: 'tracker.get (space)', ask: (p) => call(p.id, 'tracker.get', { space: [p.made.epics[0]] }) },
    { name: 'GET /host/epics', ask: (p) => send('GET', `/host/epics?project=${p.id}`) },
    { name: 'GET /host/inbox', ask: (p) => send('GET', `/host/inbox?project=${p.id}`) },
    {
      name: 'POST /host/place (a session’s place)',
      ask: async (p) => send('POST', '/host/place', { module: MODULE, token: token(p.id), project: p.made.dir, kehikko: null, messages: true, notices: true }),
    },
    {
      name: 'messages.read (server)',
      ask: async (p) => {
        const said = await askHost('messages.read', { token: token(p.id) }, { module: MODULE, env: { ...process.env, KEHIKOT_HOST: ORIGIN } })
        if (!said.ok) throw new Error(`messages.read: ${JSON.stringify(said)}`)
        return said
      },
    },
  ]

  const pct = (list: number[], q: number) => {
    const sorted = [...list].sort((a, b) => a - b)
    return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
  }
  const results: Record<string, Record<string, { p50: number; p95: number }>> = {}
  const cpuOf = () => {
    try {
      const out = Bun.spawnSync(['ps', '-o', 'time=', '-p', String(host.pid)]).stdout.toString().trim()
      const [m, s] = out.split(':')
      return Number(m) * 60 + Number(s)
    } catch {
      return NaN
    }
  }
  /* The token's place is made first (the place route issues it), its session in the project's deepest space. */
  for (const p of projects) {
    const space = p.made.deepest[0] ?? p.made.spaces.at(-1)!
    places.set(token(p.id), { conversation: `bench-${p.id}`, epic: space[0]!, parts: [], kehikko: null, space })
  }
  for (const p of projects) await routes.find((one) => one.name.startsWith('POST /host/place'))!.ask(p)
  for (const route of routes) {
    results[route.name] = {}
    for (const p of projects) {
      await route.ask(p)
      await route.ask(p)
      const took: number[] = []
      for (let i = 0; i < RUNS; i++) {
        const t = performance.now()
        await route.ask(p)
        took.push(performance.now() - t)
      }
      results[route.name]![p.name] = { p50: pct(took, 0.5), p95: pct(took, 0.95) }
    }
  }

  /* The watcher burst: 100 plans rewritten at once in the big project, then how long until a read says the last one,
     and what the reads cost meanwhile. */
  const cpuBefore = cpuOf()
  const burstStart = performance.now()
  const marker = `burst-${Date.now()}`
  const touched = big.spaces.filter((one) => one.length === 2).slice(0, 100)
  for (const [i, path] of touched.entries()) writeSpacePlan(big.dir, 'kehikot.journeys', path, { phases: [], steps: [{ id: 'one', title: i === touched.length - 1 ? marker : `burst ${i}` }] })
  const burstReads: number[] = []
  const last = touched.at(-1)!
  await until(
    'the burst is read',
    async () => {
      const t = performance.now()
      const text = await call(projects[1]!.id, 'spaces.states', { space: last })
      burstReads.push(performance.now() - t)
      const tree = await call(projects[1]!.id, 'spaces.tree', {})
      return text.includes(marker) || tree.includes(marker) || (await call(projects[1]!.id, 'steps.status', { space: last })).includes('one')
    },
    60_000,
  )
  const burst = { seenMs: performance.now() - burstStart, reads: burstReads.length, readP50: pct(burstReads, 0.5), readMax: Math.max(...burstReads), hostCpuS: cpuOf() - cpuBefore }

  const rows = Object.entries(results).map(([name, by]) => `| ${name} | ${by.empty!.p50.toFixed(1)} | ${by.big!.p50.toFixed(1)} | ${by.big!.p95.toFixed(1)} | ${(by.big!.p50 / Math.max(0.1, by.empty!.p50)).toFixed(1)}× |`)
  const table = [
    `Big project: ${big.spaces.length} spaces (depth 4), ${big.epics.length} epics, ${big.rows} tracker rows (${(readFileSync(join(big.dir, '.kehikot/host/tracker-reading.json')).length / 1e6).toFixed(1)} MB). ${RUNS} asks per route after 2 warm-ups.`,
    '',
    '| route | empty p50 ms | big p50 ms | big p95 ms | big / empty |',
    '|---|---:|---:|---:|---:|',
    ...rows,
    '',
    `Watcher burst (100 plans rewritten at once): seen by a read after ${burst.seenMs.toFixed(0)} ms; ${burst.reads} reads meanwhile, p50 ${burst.readP50.toFixed(1)} ms, max ${burst.readMax.toFixed(1)} ms; host CPU ${burst.hostCpuS.toFixed(2)} s.`,
    `Host CPU over the whole run: ${cpuOf().toFixed(2)} s.`,
  ].join('\n')
  console.log(table)
  if (CHECK) {
    const over = Object.entries(results).filter(([, by]) => by.big!.p50 > BUDGET_MS || (by.big!.p50 > 1 && by.big!.p50 > RATIO * Math.max(0.1, by.empty!.p50)))
    if (over.length) {
      console.error(`bench: over budget (median > ${BUDGET_MS} ms, or > ${RATIO}× the empty project's and over 1 ms): ${over.map(([name, by]) => `${name} ${by.big!.p50.toFixed(1)} ms`).join(', ')}`)
      process.exitCode = 1
    } else console.log(`bench: every read within budget (median ≤ ${BUDGET_MS} ms, and ≤ ${RATIO}× the empty project's where over 1 ms)`)
  }
  if (OUT) writeFileSync(OUT, JSON.stringify({ size: SIZE, runs: RUNS, results, burst }, null, 2))
} finally {
  const ended = new Promise((done) => host.once('exit', done))
  stop()
  await Promise.race([ended, sleep(10_000)])
}
process.exit(process.exitCode ?? 0)
