import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { manifestSchema } from 'kehikot-module-protocol'

/**
 * Characterisation of a module's update on a running host, from the press to the last line: the
 * checkout moves, the module is stopped, its dependencies are installed, it is started again, and
 * what it came to is said. Seen from outside: a host started as the app starts it, real git
 * checkouts with a newer commit (or release) at their origin, real module processes
 * (`test/fixtures/supervisor/module.ts`), and only the answer's lines, `/host/steps`, the registry
 * as a page reads it, the host's log and the processes. Nothing here reaches into the host: these
 * pin what it DOES, so the code can be moved out of `server.ts` and these still pass unchanged.
 *
 * One host for the whole file, and the tests run in order on it. Its clock can be put ahead
 * (`fixtures/module-update/clock.ts`), which is how the waits that are minutes long are reached.
 *
 * Every `run.sh` writes which version it is of, and why the host says it started it, to a file; the
 * process writes its pid to another. That is how a test knows WHICH code runs.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-module-update-')))
const at = (...parts: string[]) => join(ROOT, ...parts)
const FIXTURES = join(import.meta.dir, 'fixtures')
const MODULE = join(FIXTURES, 'supervisor', 'module.ts')
const PROBE = join(FIXTURES, 'module-update', 'probe.ts')
const KEHIKKO = 1

/* Every port this file was given, until the module it is for takes it. The system gives a port it was given
   back again: two modules of this file had one port between them, and the one that is not running was
   answered for by the other. */
const given = new Set<number>()
function freePort(): number {
  for (;;) {
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = probe.port ?? 0
    probe.stop(true)
    if (given.has(port)) continue
    given.add(port)
    return port
  }
}

const hostPort = freePort()
const api = `http://127.0.0.1:${hostPort}`
const pageHeaders = { origin: `http://127.0.0.1:${hostPort + 1}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }

let host: ReturnType<typeof Bun.spawn> | null = null
let log = ''
/** Programs that are no module of this host's, on a module's port. */
const others: ReturnType<typeof Bun.serve>[] = []
const ours: ReturnType<typeof Bun.spawn>[] = []
const ports = new Map<string, number>()

const git = (cwd: string, ...args: string[]) => {
  const run = Bun.spawnSync(['git', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'advice.detachedHead=false', ...args], {
    cwd,
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
  })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

async function until(done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = performance.now() + ms
  while (performance.now() < end) {
    if (await done()) return true
    await Bun.sleep(50)
  }
  return false
}

const pidsFile = (id: string) => at('pids', `${id}.log`)
const saidFile = (id: string) => at('said', `${id}.log`)
const lines = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [])
/** Every run of a module's process, oldest first. */
const pids = (id: string) => lines(pidsFile(id)).map((line) => Number(line.split(' ')[0]))
/** Which version's `run.sh` each of those was, with the reason the host gave for the start. */
const said = (id: string) => lines(saidFile(id))
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const answers = (id: string) => fetch(`http://127.0.0.1:${ports.get(id)}/.well-known/kehikot-module.json`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)

/** A `run.sh` of one version. `how` is what it does after saying so. */
const script = (id: string, version: string, how: 'serves' | 'states' | 'breaks' | 'hangs' | 'steps' = 'serves') => {
  const run = `exec bun "${MODULE}" "${id}" "${pidsFile(id)}"`
  return [
    '#!/bin/sh',
    `echo "${version} \${KEHIKOT_RESTART_REASON:-}" >> "${saidFile(id)}"`,
    ...(how === 'states' ? ['export MODULE_COMMIT=$(git rev-parse HEAD)'] : []),
    ...(how === 'breaks' ? ['echo "it broke on purpose"', 'exit 3'] : []),
    ...(how === 'hangs' ? [`echo "$$ 0" >> "${pidsFile(id)}"`, 'echo "waiting for nothing"', 'exec sleep 600'] : []),
    ...(how === 'steps' ? ['# serves dist/ when dist/.kehikot-built names the commit'] : []),
    run,
    '',
  ].join('\n')
}

type Files = Record<string, string>
function put(dir: string, files: Files): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
    if (file === 'run.sh') chmodSync(join(dir, file), 0o755)
  }
}

interface Made {
  dir: string
  /** The commit its origin is on: where an update takes it. */
  target: string
}
const made = new Map<string, Made>()

/**
 * A module with an older version of it checked out and a newer one at its origin. A checkout is one
 * commit behind its branch, fetched; an installed copy is at `v1.0.0`, and has not heard of `v1.1.0`.
 */
function module(id: string, older: Files, newer: Files, more: { keep?: boolean; installed?: boolean } = {}): Made {
  const origin = at('origins', id)
  const dir = more.installed ? at('installed', id) : at('checkouts', id)
  mkdirSync(origin, { recursive: true })
  git(origin, 'init', '-q', '-b', 'main')
  put(origin, { '.gitignore': 'node_modules\ndist\n', 'src/page.ts': 'export const page = 1\n', 'README.md': 'a module\n', ...older })
  git(origin, 'add', '-A')
  git(origin, 'commit', '-q', '-m', 'one')
  if (more.installed) git(origin, 'tag', '-a', 'v1.0.0', '-m', 'one')
  git(ROOT, 'clone', '-q', origin, dir)
  if (more.installed) git(dir, 'checkout', '-q', '--detach', 'v1.0.0')
  put(origin, newer)
  git(origin, 'add', '-A')
  git(origin, 'commit', '-q', '-m', 'two')
  if (more.installed) git(origin, 'tag', '-a', 'v1.1.0', '-m', 'two')
  else git(dir, 'fetch', '-q')
  if (!ports.has(id)) ports.set(id, freePort())
  writeFileSync(at('registry', `${id}.json`), JSON.stringify({ id, url: `http://127.0.0.1:${ports.get(id)}`, dir, ...(more.keep ? { keep: true } : {}) }))
  const one = { dir, target: git(origin, 'rev-parse', 'HEAD') }
  made.set(id, one)
  return one
}

/** `package.json` and a lockfile whose install runs the probe: what is true in the middle of the update. */
function installs(id: string, mode = '', onKehikko = true): Files {
  ports.set(id, ports.get(id) ?? freePort())
  const probe = ['bun', PROBE, at('probes', `${id}.json`), `http://127.0.0.1:${ports.get(id)}`, api, onKehikko ? KEHIKKO : 0, mode].join(' ').trim()
  return {
    'package.json': JSON.stringify({ name: id, version: '1.0.0', scripts: { postinstall: probe } }),
    'bun.lock': '{"lockfileVersion":1,"workspaces":{"":{"name":"x"}},"packages":{}}\n',
  }
}
const probed = (id: string) => JSON.parse(readFileSync(at('probes', `${id}.json`), 'utf8')) as { answers: boolean; presences: any[]; steps: { jobs: Record<string, any>; active: boolean }; progress: Record<string, string> }

const post = (path: string, body: unknown) => fetch(`${api}${path}`, { method: 'POST', headers: pageHeaders, body: JSON.stringify(body) })
const get = async (path: string) => (await fetch(`${api}${path}`)).json() as Promise<any>
const open = () => post('/host/open', { page: 'the-page', kehikko: KEHIKKO })
const presence = async (id: string) => ((await get('/host/modules')).presences as any[]).find((one) => one.id === id)

/** A press on Update, read to its end: the phases it said, and its last line. */
async function press(id: string, onPhase: (phase: string) => unknown = () => {}): Promise<{ status: number; phases: string[]; last: any }> {
  const response = await post('/host/updates', { id })
  const phases: string[] = []
  let last: any = null
  if (!response.ok) return { status: response.status, phases, last: await response.json() }
  let text = ''
  const decoder = new TextDecoder()
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true })
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      const line = JSON.parse(text.slice(0, end))
      text = text.slice(end + 1)
      if (line.phase) {
        phases.push(line.phase)
        await onPhase(line.phase)
      } else last = line
    }
  }
  return { status: response.status, phases, last }
}

/** A module's job as a page reads it: how it stands, and the steps behind it. */
async function job(id: string): Promise<{ step: string; steps: string[]; failed?: { step: string; why: string }; kind: string; name: string }> {
  const one = (await get('/host/steps')).jobs[id]
  return { ...one, steps: one.steps.map((s: { step: string }) => s.step) }
}

const ON_KEHIKKO = [
  'kehikot.page', 'kehikot.server', 'kehikot.noinstall', 'kehikot.comes', 'kehikot.kept', 'kehikot.says', 'kehikot.ends', 'kehikot.breaks',
  'kehikot.hangs', 'kehikot.dirty', 'kehikot.level', 'kehikot.built', 'kehikot.reaped',
]

beforeAll(async () => {
  for (const dir of ['project', 'registry', 'versions', 'installed', 'logs', 'pids', 'said', 'probes', 'origins', 'checkouts', 'elsewhere']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('claude.json'), '{}')
  writeFileSync(at('clock'), '0')
  const runs = (id: string, version: string, how?: Parameters<typeof script>[2]): Files => ({ 'run.sh': script(id, version, how) })

  /* Checkouts. */
  module('kehikot.page', runs('kehikot.page', 'one'), { 'src/page.ts': 'export const page = 2\n' })
  module('kehikot.server', runs('kehikot.server', 'one'), { ...runs('kehikot.server', 'two'), ...installs('kehikot.server') })
  module('kehikot.noinstall', runs('kehikot.noinstall', 'one'), { ...runs('kehikot.noinstall', 'two'), ...installs('kehikot.noinstall', 'fail') })
  module('kehikot.idle', runs('kehikot.idle', 'one'), runs('kehikot.idle', 'two'))
  module('kehikot.comes', runs('kehikot.comes', 'one', 'breaks'), runs('kehikot.comes', 'two'))
  module('kehikot.kept', runs('kehikot.kept', 'one'), runs('kehikot.kept', 'two'), { keep: true })
  module('kehikot.says', runs('kehikot.says', 'one', 'states'), runs('kehikot.says', 'two', 'states'), { keep: true })
  module('kehikot.ends', { ...runs('kehikot.ends', 'one'), 'vite.config.ts': 'export default 1\n' }, { ...runs('kehikot.ends', 'two'), 'vite.config.ts': 'export default 2\n' }, { keep: true })
  module('kehikot.breaks', runs('kehikot.breaks', 'one'), runs('kehikot.breaks', 'two', 'breaks'))
  module('kehikot.hangs', runs('kehikot.hangs', 'one'), runs('kehikot.hangs', 'two', 'hangs'))
  module('kehikot.noscript', { 'server.ts': '1\n' }, { 'server.ts': '2\n' })
  module('kehikot.twin', runs('kehikot.twin', 'one'), runs('kehikot.twin', 'two'))
  module('kehikot.dirty', runs('kehikot.dirty', 'one'), runs('kehikot.dirty', 'two'))
  for (const id of ['kehikot.first', 'kehikot.second']) module(id, runs(id, 'one'), { ...runs(id, 'two'), ...installs(id, `gate:${at('gate')}`, false) })
  module('kehikot.third', runs('kehikot.third', 'one'), runs('kehikot.third', 'two'))
  /* Not running, and another program answers on its port: one that serves no manifest, and another module. */
  for (const id of ['kehikot.taken', 'kehikot.neighbour']) {
    module(id, runs(id, 'one'), runs(id, 'two'))
    const said = manifestSchema.parse({ kind: 'kehikot.module', protocol: 2, id: 'kehikot.somebody', name: 'somebody', version: '1.0.0', entry: '/app', modes: [{ id: 'main', label: 'Main' }], partless: 'A module for a test: nothing in it belongs to a part.' })
    others.push(Bun.serve({ hostname: '127.0.0.1', port: ports.get(id)!, fetch: () => (id === 'kehikot.taken' ? new Response('no', { status: 404 }) : Response.json(said)) }))
  }

  /* Installed copies. */
  const installed = { installed: true }
  module('kehikot.level', runs('kehikot.level', 'one'), runs('kehikot.level', 'two'), installed)
  module('kehikot.reaped', runs('kehikot.reaped', 'one'), runs('kehikot.reaped', 'two'), installed)
  module('kehikot.auto', runs('kehikot.auto', 'one'), runs('kehikot.auto', 'two'), installed)
  module('kehikot.autobreaks', runs('kehikot.autobreaks', 'one'), runs('kehikot.autobreaks', 'two', 'breaks'), installed)
  const build = 'mkdir -p dist && echo page > dist/index.html && git rev-parse HEAD > dist/.kehikot-built'
  module('kehikot.built', { ...runs('kehikot.built', 'one', 'steps'), 'package.json': JSON.stringify({ name: 'built', scripts: { build } }) }, { 'src/page.ts': 'export const page = 2\n' }, installed)

  host = Bun.spawn(['bun', 'run', '--preload', join(FIXTURES, 'module-update', 'clock.ts'), join(import.meta.dir, '..', 'server', 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      PORT: String(hostPort),
      TEST_CLOCK_FILE: at('clock'),
      CLAUDE_CONFIG: at('claude.json'),
      KEHIKOT_FRAME_DB: at('frame.sqlite'),
      KEHIKOT_MODULES_DIR: at('registry'),
      KEHIKOT_VERSIONS_DIR: at('versions'),
      KEHIKOT_INSTALLS_DIR: at('installed'),
      KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
      KEHIKOT_MY_MODULES: at('my-modules.json'),
      KEHIKOT_LOGS_DIR: at('logs'),
      KEHIKOT_SEED_PROJECT: at('project'),
      KEHIKOT_OFFICIAL_LIST: 'off',
      KEHIKOT_MODULE_ADDRESSES: '0',
      KEHIKKO_RESTART_FILE: at('restart'),
      KEHIKOT_ORIGIN: '',
      KEHIKOT_ORIGINS: '',
    },
    stdout: 'pipe',
    stderr: 'ignore',
  })
  void (async () => {
    const decoder = new TextDecoder()
    const reader = (host!.stdout as ReadableStream<Uint8Array>).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      log += decoder.decode(value)
    }
  })()
  if (!(await until(async () => (await fetch(`${api}/host/health`).catch(() => null))?.ok === true, 20000))) throw new Error('the host did not come up')

  /* Off, so nothing but a press or a stop moves a copy until a test turns it on. */
  if (!(await post('/host/settings', { updates: { auto: false } })).ok) throw new Error('the switch')
  const listed = (await get('/host/canvases')) as { canvases: { id: number }[] }
  if (listed.canvases[0]!.id !== KEHIKKO) throw new Error(`the seeded kehikko is ${listed.canvases[0]!.id}`)
  const placements = ON_KEHIKKO.map((i, n) => ({ i, x: (n % 3) * 4, y: Math.floor(n / 3) * 4, w: 4, h: 4 }))
  const patched = await fetch(`${api}/host/canvases/${KEHIKKO}`, { method: 'PATCH', headers: pageHeaders, body: JSON.stringify({ placements }) })
  if (!patched.ok) throw new Error(`placing the modules: ${patched.status}`)

  /* Running already, from elsewhere than the host would run them: one with no script, one a copy. */
  for (const [id, cwd] of [['kehikot.noscript', made.get('kehikot.noscript')!.dir], ['kehikot.twin', at('elsewhere')]] as const) {
    ours.push(Bun.spawn(['bun', MODULE, id, pidsFile(id)], { cwd, env: { ...process.env, PORT: String(ports.get(id)) }, stdout: 'ignore', stderr: 'ignore' }))
  }
  await open()
  const up = [...ON_KEHIKKO.filter((id) => id !== 'kehikot.comes'), 'kehikot.noscript', 'kehikot.twin']
  let now: boolean[] = []
  if (!(await until(async () => (now = await Promise.all(up.map(answers))).every(Boolean), 40000))) throw new Error(`the modules did not come up: ${up.filter((_, n) => !now[n]).join(' ')}`)
  if (!(await until(() => log.includes('kehikko: kehikot.comes stopped again'), 10000))) throw new Error('the one that breaks did not')
  /* And the host has read each: their names are theirs from here. */
  const ready = async () => {
    const { presences } = await get('/host/modules?fresh=1')
    return up.every((id) => presences.some((one: any) => one.id === id && one.condition === 'ready'))
  }
  if (!(await until(ready, 20000))) throw new Error('the host did not read them all')
}, 120000)

afterAll(async () => {
  writeFileSync(at('gate'), '')
  for (const other of others) other.stop(true)
  host?.kill('SIGTERM')
  await host?.exited
  for (const id of made.keys()) {
    for (const pid of pids(id)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* Gone already. */
      }
    }
  }
  rmSync(ROOT, { recursive: true, force: true })
}, 20000)

describe('what an update would do, said before the press', () => {
  test('by what changes and whether the host may stop it; nothing of a module that is not running', async () => {
    const read = await get('/host/updates')
    expect(read.previews).toMatchObject({ 'kehikot.page': 'page', 'kehikot.server': 'restart', 'kehikot.kept': 'kept', 'kehikot.ends': 'self', 'kehikot.breaks': 'restart' })
    expect(read.previews).not.toHaveProperty(['kehikot.idle'])
    expect(read.previews).not.toHaveProperty(['kehikot.third'])
  })

  test.each(['kehikot.taken', 'kehikot.neighbour'])('%s: another program on its port is not it running', async (id) => {
    /* The host has read the port, and what answers there. */
    expect(await presence(id)).toMatchObject({ condition: 'silent', reached: true })
    expect((await get('/host/updates')).previews).not.toHaveProperty([id])
  })
})

describe('a press on Update', () => {
  test('a change to its page alone: the checkout moves and nothing is stopped', async () => {
    const before = pids('kehikot.page')
    const { phases, last } = await press('kehikot.page')
    expect(phases).toEqual(['updating', 'applying'])
    expect(last.done).toMatchObject({ ok: true, changed: ['src/page.ts'], installed: false, installFailed: null, restart: null, module: { ran: 'page' } })
    expect(git(made.get('kehikot.page')!.dir, 'rev-parse', 'HEAD')).toBe(made.get('kehikot.page')!.target)
    expect(pids('kehikot.page')).toEqual(before)
    expect(await answers('kehikot.page')).toBe(true)
    expect(await job('kehikot.page')).toMatchObject({ kind: 'update', name: 'page', step: 'done', steps: ['queued', 'checkout'] })
  })

  test('a change to what its server runs: stopped, then installed, then started on the new code', async () => {
    const before = pids('kehikot.server')
    expect(before).toHaveLength(1)
    const { phases, last } = await press('kehikot.server')
    expect(phases).toEqual(['updating', 'applying', 'installing', 'restarting'])
    expect(last.done).toMatchObject({ ok: true, installed: true, installFailed: null, restart: null, module: { ran: 'restarted' } })
    expect(Object.keys(last.done.module)).toEqual(['ran'])

    /* In the middle: it was down before anything was installed, its container said why, and a page
       that had its kehikko open did not start it. */
    const middle = probed('kehikot.server')
    expect(middle.answers).toBe(false)
    expect(middle.presences.find((one) => one.id === 'kehikot.server')).toMatchObject({ condition: 'silent', lifecycle: 'updating' })
    expect(middle.steps.active).toBe(true)
    expect(middle.steps.jobs['kehikot.server']).toMatchObject({ step: 'installing', cancellable: true })
    expect(middle.progress).toEqual({ 'kehikot.server': 'installing' })

    /* After: one new process, of the new version, told why it was started. */
    expect(pids('kehikot.server')).toHaveLength(2)
    expect(alive(before[0]!)).toBe(false)
    expect(said('kehikot.server').map((line) => line.trim())).toEqual([said('kehikot.server')[0]!.trim(), 'two module-update'])
    expect(await answers('kehikot.server')).toBe(true)
    expect(await job('kehikot.server')).toMatchObject({ step: 'done', steps: ['queued', 'checkout', 'installing', 'starting', 'waiting'] })
    expect(log).toContain('kehikko: updating kehikot.server needs a restart (bun.lock, package.json, run.sh)')
    expect(await presence('kehikot.server')).toMatchObject({ condition: 'ready' })
    expect((await get('/host/updates')).progress).toEqual({})
  }, 30000)

  test('dependencies that could not be installed: it is started all the same, and the install is what failed', async () => {
    const { phases, last } = await press('kehikot.noinstall')
    expect(phases).toEqual(['updating', 'applying', 'installing', 'restarting'])
    expect(last.done).toMatchObject({ ok: true, installed: false, module: { ran: 'restarted' } })
    expect(last.done.installFailed).toBeTruthy()
    expect(said('kehikot.noinstall').at(-1)).toBe('two module-update')
    const one = await job('kehikot.noinstall')
    expect(one).toMatchObject({ step: 'failed', failed: { step: 'installing', why: `noinstall was updated, but its dependencies could not be installed: ${last.done.installFailed}` } })
  }, 30000)

  test('one that is not running and nothing has: it stays off, and starts on the new version when it is opened', async () => {
    const { phases, last } = await press('kehikot.idle')
    expect(phases).toEqual(['updating', 'applying'])
    expect(last.done).toMatchObject({ ok: true, changed: ['run.sh'], module: { ran: 'idle' } })
    expect(said('kehikot.idle')).toEqual([])
    expect(git(made.get('kehikot.idle')!.dir, 'rev-parse', 'HEAD')).toBe(made.get('kehikot.idle')!.target)
    expect(await job('kehikot.idle')).toMatchObject({ step: 'done', steps: ['queued', 'checkout'] })
  })

  test.each(['kehikot.taken', 'kehikot.neighbour'])('%s: not running, another program on its port, and nothing has it: it stays off, where it is', async (id) => {
    const registration = readFileSync(at('registry', `${id}.json`), 'utf8')
    const { phases, last } = await press(id)
    expect(phases).toEqual(['updating', 'applying'])
    expect(last.done).toMatchObject({ ok: true, changed: ['run.sh'], module: { ran: 'idle' } })
    expect(said(id)).toEqual([])
    expect(readFileSync(at('registry', `${id}.json`), 'utf8')).toBe(registration)
    expect(await fetch(`http://127.0.0.1:${ports.get(id)}/`).then((r) => r.status)).toBe(id === 'kehikot.taken' ? 404 : 200)
  }, 30000)

  test('one the open kehikko needs that is not running: it is started', async () => {
    expect(await answers('kehikot.comes')).toBe(false)
    const { phases, last } = await press('kehikot.comes')
    expect(phases).toEqual(['updating', 'applying', 'restarting'])
    expect(last.done.module).toEqual({ ran: 'started' })
    expect(said('kehikot.comes').at(-1)).toBe('two module-update')
    expect(await presence('kehikot.comes')).toMatchObject({ condition: 'ready' })
  }, 30000)

  test('a new version that ends without answering: failed, with the last of what it printed', async () => {
    const before = pids('kehikot.breaks')
    const { phases, last } = await press('kehikot.breaks')
    expect(phases).toEqual(['updating', 'applying', 'restarting'])
    const file = at('logs', 'modules', 'kehikot.breaks.log')
    expect(last.done.module).toMatchObject({ ran: 'failed', why: `breaks was started and stopped again without answering. All of what it printed is in ${file}.` })
    expect(last.done.module.detail).toContain('it broke on purpose')
    /* Its container no longer says it is being updated. */
    expect(await presence('kehikot.breaks')).toMatchObject({ condition: 'silent', line: expect.stringContaining('was started and stopped again (exit code 3)') })
    expect(await job('kehikot.breaks')).toMatchObject({ step: 'failed', failed: { step: 'waiting', why: last.done.module.why } })
    expect(alive(before[0]!)).toBe(false)
    expect(git(made.get('kehikot.breaks')!.dir, 'rev-parse', 'HEAD')).toBe(made.get('kehikot.breaks')!.target)
  }, 30000)

  test('a new version that never answers: failed after the wait, and left running', async () => {
    const { phases, last } = await press('kehikot.hangs', (phase) => {
      /* Two minutes, and one more, while it waits. */
      if (phase === 'restarting') setTimeout(() => writeFileSync(at('clock'), '180000'), 1500)
    })
    expect(phases).toEqual(['updating', 'applying', 'restarting'])
    expect(last.done.module.ran).toBe('failed')
    expect(last.done.module.why).toMatch(/^kehikot\.hangs was started again after the update but has not answered after 1[89]\d seconds\. It is still running; everything it printed is in .*kehikot\.hangs\.log\.$/)
    expect(last.done.module.detail).toContain('waiting for nothing')
    expect(alive(pids('kehikot.hangs').at(-1)!)).toBe(true)
  }, 30000)
})

describe('a module the host may not stop', () => {
  test('set to keep running: the old code goes on running, with why, and the page can offer Restart anyway', async () => {
    const before = pids('kehikot.kept')
    const { phases, last } = await press('kehikot.kept')
    expect(phases).toEqual(['updating', 'applying'])
    expect(last.done.module).toMatchObject({ ran: 'stale', kept: true })
    expect(pids('kehikot.kept')).toEqual(before)
    expect(await answers('kehikot.kept')).toBe(true)
    /* Nothing of it failed: the checkout moved. */
    expect(await job('kehikot.kept')).toMatchObject({ step: 'done', steps: ['queued', 'checkout'] })
    const read = await get('/host/updates')
    expect(read.stale['kehikot.kept']).toBe(last.done.module.why)
    expect(read.kept).toContain('kehikot.kept')
    expect(await presence('kehikot.kept')).toMatchObject({ condition: 'ready' })
  }, 30000)

  test('one that states its build says itself that it is behind, once no update has it in hand', async () => {
    expect((await get('/host/updates')).older).not.toHaveProperty(['kehikot.says'])
    let during: any = null
    const { last } = await press('kehikot.says', async (phase) => {
      /* The checkout has moved and the old code answers; the update is still deciding. */
      if (phase === 'applying') during = await get('/host/updates')
    })
    expect(last.done.module).toMatchObject({ ran: 'stale', kept: true })
    expect(during.progress).toEqual({ 'kehikot.says': 'applying' })
    expect(during.older).not.toHaveProperty(['kehikot.says'])
    const read = await get('/host/updates')
    expect(read.older['kehikot.says']).toContain('says is running older code than its checkout')
    expect(read.older['kehikot.says']).toContain('(run.sh)')
    /* Its own word replaces the host's record. */
    expect(read.stale).not.toHaveProperty(['kehikot.says'])
    expect((await get('/host/updates?fetch=1')).older['kehikot.says']).toContain('says is running older code')
  }, 30000)

  test('one that ends by itself after its files changed: it is started, on the new code', async () => {
    const before = pids('kehikot.ends')
    const { phases, last } = await press('kehikot.ends', (phase) => {
      if (phase === 'applying') setTimeout(() => void fetch(`http://127.0.0.1:${ports.get('kehikot.ends')}/die`, { method: 'POST' }), 2000)
    })
    expect(phases).toEqual(['updating', 'applying', 'restarting'])
    expect(last.done.module).toEqual({ ran: 'restarted' })
    expect(pids('kehikot.ends')).toHaveLength(before.length + 1)
    expect(said('kehikot.ends').at(-1)).toBe('two module-update')
    expect((await get('/host/updates')).stale).not.toHaveProperty(['kehikot.ends'])
  }, 30000)

  test('a copy of it running from somewhere else is not stopped', async () => {
    const before = pids('kehikot.twin')
    const { phases, last } = await press('kehikot.twin')
    expect(phases).toEqual(['updating', 'applying'])
    expect(last.done.module.ran).toBe('stale')
    expect(last.done.module).not.toHaveProperty('kept')
    expect(last.done.module.why).toContain(`is not running from ${made.get('kehikot.twin')!.dir}`)
    expect(pids('kehikot.twin')).toEqual(before)
    expect(said('kehikot.twin')).toEqual([])
    expect(await answers('kehikot.twin')).toBe(true)
    expect((await get('/host/updates')).stale['kehikot.twin']).toBe(last.done.module.why)
  }, 30000)

  test('one the host cannot start is not stopped either', async () => {
    const { phases, last } = await press('kehikot.noscript')
    expect(phases).toEqual(['updating', 'applying'])
    expect(last.done.module).toEqual({ ran: 'stale', why: `${made.get('kehikot.noscript')!.dir} has no run.sh. Every module is expected to ship one; that is all Kehikot needs to start it.` })
    expect(await answers('kehikot.noscript')).toBe(true)
    expect((await get('/host/updates')).stale['kehikot.noscript']).toBe(last.done.module.why)
  }, 30000)
})

describe('an update that does not happen', () => {
  test('refused: the reason is the answer, the job fails with it, and the module runs on', async () => {
    const { dir } = made.get('kehikot.dirty')!
    const head = git(dir, 'rev-parse', 'HEAD')
    const before = pids('kehikot.dirty')
    writeFileSync(join(dir, 'README.md'), 'edited\n')
    const { phases, last } = await press('kehikot.dirty')
    expect(phases).toEqual(['updating'])
    expect(last).toEqual({ error: 'dirty was not updated: there are uncommitted changes; commit or stash them first.' })
    expect(await job('kehikot.dirty')).toMatchObject({ step: 'failed', failed: { step: 'checkout', why: last.error } })
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(pids('kehikot.dirty')).toEqual(before)
    expect((await get('/host/updates')).progress).toEqual({})
  })

  test('two at a time; a third waits its turn, and cancelled before it, nothing of it changed', async () => {
    const running = [press('kehikot.first'), press('kehikot.second')]
    expect(await until(() => existsSync(at('probes', 'kehikot.first.json')) && existsSync(at('probes', 'kehikot.second.json')), 10000)).toBe(true)
    const third = press('kehikot.third')
    expect(await until(async () => (await get('/host/steps')).jobs['kehikot.third']?.detail === '2 ahead', 5000)).toBe(true)
    expect(await job('kehikot.third')).toMatchObject({ step: 'queued', steps: [] })
    /* Being updated already, whether running or waiting. */
    expect((await press('kehikot.third')).status).toBe(409)

    expect(await (await post('/host/steps/cancel', { id: 'kehikot.third' })).json()).toEqual({ cancelled: true })
    expect(await third).toEqual({ status: 200, phases: ['updating'], last: { error: 'Cancelled — kehikot.third was not changed.' } })
    expect(await job('kehikot.third')).toMatchObject({ step: 'failed', failed: { step: 'queued', why: 'Updating kehikot.third was cancelled before it started. Nothing was changed.' } })
    expect(git(made.get('kehikot.third')!.dir, 'rev-parse', 'HEAD')).not.toBe(made.get('kehikot.third')!.target)

    writeFileSync(at('gate'), '')
    for (const done of await Promise.all(running)) expect(done.last.done).toMatchObject({ installed: true, module: { ran: 'idle' } })
    /* And the turns are given back: it goes at once now. */
    expect((await press('kehikot.third')).last.done.module).toEqual({ ran: 'idle' })
  }, 30000)
})

describe('an installed copy', () => {
  /** The check beside its start has found its newer release, and said so. */
  const waits = (...ids: string[]) => until(() => ids.every((id) => log.includes(`kehikko: ${id} has v1.1.0 waiting`)), 30000)

  test('what a check beside its start found is what its update would do', async () => {
    expect(await waits('kehikot.level', 'kehikot.reaped', 'kehikot.built')).toBe(true)
    const { previews } = await get('/host/updates')
    /* Of the release, not of a branch; and one served ready-built is restarted for its page too. */
    expect(previews).toMatchObject({ 'kehikot.level': 'restart', 'kehikot.built': 'restart' })
  }, 40000)

  test('served ready-built: a change to its page alone stops it, builds it, and starts it', async () => {
    expect(await waits('kehikot.built')).toBe(true)
    const { phases, last } = await press('kehikot.built')
    expect(phases).toEqual(['updating', 'applying', 'preparing', 'restarting'])
    expect(last.done).toMatchObject({ changed: ['src/page.ts'], built: 'built', module: { ran: 'restarted' } })
    expect(await job('kehikot.built')).toMatchObject({ step: 'done', steps: ['queued', 'checkout', 'building', 'starting', 'waiting'] })
  }, 30000)

  test('a waiting release goes in while a press on Restart has it down', async () => {
    expect(await waits('kehikot.level')).toBe(true)
    const started = await post('/host/start', { module: 'kehikot.level' })
    expect(started.status).toBe(200)
    expect(log).toContain('kehikko: brought kehikot.level to v1.1.0 while it was stopped (1 files changed)')
    expect(said('kehikot.level').at(-1)).toBe('two module-restart')
    expect(git(made.get('kehikot.level')!.dir, 'describe', '--tags')).toBe('v1.1.0')
  }, 30000)

  test('and when the host stops it, nothing having used it: put in place, and not started', async () => {
    expect(await waits('kehikot.reaped')).toBe(true)
    const before = said('kehikot.reaped').length
    await post('/host/open', { page: 'the-page', kehikko: null })
    writeFileSync(at('clock'), String(180_000 + 6 * 60_000))
    await get('/host/modules')
    expect(await until(() => log.includes('kehikko: brought kehikot.reaped to v1.1.0 while it was stopped (1 files changed)'), 15000)).toBe(true)
    expect(log).toContain('kehikko: stopped kehikot.reaped — no open kehikko or project has had it for the grace period')
    expect(git(made.get('kehikot.reaped')!.dir, 'describe', '--tags')).toBe('v1.1.0')
    expect(said('kehikot.reaped')).toHaveLength(before)
    expect(await answers('kehikot.reaped')).toBe(false)
  }, 30000)

  test('kept up to date automatically: a press’s update, with its steps, said when it is done', async () => {
    /* Running, on no kehikko: it is restarted, and its new version does not come up. */
    await post('/host/start', { module: 'kehikot.autobreaks' })
    expect(await answers('kehikot.autobreaks')).toBe(true)
    expect((await post('/host/settings', { updates: { auto: true } })).ok).toBe(true)
    await get('/host/updates?fetch=1')
    expect(await until(async () => Object.keys((await get('/host/updates')).auto.updated).length > 0 && log.includes('could not update kehikot.autobreaks'), 20000)).toBe(true)
    const { auto, progress } = await get('/host/updates')
    expect(auto.updated).toMatchObject([{ id: 'kehikot.auto', from: '1.0.0', to: '1.1.0', major: false }])
    expect(progress).toEqual({})
    expect(await job('kehikot.auto')).toMatchObject({ kind: 'update', step: 'done' })
    expect(git(made.get('kehikot.auto')!.dir, 'describe', '--tags')).toBe('v1.1.0')
    expect(said('kehikot.auto')).toEqual([])

    expect(auto.waiting['kehikot.autobreaks']).toMatchObject({ until: 'retry', target: 'v1.1.0', detail: expect.stringContaining('was started and stopped again without answering') })
    expect(log).toContain('kehikko: could not update kehikot.autobreaks to v1.1.0 automatically: autobreaks was started and stopped again without answering.')
    expect(await job('kehikot.autobreaks')).toMatchObject({ step: 'failed' })
  }, 40000)
})
