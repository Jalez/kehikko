import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { launchCode, SECRET_REFUSAL, sessionCookie } from 'kehikot-module-protocol/serve'

import { UNLAUNCHED } from './launched.ts'

/**
 * The launch secret end to end (docs/launch-secret.md, "Proof"): a real host, required
 * (`KEHIKOT_LAUNCH_REQUIRE=1`), starting a real agent module and the terminal from their checkouts the
 * way it starts any kept module — so the secret reaches them through the host's own handoff
 * (`secretEnv`), not through this test. Then a local process with no key is refused at the host's
 * `/mcp`, on a host write, at the agent module's own `/mcp` and at the terminal's socket, while the
 * person's own Kehikot — the page with its cookie and nonce, a door carrying the key — is answered.
 *
 * It needs the two modules' checkouts, installed (`bun install`), so it runs only when told where they are:
 *
 *     KEHIKOT_E2E_AGENT_DIR=<kehikko-claude checkout> KEHIKOT_E2E_TERMINAL_DIR=<kehikko-terminal checkout> \
 *       bun test test/launch-e2e.test.ts
 *
 * Every request says `x-test-unlaunched`, so the suite's own carrying (`launched.ts`) adds nothing.
 */

const AGENT_DIR = process.env.KEHIKOT_E2E_AGENT_DIR ?? ''
const TERMINAL_DIR = process.env.KEHIKOT_E2E_TERMINAL_DIR ?? ''
const AGENT_ID = process.env.KEHIKOT_E2E_AGENT_ID ?? 'kehikot.claude'
const READY = Boolean(AGENT_DIR && TERMINAL_DIR)

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-launch-e2e-')))
const at = (name: string) => join(ROOT, name)
const bare = (headers: Record<string, string> = {}) => ({ [UNLAUNCHED]: '1', ...headers })
const json = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }
const LIST_TOOLS = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })

let api = ''
let page = ''
let agent = ''
let terminal = ''
let secret = ''
let child: ReturnType<typeof Bun.spawn> | null = null

/** A port nothing listens on now, from below the system's temporary range. */
async function freePort(from: number): Promise<number> {
  for (let port = from; port < from + 2000; port++) {
    const free = await new Promise<boolean>((done) => {
      const probe = createServer()
      probe.once('error', () => done(false))
      probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)))
    })
    if (free) return port
  }
  throw new Error('no free port')
}

/** Whether anything answers at `origin` yet (any status: a fenced door answering 401 is up). */
async function answers(origin: string): Promise<boolean> {
  try {
    await fetch(origin, { headers: bare(), signal: AbortSignal.timeout(1000) })
    return true
  } catch {
    return false
  }
}

async function until(what: string, ok: () => Promise<boolean>, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await ok()) return
    await Bun.sleep(250)
  }
  throw new Error(`${what} did not come up in ${ms} ms; logs are in ${at('logs')}`)
}

/** Open the terminal's socket with `headers`; true when the handshake was taken. */
function opens(headers: Record<string, string>): Promise<boolean> {
  return new Promise((done) => {
    const socket = new WebSocket(`${terminal.replace('http', 'ws')}/terminal`, { headers } as unknown as string[])
    const timer = setTimeout(() => done(false), 5000)
    socket.onopen = () => {
      clearTimeout(timer)
      socket.close()
      done(true)
    }
    socket.onerror = () => {
      clearTimeout(timer)
      done(false)
    }
  })
}

beforeAll(async () => {
  if (!READY) return
  const port = await freePort(23000)
  api = `http://127.0.0.1:${port}`
  page = `http://127.0.0.1:${port + 1}`
  agent = `http://127.0.0.1:${await freePort(port + 10)}`
  terminal = `http://127.0.0.1:${await freePort(Number(new URL(agent).port) + 10)}`
  for (const dir of ['project', 'modules', 'versions', 'installed', 'logs', 'launch', 'home']) mkdirSync(at(dir), { recursive: true })
  /* Kept registrations of the two checkouts: the host starts them itself, as it starts the person's. */
  writeFileSync(at(`modules/${AGENT_ID}.json`), JSON.stringify({ url: agent, dir: AGENT_DIR, keep: true }))
  writeFileSync(at('modules/kehikot.terminal.json'), JSON.stringify({ url: terminal, dir: TERMINAL_DIR, keep: true }))
  child = Bun.spawn(['bun', 'run', join(import.meta.dir, '..', 'server', 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
      HOME: at('home'),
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
      KEHIKOT_LAUNCH_REQUIRE: '1',
      KEHIKKO_SHELL_LAUNCH: '1',
      KEHIKOT_LAUNCH_SECRET: '',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  await until('the host', async () => (await fetch(`${api}/host/health`, { headers: bare() }).catch(() => null))?.ok === true, 20000)
  secret = readFileSync(at(`launch/${port}`), 'utf8').trim()
  await until('the agent module', () => answers(agent), 90000)
  await until('the terminal', () => answers(terminal), 90000)
}, 200000)

afterAll(async () => {
  child?.kill()
  await child?.exited
  /* The modules the host started are their own process groups; the host stops them on SIGTERM. */
  await Bun.sleep(1500)
  if (process.env.KEEP !== '1') rmSync(ROOT, { recursive: true, force: true })
})

describe.skipIf(!READY)('the launch, required, end to end: host, an agent module and the terminal', () => {
  test('a local process with no key is refused at the host’s /mcp, in the protocol’s words', async () => {
    const refused = await fetch(`${api}/mcp`, { method: 'POST', headers: bare(json), body: LIST_TOOLS })
    expect(refused.status).toBe(401)
    expect((await refused.json()).error).toBe(SECRET_REFUSAL)
  })

  test('…and on a host write, forged Origin or none', async () => {
    const none = await fetch(`${api}/host/place`, { method: 'POST', headers: bare(json), body: '{}' })
    expect(none.status).toBe(401)
    const forged = await fetch(`${api}/host/arranging`, { method: 'POST', headers: bare({ ...json, origin: page }), body: '{}' })
    expect(forged.status).toBe(401)
  })

  test('…at the agent module’s own /mcp: the host handed it the secret, so it fences its doors', async () => {
    const refused = await fetch(`${agent}/mcp`, { method: 'POST', headers: bare(json), body: LIST_TOOLS })
    expect(refused.status).toBe(401)
    const keyed = await fetch(`${agent}/mcp`, { method: 'POST', headers: bare({ ...json, authorization: `Bearer ${secret}` }), body: LIST_TOOLS })
    expect(keyed.status).toBe(200)
  })

  test('…and at the terminal’s socket, even with a perfect Origin; the key opens it', async () => {
    expect(await opens({ origin: terminal })).toBe(false)
    expect(await opens({ origin: terminal, authorization: `Bearer ${secret}` })).toBe(true)
  })

  test('the person’s own Kehikot works: the page lands, gets its nonce and writes; a keyed door is answered', async () => {
    const landed = await fetch(`${api}/?kehikot-launch=${launchCode(secret)}`, { headers: bare(), redirect: 'manual' })
    expect(landed.status).toBe(303)
    const cookie = sessionCookie(secret).split(';')[0]!
    const session = await fetch(`${api}/host/session`, { method: 'POST', headers: bare({ ...json, origin: page, cookie }), body: '{}' })
    const { nonce } = (await session.json()) as { nonce: string }
    const pressed = await fetch(`${api}/host/arranging`, { method: 'POST', headers: bare({ ...json, origin: page, cookie, 'x-kehikot-session': nonce }), body: '{}' })
    expect([401, 403]).not.toContain(pressed.status)
    const door = await fetch(`${api}/mcp`, { method: 'POST', headers: bare({ ...json, authorization: `Bearer ${secret}` }), body: LIST_TOOLS })
    expect(door.status).toBe(200)
  })
})
