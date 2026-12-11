import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { Host } from '../behaviour/harness/host.ts'

/*
 * #707: after the app restarted, the module doors a running conversation held stayed shut — 503 "nothing answers at …"
 * from the host's own door, though the module could be started and the release notes promise a door call starts it.
 *
 * A door call that finds nothing answering asks the host to start the module (`doorWake`, #678). The host judged that
 * from the last sweep's registrations (`book.registered`), and a restarted host has none until its first sweep ends —
 * seconds, with every module asked at once and one still starting holding its manifest for 2.5 s. Until then every door
 * call was "not registered", and was refused with the bare 503.
 *
 * Here, on a real host with a module that does not answer its manifest (so the first sweep is slow) and a module that
 * is registered with its folder but not running: the first call at its stable door (`/m/<id>/mcp`) starts it and is
 * answered by it, on a fresh host and again after a restart with the module stopped.
 */

const ID = 'kehikot.doorwake'
const STANDIN = join(import.meta.dir, 'fixtures', 'standin', 'server.ts')

let host: Host
/** A registered module whose server holds every request and never answers: a module still starting. */
let hung: ReturnType<typeof Bun.serve>
let modulePort = 0
let pidFile = ''

/** One the system gave, never one the app or its modules use. */
function freePort(): number {
  for (;;) {
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = probe.port ?? 0
    probe.stop(true)
    if (port < 20_000 || port > 21_999) return port
  }
}

async function call(): Promise<{ status: number; body: { result?: { module?: string; pid?: number }; error?: { message?: string } } }> {
  const answer = await fetch(`${host.api}/m/${ID}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  return { status: answer.status, body: (await answer.json().catch(() => ({}))) as never }
}

async function moduleAnswers(): Promise<boolean> {
  return fetch(`http://127.0.0.1:${modulePort}/healthz`).then((one) => one.ok, () => false)
}

/** The module's process, gone: as the host before stops every module on its way out. */
async function stopTheModule(): Promise<void> {
  if (existsSync(pidFile)) {
    try {
      process.kill(Number(readFileSync(pidFile, 'utf8').trim()), 'SIGKILL')
    } catch {
      /* Gone already. */
    }
  }
  const until = Date.now() + 10_000
  while (Date.now() < until && (await moduleAnswers())) await Bun.sleep(50)
}

beforeAll(async () => {
  host = new Host('module-door-restart')
  host.port = freePort()
  hung = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Promise<Response>(() => {}) })
  writeFileSync(join(host.root, 'modules', 'kehikot.starting.json'), JSON.stringify({ url: `http://127.0.0.1:${hung.port}`, keep: true }))
  /* Registered as an install writes one, with its folder and run.sh, and not running. */
  modulePort = freePort()
  const dir = join(host.root, 'src', ID)
  mkdirSync(dir, { recursive: true })
  pidFile = join(host.root, `${ID}.pid`)
  const origins = [`http://127.0.0.1:${host.port + 1}`, host.api].join(' ')
  writeFileSync(join(dir, 'run.sh'), `#!/bin/sh\necho $$ > "${pidFile}"\nexec "${process.execPath}" "${STANDIN}" "${ID}" "Door wake" "${modulePort}" "${origins}"\n`)
  chmodSync(join(dir, 'run.sh'), 0o755)
  writeFileSync(join(host.root, 'modules', `${ID}.json`), JSON.stringify({ id: ID, url: `http://127.0.0.1:${modulePort}`, dir }))
}, 30_000)

afterAll(async () => {
  await host.stop()
  await stopTheModule()
  hung.stop(true)
})

describe('a module door after a restart (#707)', () => {
  test('on a fresh host, before its first sweep has ended, the first door call starts the module and is answered by it', async () => {
    await host.start()
    expect(await moduleAnswers()).toBe(false)
    const answered = await call()
    expect(answered.body.error?.message ?? '').not.toContain('nothing answers')
    expect(answered.status).toBe(200)
    expect(answered.body.result?.module).toBe(ID)
  }, 60_000)

  test('after a restart with the module stopped, the first door call starts it again and is answered by it', async () => {
    await host.restart()
    await stopTheModule()
    expect(await moduleAnswers()).toBe(false)
    const answered = await call()
    expect(answered.body.error?.message ?? '').not.toContain('nothing answers')
    expect(answered.status).toBe(200)
    expect(answered.body.result?.module).toBe(ID)
  }, 60_000)
})
