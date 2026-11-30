import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HOLD_CHECK_MS } from '../server/modules/restartHold.ts'

/**
 * A held restart whose holder goes away, on a running host: a host started as the app starts it, and two
 * real work queues (`test/fixtures/restart-hold/module.ts`) that both hold restarts. What is here is what
 * only the running host puts together: its own states of the module that holds, the timer, the restart
 * that goes, what is said in the Inbox, and a late answer from the queue. The rules are
 * `restart-hold.test.ts`.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-restart-hold-')))
const at = (...parts: string[]) => join(ROOT, ...parts)
const MODULE = join(import.meta.dir, 'fixtures', 'restart-hold', 'module.ts')
/** Registered, placed and started with the later id first. */
const IDS = ['kehikot.zed', 'kehikot.able'] as const
type Id = (typeof IDS)[number]
const RESTART = at('restart')

let api = ''
let page: Record<string, string> = {}
let host: ReturnType<typeof Bun.spawn> | null = null
let project = 0
const ports = new Map<Id, number>()
const closing = new AbortController()

/** One the system gave, never one the app or its modules use. */
function freePort(): number {
  for (;;) {
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = probe.port ?? 0
    probe.stop(true)
    if (port < 20_000 || port > 21_999) return port
  }
}

async function until(done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await done()) return true
    await Bun.sleep(100)
  }
  return false
}

const post = (path: string, body: unknown) => fetch(`${api}${path}`, { method: 'POST', headers: page, body: JSON.stringify(body) })
const own = (id: Id, path: string) => `http://127.0.0.1:${ports.get(id)}${path}`
const pidOf = (id: Id) => Number(readFileSync(at('pids', id), 'utf8').trim())
const state = async () => (await (await fetch(`${api}/host/restart/state`)).json()) as { held: { by: string } | null; go: { version: string } | null }
const heldBy = async (id: Id) => (await (await fetch(own(id, '/held'))).json()) as string[]
const said = async () => JSON.stringify(await (await fetch(`${api}/host/inbox/log?project=${project}&limit=100`)).json())
/** Up, by the host's reading, and the process at its address is the one this host started. */
async function up(): Promise<boolean> {
  const { presences } = (await (await fetch(`${api}/host/modules?fresh=1`)).json()) as { presences: { id: string; condition: string }[] }
  if (!IDS.every((id) => presences.some((one) => one.id === id && one.condition === 'ready'))) return false
  for (const id of IDS) if (Number(await (await fetch(own(id, '/pid'))).text()) !== pidOf(id)) throw new Error(`another process answers for ${id}`)
  return true
}

beforeAll(async () => {
  for (const dir of ['home', 'project', 'registry', 'versions', 'installed', 'logs', 'pids', 'src']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('claude.json'), '{}')
  for (const id of IDS) {
    const dir = at('src', id)
    mkdirSync(dir)
    writeFileSync(join(dir, 'run.sh'), `#!/bin/sh\necho $$ > "${at('pids', id)}"\nexec "${process.execPath}" "${MODULE}" "${id}"\n`)
    chmodSync(join(dir, 'run.sh'), 0o755)
    ports.set(id, freePort())
    writeFileSync(at('registry', `${id}.json`), JSON.stringify({ id, url: `http://127.0.0.1:${ports.get(id)}`, dir }))
  }
  const port = freePort()
  api = `http://127.0.0.1:${port}`
  page = { origin: `http://127.0.0.1:${port + 1}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
  host = Bun.spawn([process.execPath, 'run', join(import.meta.dir, '..', 'server', 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      HOME: at('home'),
      PORT: String(port),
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
      KEHIKKO_RESTART_FILE: RESTART,
      KEHIKOT_ORIGIN: '',
      KEHIKOT_ORIGINS: '',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  if (!(await until(async () => (await fetch(`${api}/host/health`).catch(() => null))?.ok === true, 20_000)) || host.exitCode !== null) throw new Error('the host did not come up')
  const canvas = ((await (await fetch(`${api}/host/canvases`)).json()) as { canvases: { id: number; project: number }[] }).canvases[0]!
  project = canvas.project
  const placements = IDS.map((i, n) => ({ i, x: n * 4, y: 0, w: 4, h: 4 }))
  if (!(await fetch(`${api}/host/canvases/${canvas.id}`, { method: 'PATCH', headers: page, body: JSON.stringify({ placements }) })).ok) throw new Error('placing the modules')
  const stream = await fetch(`${api}/host/watch?page=the-page&kehikko=${canvas.id}`, { headers: page, signal: closing.signal })
  void stream.text().catch(() => null)
  await post('/host/open', { page: 'the-page', kehikko: canvas.id })
  if (!(await until(up, 20_000))) throw new Error('the modules did not come up')
}, 60_000)

afterAll(async () => {
  closing.abort()
  host?.kill('SIGTERM')
  await host?.exited
  for (const id of IDS) {
    try {
      process.kill(pidOf(id), 'SIGKILL')
    } catch {
      /* Gone already. */
    }
  }
  rmSync(ROOT, { recursive: true, force: true })
})

describe('a held restart, on a running host', () => {
  const WITHIN = HOLD_CHECK_MS + 10_000
  let token = ''

  test('the first by id holds it, and a check finds it there', async () => {
    const asked = (await (await post('/host/restart/queue', { reason: 'app-update', version: '9.9.9' })).json()) as { held: boolean; restart: { by: string } }
    expect(asked).toMatchObject({ held: true, restart: { by: 'able' } })
    token = (await heldBy('kehikot.able'))[0]!
    await Bun.sleep(HOLD_CHECK_MS + 1_000)
    expect(await state()).toMatchObject({ held: { by: 'able' }, go: null })
  }, 40_000)

  test('it is stopped: the update goes, once, and the Inbox says why; the other is never asked', async () => {
    expect((await post('/host/stop-module', { module: 'kehikot.able' })).status).toBe(200)
    let go: unknown = null
    expect(await until(async () => Boolean((go = (await state()).go)), WITHIN)).toBe(true)
    expect(go).toEqual({ version: '9.9.9' })
    expect(await state()).toEqual({ held: null, go: null })
    expect(await said()).toContain('able stopped, so the restart goes now.')
    expect(await heldBy('kehikot.zed')).toEqual([])
    /* An update is the page's to apply: the host itself restarts nothing. */
    expect(existsSync(RESTART)).toBe(false)
  }, 40_000)

  test('started again, its late release is of a restart nobody holds, and nothing goes a second time', async () => {
    expect((await post('/host/start', { module: 'kehikot.able' })).status).toBe(200)
    expect(await until(up, 20_000)).toBe(true)
    const late = await (await fetch(own('kehikot.able', '/release'), { method: 'POST', body: JSON.stringify({ token, go: true }) })).json()
    expect(late).toMatchObject({ ok: true, data: { outcome: 'unknown' } })
    expect(await state()).toEqual({ held: null, go: null })
  }, 40_000)

  test('it no longer holds restarts: the plain restart is asked of the app', async () => {
    expect(await (await post('/host/restart/queue', { reason: 'app-restart' })).json()).toMatchObject({ held: true, restart: { by: 'able' } })
    expect(existsSync(RESTART)).toBe(false)
    await fetch(own('kehikot.able', '/withdraw'), { method: 'POST' })
    expect(await until(() => existsSync(RESTART), WITHIN)).toBe(true)
    const once = readFileSync(RESTART, 'utf8')
    expect(await said()).toContain('able no longer holds restarts, so the restart goes now.')
    await Bun.sleep(HOLD_CHECK_MS + 1_000)
    expect(readFileSync(RESTART, 'utf8')).toBe(once)
  }, 60_000)
})
