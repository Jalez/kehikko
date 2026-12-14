import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { launchCode, sessionCookieName } from 'kehikot-module-protocol/serve'

import { UNLAUNCHED } from './launched.ts'

/**
 * The carry phase of the launch (docs/launch-secret.md, "The switch"): a host started with
 * `KEHIKOT_LAUNCH_REQUIRE=0` keeps its secret, lands the page and mints its nonces, but refuses no
 * caller for want of the key — it answers as a host before the launch did, and says in host.log, once
 * per route, what it would have refused. This is the release that is safe before any module carries the key.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-launch-carry-')))
const at = (name: string) => join(ROOT, name)

let port = 0
let api = ''
let secret = ''
let child: ReturnType<typeof Bun.spawn> | null = null

const bare = (headers: Record<string, string> = {}) => ({ [UNLAUNCHED]: '1', ...headers })
const json = { 'content-type': 'application/json' }

beforeAll(async () => {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  port = probe.port ?? 0
  probe.stop(true)
  api = `http://127.0.0.1:${port}`
  for (const dir of ['project', 'modules', 'versions', 'installed', 'logs', 'launch']) mkdirSync(at(dir), { recursive: true })
  child = Bun.spawn(['bun', 'run', join(import.meta.dir, '..', 'server', 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      CLAUDE_CONFIG: at('claude.json'),
      KEHIKOT_FRAME_DB: at('frame.sqlite'),
      KEHIKOT_MODULES_DIR: at('modules'),
      KEHIKOT_VERSIONS_DIR: at('versions'),
      KEHIKOT_INSTALLS_DIR: at('installed'),
      KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
      KEHIKOT_MY_MODULES: at('my-modules.json'),
      KEHIKOT_LOGS_DIR: at('logs'),
      KEHIKOT_LAUNCH_DIR: at('launch'),
      KEHIKOT_SEED_PROJECT: at('project'),
      KEHIKOT_OFFICIAL_LIST: 'off',
      KEHIKOT_ORIGIN: '',
      KEHIKOT_ORIGINS: '',
      KEHIKOT_LAUNCH_REQUIRE: '0',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${api}/host/health`, { headers: bare() })).ok) break
    } catch {
      /* Not up yet. */
    }
    await Bun.sleep(100)
  }
  secret = readFileSync(at(`launch/${port}`), 'utf8').trim()
}, 30000)

afterAll(async () => {
  child?.kill()
  await child?.exited
  rmSync(ROOT, { recursive: true, force: true })
})

describe('a host carrying the launch without requiring it', () => {
  test('keeps its secret 0600, as a requiring host does', () => {
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(statSync(at(`launch/${port}`)).mode & 0o777).toBe(0o600)
  })

  test('answers a program with no key at /mcp and on reads, as before the launch', async () => {
    const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    const mcp = await fetch(`${api}/mcp`, { method: 'POST', headers: bare({ ...json, accept: 'application/json, text/event-stream' }), body: call })
    expect(mcp.status).toBe(200)
    expect((await fetch(`${api}/host/canvases`, { headers: bare() })).status).toBe(200)
  })

  test('still lands the page with its cookie and mints its nonce', async () => {
    const landed = await fetch(`${api}/?kehikot-launch=${launchCode(secret)}`, { headers: bare(), redirect: 'manual' })
    expect(landed.status).toBe(303)
    expect(landed.headers.get('set-cookie')).toStartWith(`${sessionCookieName(secret)}=`)
  })

  test('says once in host.log what it would have refused, and nothing of the secret', async () => {
    await fetch(`${api}/host/canvases`, { headers: bare() })
    await Bun.sleep(300)
    const logs = readdirSync(at('logs'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
      .join('\n')
    const lines = logs.split('\n').filter((line) => line.includes('would refuse GET /host/canvases'))
    expect(lines).toHaveLength(1)
    expect(logs).toContain('would refuse POST /mcp')
    expect(logs).not.toContain(secret)
  })
})
