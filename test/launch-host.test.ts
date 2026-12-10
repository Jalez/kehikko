import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { launchCode, SECRET_REFUSAL, SESSION_REFUSAL, sessionCookie, sessionCookieName } from 'kehikot-module-protocol/serve'

import { UNLAUNCHED } from './launched.ts'

/**
 * The launch secret on a running host (protocol 2.148.0): it is written 0600 before the host answers,
 * every refusal on the wire says the protocol's sentence and changes nothing, the page is let in by
 * the launch code, and none of the secret, the code or the cookie reaches the host's or the page's log.
 * Every request here says `x-test-unlaunched`, so the suite's own carrying (`launched.ts`) adds nothing.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-launch-host-')))
const at = (name: string) => join(ROOT, name)

let port = 0
let api = ''
let page = ''
let secret = ''
let stdout = ''
let child: ReturnType<typeof Bun.spawn> | null = null

const bare = (headers: Record<string, string> = {}) => ({ [UNLAUNCHED]: '1', ...headers })
const json = { 'content-type': 'application/json' }

beforeAll(async () => {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  port = probe.port ?? 0
  probe.stop(true)
  api = `http://127.0.0.1:${port}`
  page = `http://127.0.0.1:${port + 1}`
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
      /* Another host's secret, inherited: dropped, never used or passed on. */
      KEHIKOT_LAUNCH_SECRET: 'x'.repeat(43),
    },
    stdout: 'pipe',
    stderr: 'ignore',
  })
  void (async () => {
    const reader = (child!.stdout as ReadableStream<Uint8Array>).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      stdout += new TextDecoder().decode(value)
    }
  })()
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${api}/host/health`, { headers: bare() })).ok) break
    } catch {
      /* Not up yet. */
    }
    await Bun.sleep(100)
  }
  secret = readFileSync(at(`launch/${port}`), 'utf8')
}, 30000)

afterAll(async () => {
  child?.kill()
  await child?.exited
  rmSync(ROOT, { recursive: true, force: true })
})

describe('a running host and its launch secret', () => {
  test('kept 0600 in launch/<port> before /host/health answers, and not the one it inherited', () => {
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(secret).not.toBe('x'.repeat(43))
    expect(statSync(at(`launch/${port}`)).mode & 0o777).toBe(0o600)
    expect(statSync(at('launch')).mode & 0o777).toBe(0o700)
  })

  test('/host/health answers anyone; every other read wants the secret or the cookie', async () => {
    expect((await fetch(`${api}/host/health`, { headers: bare() })).status).toBe(200)
    const refused = await fetch(`${api}/host/modules`, { headers: bare() })
    expect(refused.status).toBe(401)
    expect(refused.headers.get('www-authenticate')).toContain('Bearer')
    expect(await refused.json()).toMatchObject({ ok: false, refused: 'secret', error: SECRET_REFUSAL })
    const asPage = await fetch(`${api}/host/canvases`, { headers: bare({ 'sec-fetch-site': 'same-origin' }) })
    expect(await asPage.json()).toMatchObject({ refused: 'secret', error: SESSION_REFUSAL })
    expect((await fetch(`${api}/host/canvases`, { headers: bare({ authorization: `Bearer ${secret}` }) })).status).toBe(200)
    expect((await fetch(`${api}/host/canvases`, { headers: bare({ cookie: sessionCookie(secret).split(';')[0]! }) })).status).toBe(200)
  })

  test('/mcp: refused without the bearer in the protocol’s words, answered with it', async () => {
    const call = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    const refused = await fetch(`${api}/mcp`, { method: 'POST', headers: bare(json), body: call })
    expect(refused.status).toBe(401)
    expect((await refused.json()).error).toBe(SECRET_REFUSAL)
    const answered = await fetch(`${api}/mcp`, { method: 'POST', headers: bare({ ...json, authorization: `Bearer ${secret}` }), body: call })
    expect(answered.status).toBe(200)
  })

  test('a forged Origin on PAGE_ONLY routes is refused and changes nothing; the page with cookie and nonce is answered', async () => {
    const trackers = at('project/.kehikot/host/trackers.json')
    const body = JSON.stringify({ project: 1, add: { kind: 'github', repo: 'a/b' } })
    for (const path of ['/host/trackers', '/host/mine/install']) {
      const forged = await fetch(`${api}${path}`, { method: 'POST', headers: bare({ ...json, origin: page }), body })
      expect(forged.status).toBe(401)
      expect((await forged.json()).refused).toBe('secret')
    }
    expect(existsSync(trackers)).toBe(false)
    const cookie = sessionCookie(secret).split(';')[0]!
    const noNonce = await fetch(`${api}/host/arranging`, { method: 'POST', headers: bare({ ...json, origin: page, cookie }), body: '{}' })
    expect((await noNonce.json()).refused).toBe('nonce')
    const session = await fetch(`${api}/host/session`, { method: 'POST', headers: bare({ ...json, origin: page, cookie }), body: '{}' })
    const { nonce } = (await session.json()) as { nonce: string }
    expect(typeof nonce).toBe('string')
    const pressed = await fetch(`${api}/host/arranging`, { method: 'POST', headers: bare({ ...json, origin: page, cookie, 'x-kehikot-session': nonce }), body: '{}' })
    expect([401, 403]).not.toContain(pressed.status)
  })

  test('the page opened with the launch code gets the cookie and is sent on to the page without the code', async () => {
    const landed = await fetch(`${api}/?open=1&kehikot-launch=${launchCode(secret)}`, { headers: bare(), redirect: 'manual' })
    expect(landed.status).toBe(303)
    expect(landed.headers.get('location')).toBe(`${page}/?open=1`)
    expect(landed.headers.get('set-cookie')).toStartWith(`${sessionCookieName(secret)}=`)
    const wrong = await fetch(`${api}/?kehikot-launch=wrong`, { headers: bare(), redirect: 'manual' })
    expect(wrong.status).toBe(303)
    expect(wrong.headers.get('set-cookie')).toBeNull()
  })

  test('the address is printed on the terminal; nothing of the launch reaches a log', async () => {
    expect(stdout).toContain(`/?kehikot-launch=${launchCode(secret)}`)
    expect(stdout).not.toContain(secret)
    const cookieValue = sessionCookie(secret).split(';')[0]!.split('=')[1]!
    /* What the host and the page wrote by now, after every request above. */
    await Bun.sleep(200)
    for (const name of readdirSync(at('logs'))) {
      const text = readFileSync(join(at('logs'), name), 'utf8')
      expect(text, name).not.toContain(secret)
      expect(text, name).not.toContain(launchCode(secret))
      expect(text, name).not.toContain(cookieValue)
    }
  })
})
