import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { WELL_KNOWN } from 'kehikot-module-protocol'

import { ADDRESS_CHECK_PATH, frameOriginFor, machineBaseFor } from '@/shared/moduleAddress.ts'
import { ownHosts } from '../server/guard.ts'
import { peerOf, startRelay, type ModuleRelay } from '../server/modules/relay.ts'
import { lookup, PEER_HEADER, RELAY_HEADER, type RelayReceived, type RoutingTable } from '../server/modules/relayFront.ts'
import { quantile, typingWhileBlocked } from './fixtures/relay/harness.ts'

/**
 * The module relay on a thread of its own (`server/modules/relayFront.ts`): a module's terminal
 * never waits on the host's main thread, and everything else behaves as it did on the main thread.
 */

const ROOT = join(import.meta.dir, '..')
const ID = 'kehikot.example'

const stops: Array<() => void> = []
afterEach(() => {
  for (const stop of stops.splice(0).reverse()) {
    try {
      stop()
    } catch {
      /* Already stopped. */
    }
  }
})

describe('typing while the main thread is blocked', () => {
  test('through the relay’s own thread, every echo is back in under 20 ms (p99) during a 2 s stall', async () => {
    const typed = await typingWhileBlocked('thread', { blockMs: 2_000 })
    /* The typist kept typing through the stall: about one keystroke every 10 ms. */
    expect(typed.during.length).toBeGreaterThan(100)
    expect(quantile(typed.during, 0.99)).toBeLessThan(20)
    expect(typed.all.every(Number.isFinite)).toBe(true)
  }, 20_000)

  test('the control: relayed on the main thread, as before, the echoes wait for the stall', async () => {
    const typed = await typingWhileBlocked('main', { blockMs: 2_000 })
    expect(typed.during.length).toBeGreaterThan(100)
    /* A keystroke sent at the start of the stall waits nearly all of it. */
    expect(Math.max(...typed.during)).toBeGreaterThan(1_500)
  }, 20_000)
})

/** A module that answers its manifest and one JSON route; a host main listener that says what it received. */
async function aRelay(options: { table?: (origin: string) => RoutingTable; target?: () => Promise<{ origin: string; token: string | null } | null> } = {}) {
  const module = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === WELL_KNOWN) return Response.json({ id: ID })
      if (path === '/api/echo') return Response.json({ ok: true, host: request.headers.get('host'), origin: request.headers.get('origin') })
      return new Response('Not found', { status: 404 })
    },
  })
  stops.push(() => module.stop(true))
  const origin = `http://127.0.0.1:${module.port}`
  let secret: string | null = null
  const seen: Array<{ path: string; host: string | null; peer: { address: string; port: number } | null; relayHeaders: boolean; body: string }> = []
  const main = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request, srv) {
      const peer = peerOf(request, srv, secret)
      const relayHeaders = request.headers.has(RELAY_HEADER) || request.headers.has(PEER_HEADER)
      seen.push({ path: new URL(request.url).pathname, host: request.headers.get('host'), peer, relayHeaders, body: await request.text() })
      return new Response('the main thread')
    },
  })
  stops.push(() => main.stop(true))
  const port = main.port!
  const heard: RelayReceived[] = []
  const calls: unknown[] = []
  const asked: Array<{ id: string; fresh: boolean }> = []
  const started = await startRelay({
    port,
    check: 'the-check',
    own: ownHosts(port, []),
    table: options.table?.(origin) ?? { modules: { [ID]: { origin, token: null } }, versions: [] },
    target: async (wanted, fresh) => {
      asked.push({ id: wanted.id, fresh })
      return options.target ? options.target() : { origin, token: null }
    },
    heard: (made, received) => {
      calls.push(...made)
      heard.push(...received)
    },
    log: { write: () => {} },
    lost: () => {},
  })
  if (!started.ok) throw new Error(started.why)
  const relay: ModuleRelay = started.relay
  stops.push(() => relay.stop())
  secret = relay.secret
  return { port, origin, relay, seen, heard, calls, asked }
}

/** Wait until `ready` says so, a few ms at a time. */
async function until(ready: () => boolean, ms = 2_000): Promise<void> {
  const end = Date.now() + ms
  while (!ready() && Date.now() < end) await Bun.sleep(10)
}

describe('what the relay’s thread answers, and what it hands on', () => {
  test('a frame’s request is answered by the module, with Host and Origin rewritten as before, and filed in the record', async () => {
    const { port, origin, heard, calls } = await aRelay()
    const frame = frameOriginFor(ID, port)!
    const answer = await fetch(`${frame}/api/echo`, { headers: { origin: frame } })
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ ok: true, host: new URL(origin).host, origin })
    await until(() => heard.length > 0 && calls.length > 0)
    expect(heard[0]).toMatchObject({ method: 'GET', status: 200, tag: { reason: 'a module’s page asks its own server' } })
    expect(heard[0]!.headers.origin).toBe(frame)
    /* Its own calls (the manifest it asked, the request it forwarded) are handed over too. */
    expect(calls.length).toBeGreaterThan(0)
  })

  test('the page’s self-check under a frame name is answered on the relay’s thread', async () => {
    const { port } = await aRelay()
    const answer = await fetch(`${frameOriginFor(ID, port)}${ADDRESS_CHECK_PATH}`)
    expect(await answer.json()).toEqual({ host: 'the-check' })
  })

  test('anything else on ::1 is forwarded to the main thread with its Host kept and its real client said', async () => {
    const { port, seen } = await aRelay()
    const answer = await fetch(`http://[::1]:${port}/host/health`, { headers: { host: `localhost:${port}` } })
    expect(await answer.text()).toBe('the main thread')
    expect(seen).toHaveLength(1)
    expect(seen[0]!.host).toBe(`localhost:${port}`)
    /* The client the relay accepted (on ::1), not the relay's own connection; the headers are gone before any route. */
    expect(seen[0]!.peer?.address).toBe('::1')
    expect(seen[0]!.relayHeaders).toBe(false)
  })

  test('a door call at a program’s address is the main thread’s (it may hold or wake the module)', async () => {
    const { port, seen } = await aRelay()
    const door = machineBaseFor(ID, port).replace('127.0.0.1', '[::1]')
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const answer = await fetch(`${door}/mcp`, { method: 'POST', body, headers: { 'content-type': 'application/json' } })
    expect(await answer.text()).toBe('the main thread')
    expect(seen.map((one) => one.path)).toEqual([`${new URL(machineBaseFor(ID, port)).pathname}/mcp`])
    /* The body arrives as it was sent. */
    expect(seen[0]!.body).toBe(body)
  })

  test('a relay header from anybody else is removed and not believed', async () => {
    const { port, seen } = await aRelay()
    await fetch(`http://127.0.0.1:${port}/host/health`, { headers: { [RELAY_HEADER]: 'a-guess', [PEER_HEADER]: '127.0.0.1 1' } })
    expect(seen[0]!.relayHeaders).toBe(false)
    expect(seen[0]!.peer?.port).not.toBe(1)
  })

  test('a module the table does not know is asked of the main thread; one it knows is not', async () => {
    const { port, asked } = await aRelay({ table: () => ({ modules: {}, versions: [] }) })
    const frame = frameOriginFor(ID, port)!
    expect((await fetch(`${frame}/api/echo`)).status).toBe(200)
    expect(asked).toEqual([{ id: ID, fresh: false }])
    /* What the main thread said is kept: the next request asks nobody. */
    expect((await fetch(`${frame}/api/echo`)).status).toBe(200)
    expect(asked).toHaveLength(1)
  })
})

describe('the routing table', () => {
  test('a pinned version is found by its tag or its slug', () => {
    const table: RoutingTable = { modules: { [ID]: { origin: 'http://127.0.0.1:1', token: 'a' } }, versions: [{ id: ID, tag: 'v1.2.0', origin: 'http://127.0.0.1:2', token: 'b' }] }
    expect(lookup(table, { id: ID })).toEqual({ origin: 'http://127.0.0.1:1', token: 'a' })
    expect(lookup(table, { id: ID, version: 'v1.2.0' })).toEqual({ origin: 'http://127.0.0.1:2', token: 'b' })
    expect(lookup(table, { id: ID, version: 'v1-2-0' })).toEqual({ origin: 'http://127.0.0.1:2', token: 'b' })
    expect(lookup(table, { id: ID, version: 'v9.9.9' })).toBeUndefined()
    expect(lookup(table, { id: 'kehikot.other' })).toBeUndefined()
  })

  test('the thread cannot start where ::1 is already held: the main thread holds it as before', async () => {
    const holder = Bun.serve({ hostname: '::1', port: 0, fetch: () => new Response('someone else') })
    stops.push(() => holder.stop(true))
    const started = await startRelay({
      port: holder.port!,
      check: 'c',
      own: [],
      table: { modules: {}, versions: [] },
      target: async () => null,
      heard: () => {},
      log: { write: () => {} },
      lost: () => {},
    })
    expect(started.ok).toBe(false)
  })
})

describe('the host wires it so', () => {
  const server = readFileSync(join(ROOT, 'server', 'server.ts'), 'utf8')

  test('::1 is held by the relay’s thread, and by the main thread only when that thread is not there', () => {
    expect(server).toContain('startRelay({')
    /* The one in-thread `::1` listener is the fallback. */
    expect(server.match(/hostname: '::1'/g)).toHaveLength(1)
    expect(server).toMatch(/function holdV6Here\(\)/)
    expect(server).toContain('peerOf(request, srv, relay?.secret ?? null)')
  })

  test('the compiled host carries the relay’s thread as an entry point of its own', () => {
    const build = readFileSync(join(ROOT, 'dev', 'build-sidecar.ts'), 'utf8')
    expect(build).toContain("join(ROOT, 'server', 'modules', 'relayWorker.ts')")
    expect(build).toContain('relayWorkerAt(')
    expect(build).toMatch(/entry,\n\s*relayEntry,/)
  })
})
