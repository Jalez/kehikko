import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { frameOrderIn, type FrameOrder } from '../src/host/canvasesClient.ts'

/**
 * `reload_container` on a running host: a host started as the app starts it, real module processes
 * (`test/fixtures/reload/module.ts`), an agent's call at the door, and a window that is a stream and
 * the page's own requests. What is here is what only the running host puts together: whose process is
 * calling, what a module's server is running, the person's rule, and the order down the window's own
 * stream. The rules are `frame-reload.test.ts`, the tool `reload-container.test.ts`.
 *
 * One host for the whole file. The modules are on the open kehikko and started by the host.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-reload-host-')))
const at = (...parts: string[]) => join(ROOT, ...parts)
const MODULE = join(import.meta.dir, 'fixtures', 'reload', 'module.ts')
const IDS = ['kehikot.plain', 'kehikot.shells', 'kehikot.agents', 'kehikot.holder'] as const
type Id = (typeof IDS)[number]
const WHY = 'the list is stuck'

let api = ''
let page: Record<string, string> = {}
let host: ReturnType<typeof Bun.spawn> | null = null
let kehikko = 0
const ports = new Map<Id, number>()
const spawned: number[] = []
const orders: FrameOrder[] = []
const closing = new AbortController()

function freePort(): number {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port ?? 0
  probe.stop(true)
  return port
}

async function until(done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await done()) return true
    await Bun.sleep(50)
  }
  return false
}

const post = (path: string, body: unknown, headers = page) => fetch(`${api}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
const pidOf = (id: Id) => Number(readFileSync(at('pids', id), 'utf8').trim())
const tell = (id: Id, path: string, body: unknown = {}) => fetch(`http://127.0.0.1:${ports.get(id)}${path}`, { method: 'POST', body: JSON.stringify(body) })
const ask = (module: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'reload_container', arguments: { kehikko, module, reason: WHY } } })
interface Answered {
  result: { content: { text: string }[]; isError?: boolean }
}
const heard = (answer: Answered) => ({ text: answer.result.content[0]!.text, failed: answer.result.isError === true })
const reload = async (module: string) => heard((await (await fetch(`${api}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ask(module)) })).json()) as Answered)
const reloads = (module: string) => orders.filter((one) => one.module === module && one.do === 'reload').length

beforeAll(async () => {
  for (const dir of ['project', 'registry', 'versions', 'installed', 'logs', 'pids', 'src']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('claude.json'), '{}')
  for (const id of IDS) {
    const dir = at('src', id)
    mkdirSync(dir)
    writeFileSync(join(dir, 'run.sh'), `#!/bin/sh\necho $$ > "${at('pids', id)}"\nexec bun "${MODULE}" "${id}"${id === 'kehikot.holder' ? ' holds' : ''}\n`)
    chmodSync(join(dir, 'run.sh'), 0o755)
    ports.set(id, freePort())
    writeFileSync(at('registry', `${id}.json`), JSON.stringify({ id, url: `http://127.0.0.1:${ports.get(id)}`, dir }))
  }
  const port = freePort()
  api = `http://127.0.0.1:${port}`
  page = { origin: `http://127.0.0.1:${port + 1}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
  host = Bun.spawn(['bun', 'run', join(import.meta.dir, '..', 'server', 'server.ts')], {
    cwd: join(import.meta.dir, '..'),
    env: {
      ...process.env,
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
      KEHIKKO_RESTART_FILE: at('restart'),
      KEHIKOT_ORIGIN: '',
      KEHIKOT_ORIGINS: '',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  if (!(await until(async () => (await fetch(`${api}/host/health`).catch(() => null))?.ok === true, 20000))) throw new Error('the host did not come up')
  kehikko = ((await (await fetch(`${api}/host/canvases`)).json()) as { canvases: { id: number }[] }).canvases[0]!.id
  const placements = IDS.map((i, n) => ({ i, x: n * 4, y: 0, w: 4, h: 4 }))
  if (!(await fetch(`${api}/host/canvases/${kehikko}`, { method: 'PATCH', headers: page, body: JSON.stringify({ placements }) })).ok) throw new Error('placing the modules')

  /* The window: its stream, what it has open, its headers, and its answer to an order. */
  const stream = await fetch(`${api}/host/watch?page=the-page&kehikko=${kehikko}`, { headers: page, signal: closing.signal })
  void (async () => {
    const decoder = new TextDecoder()
    let text = ''
    for await (const chunk of stream.body as unknown as AsyncIterable<Uint8Array>) {
      text += decoder.decode(chunk, { stream: true })
      for (let end = text.indexOf('\n\n'); end >= 0; end = text.indexOf('\n\n')) {
        const line = text.slice(0, end)
        text = text.slice(end + 2)
        const order = line.startsWith('data: ') ? frameOrderIn((JSON.parse(line.slice(6)) as { frame?: unknown }).frame, 'the-page') : null
        if (!order) continue
        orders.push(order)
        const frame = { framed: true, focused: false, used: false, greeted: true, large: false, running: false }
        void post('/host/pressed', { page: 'the-page', id: order.id, ok: true, why: '', frame, ...(order.do === 'reload' ? { reloaded: { ms: 900 } } : {}) })
      }
    }
  })().catch(() => null)
  await post('/host/open', { page: 'the-page', kehikko })
  await post('/host/headers', { page: 'the-page', kehikko, at: Date.now(), headers: {} })
  const up = async () => {
    const { presences } = (await (await fetch(`${api}/host/modules?fresh=1`)).json()) as { presences: { id: string; condition: string }[] }
    return IDS.every((id) => presences.some((one) => one.id === id && one.condition === 'ready'))
  }
  if (!(await until(up, 20000))) throw new Error('the modules did not come up')
}, 60000)

afterAll(async () => {
  closing.abort()
  for (const pid of spawned) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* Gone already. */
    }
  }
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

describe('reload_container, on a running host', () => {
  test('the window is ordered to, and the module’s server is not touched', async () => {
    const before = pidOf('kehikot.plain')
    const done = await reload('kehikot.plain')
    expect(done.text).toContain('Reloaded plain’s page on kehikko')
    expect(done.failed).toBe(false)
    expect(orders.map((one) => [one.do, one.module, one.by, one.reason])).toEqual([['look', 'kehikot.plain', 'an agent', WHY], ['reload', 'kehikot.plain', 'an agent', WHY]])
    expect(pidOf('kehikot.plain')).toBe(before)
    process.kill(before, 0)
    expect((await reload('kehikot.plain')).text).toContain('less than a minute ago')
  }, 20000)

  test('a module whose server runs a program is refused by its name, whatever it declares; and not once that has ended', async () => {
    const pid = Number(await (await tell('kehikot.shells', '/spawn')).text())
    spawned.push(pid)
    const done = await reload('kehikot.shells')
    expect(done).toMatchObject({ failed: true })
    expect(done.text).toContain('shells is running sleep, and Kehikot cannot tell whether a reload of its page would end it.')
    expect(reloads('kehikot.shells')).toBe(0)
    process.kill(pid, 0)
    process.kill(pid, 'SIGKILL')
    /* One whose parent has gone is in its group all the same. */
    const orphan = Number(await (await tell('kehikot.shells', '/orphan')).text())
    spawned.push(orphan)
    expect((await reload('kehikot.shells')).text).toContain('is running sleep')
    process.kill(orphan, 'SIGKILL')
    expect(await until(async () => !(await reload('kehikot.shells')).failed, 5000)).toBe(true)
    expect(reloads('kehikot.shells')).toBe(1)
  }, 20000)

  test('a module that says it holds live sessions is refused, whatever it runs', async () => {
    expect((await reload('kehikot.holder')).text).toContain('holder holds live sessions')
    expect(reloads('kehikot.holder')).toBe(0)
  }, 20000)

  test('a call from inside a module’s own process cannot reload that module', async () => {
    const own = heard((await (await tell('kehikot.agents', '/ask', { url: `${api}/mcp`, body: ask('kehikot.agents') })).json()) as Answered)
    expect(own).toMatchObject({ failed: true })
    expect(own.text).toContain('This conversation runs in agents, so it cannot reload it.')
    expect(reloads('kehikot.agents')).toBe(0)
    /* From elsewhere it is like any other. */
    expect((await reload('kehikot.agents')).failed).toBe(false)
  }, 20000)

  test('the person’s rule is read at the call; a program may not write it', async () => {
    expect((await post('/host/agent-reload', { module: 'kehikot.plain', reload: 'never' }, { 'content-type': 'application/json' } as typeof page)).status).toBe(403)
    expect((await reload('kehikot.plain')).text).toContain('less than a minute ago')
    expect(await (await post('/host/agent-reload', { module: 'kehikot.plain', reload: 'never' })).json()).toEqual({ module: 'kehikot.plain', reload: 'never' })
    expect((await reload('kehikot.plain')).text).toContain('does not let agents reload plain')
    expect(await (await fetch(`${api}/host/agent-reload?module=kehikot.plain`)).json()).toEqual({ module: 'kehikot.plain', reload: 'never' })
  }, 20000)
})
