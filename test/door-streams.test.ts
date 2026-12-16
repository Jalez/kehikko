import { afterEach, describe, expect, test } from 'bun:test'
import { TOOLS_LIST_CHANGED, doorsFetch, toolsChanged, toolsMark, type Answer } from 'kehikot-module-protocol/serve'
import { manifestSchema, type Manifest } from 'kehikot-module-protocol'

import { DoorStreams, type Upstream } from '../server/modules/doorStreams.ts'
import { ModuleProxy } from '../server/modules/moduleProxy.ts'
import type { ModuleRoute } from '../src/shared/moduleAddress.ts'

/**
 * Agents' listening streams at modules' MCP doors are served by the host, one watch per module process
 * (`server/modules/doorStreams.ts`, protocol 2.186.0). What it must keep of the module's own streams (2.62.0): a
 * stream whose query's tools moved is told, another is not — when the running module calls `toolsChanged()`, when it
 * is started again, and when the agent reconnects to a new host with its last event id.
 */

const ID = 'kehikot.example'
const SECRET = 'the-launch-secret-of-this-test'
const MANIFEST: Manifest = manifestSchema.parse({
  kind: 'kehikot.module',
  protocol: 2,
  id: ID,
  name: 'Example',
  version: '1.0.0',
  entry: '/app',
  modes: [{ id: 'main', label: 'Main' }],
  partless: 'An example with nothing in it that belongs to a part.',
  mcp: { url: '/mcp', transport: 'http' },
})
const tool = (name: string) => ({ name, description: `The ${name}.`, inputSchema: { type: 'object' } })

/** A module on the protocol's own doors: its tools per place token (`t`), and every request it was sent. */
function aModule(port = 0) {
  const tools: Record<string, ReturnType<typeof tool>[]> = { A: [tool('one')], B: [tool('two')] }
  let listening = 0
  const answer: Answer = (method, path, query, body) => {
    if (path !== '/mcp') return null
    if (method !== 'POST') return { status: 405, body: { ok: false } }
    if (body?.method === 'tools/list') return { status: 200, body: { jsonrpc: '2.0', id: body.id, result: { tools: tools[query.get('t') ?? ''] ?? null } } }
    return { status: 404, body: null }
  }
  const doors = doorsFetch({ manifest: MANIFEST, answer, page: { title: 'Example' }, secret: SECRET })
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(request) {
      const stream = request.method === 'GET' && (request.headers.get('accept') ?? '').includes('text/event-stream')
      if (stream) {
        listening++
        request.signal.addEventListener('abort', () => listening--)
      }
      return (await doors(request)) ?? new Response('no', { status: 404 })
    },
  })
  return {
    tools,
    server,
    origin: `http://127.0.0.1:${server.port}`,
    /** Streams held open at this module process now. */
    listening: () => listening,
  }
}

function aHost(origin: () => string) {
  return new ModuleProxy({
    port: 4170,
    target: () => ({ origin: origin(), token: null }),
    ownHeaders: () => ({ authorization: `Bearer ${SECRET}` }),
    identifyMs: 2000,
    log: () => {},
  })
}

const ROUTE: ModuleRoute = { kind: 'machine', id: ID, path: '/mcp' }
const listen = (proxy: ModuleProxy, place: string, lastEventId?: string) =>
  proxy.answer(new Request(`http://127.0.0.1:4170/m/${ID}/mcp?t=${place}`, { headers: { accept: 'text/event-stream', ...(lastEventId ? { 'last-event-id': lastEventId } : {}) } }), ROUTE)

/** Reads a stream into `text` as it comes, until `stop`. */
function heard(response: Response) {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const got = { text: '', stop: () => void reader.cancel().catch(() => {}) }
  void (async () => {
    for (;;) {
      const next = await reader.read().catch(() => ({ done: true, value: undefined }))
      if (next.done) return
      got.text += decoder.decode(next.value)
    }
  })()
  return got
}

const told = (text: string) => text.split(TOOLS_LIST_CHANGED).length - 1

async function until(check: () => boolean, ms = 4000): Promise<void> {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await Bun.sleep(10)
}

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

describe('an agent’s listening stream at a module’s door, served by the host', () => {
  test('the module holds one watch, however many agents listen, and nothing once they leave', async () => {
    const module = aModule()
    const proxy = aHost(() => module.origin)
    closing.push(() => (proxy.streams!.close(), module.server.stop(true)))
    const streams = await Promise.all(Array.from({ length: 24 }, (_, i) => listen(proxy, i % 2 ? 'A' : 'B')))
    const reading = streams.map(heard)
    await until(() => proxy.streams!.counts.watches === 1)
    expect(streams.every((one) => one.status === 200)).toBe(true)
    expect(proxy.streams!.counts).toEqual({ streams: 24, watches: 1 })
    expect(module.listening()).toBe(1)
    for (const one of reading) one.stop()
    await until(() => module.listening() === 0)
    expect(module.listening()).toBe(0)
    expect(proxy.streams!.counts).toEqual({ streams: 0, watches: 0 })
  })

  test('opens with an event id under the query’s mark, as the module’s own stream did', async () => {
    const module = aModule()
    const proxy = aHost(() => module.origin)
    closing.push(() => (proxy.streams!.close(), module.server.stop(true)))
    const a = heard(await listen(proxy, 'A'))
    await until(() => a.text.includes('data:'))
    expect(a.text).toContain('retry: 1000')
    expect(a.text).toContain(`id: ${toolsMark(module.tools.A)}.`)
    expect(told(a.text)).toBe(0)
    a.stop()
  })

  test('(a) the running module calls toolsChanged(): the stream whose tools moved is told, once; the other is not', async () => {
    const module = aModule()
    const proxy = aHost(() => module.origin)
    closing.push(() => (proxy.streams!.close(), module.server.stop(true)))
    const a = heard(await listen(proxy, 'A'))
    const b = heard(await listen(proxy, 'B'))
    await until(() => proxy.streams!.counts.watches === 1)
    await Bun.sleep(50)
    module.tools.A = [tool('one'), tool('three')]
    toolsChanged()
    await until(() => told(a.text) === 1)
    toolsChanged()
    await Bun.sleep(200)
    expect(told(a.text)).toBe(1)
    expect(told(b.text)).toBe(0)
    expect(a.text).toContain(`id: ${toolsMark(module.tools.A)}.`)
    a.stop()
    b.stop()
  })

  test('(b) the module is started again with other tools for one query: that stream is told, the other is not', async () => {
    let module = aModule()
    const port = module.server.port
    const proxy = aHost(() => module.origin)
    closing.push(() => (proxy.streams!.close(), module.server.stop(true)))
    const a = heard(await listen(proxy, 'A'))
    const b = heard(await listen(proxy, 'B'))
    await until(() => proxy.streams!.counts.watches === 1)
    module.server.stop(true)
    await until(() => proxy.streams!.counts.watches === 0)
    proxy.forget(ID)
    module = aModule(port)
    module.tools.B = [tool('two'), tool('four')]
    await until(() => told(b.text) === 1, 8000)
    expect(told(b.text)).toBe(1)
    expect(told(a.text)).toBe(0)
    expect(module.listening()).toBe(1)
    a.stop()
    b.stop()
  }, 15_000)

  test('(c) an agent reconnecting to a new host says its last event id: told at once only when its tools moved', async () => {
    const module = aModule()
    const proxy = aHost(() => module.origin)
    closing.push(() => (proxy.streams!.close(), module.server.stop(true)))
    const same = heard(await listen(proxy, 'A', `${toolsMark(module.tools.A)}.oldhost.7`))
    const moved = heard(await listen(proxy, 'B', '0badc0de.oldhost.7'))
    await until(() => told(moved.text) === 1)
    await Bun.sleep(100)
    expect(told(moved.text)).toBe(1)
    expect(told(same.text)).toBe(0)
    same.stop()
    moved.stop()
  })

  test('a door that lists nothing is answered 405, as the module answered it', async () => {
    const module = aModule()
    const proxy = aHost(() => module.origin)
    closing.push(() => (proxy.streams!.close(), module.server.stop(true)))
    expect((await listen(proxy, 'none')).status).toBe(405)
    expect(proxy.streams!.counts).toEqual({ streams: 0, watches: 0 })
  })

  test('a module that is not running is not woken: the stream is held, and told once the module is up if its tools moved', async () => {
    const module = aModule()
    const port = module.server.port
    module.server.stop(true)
    let wakes = 0
    let up = aModule
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => ({ origin: `http://127.0.0.1:${port}`, token: null }),
      ownHeaders: () => ({ authorization: `Bearer ${SECRET}` }),
      identifyMs: 500,
      wake: () => (wakes++, null),
      log: () => {},
    })
    const a = heard(await listen(proxy, 'A', '0badc0de.oldhost.1'))
    await Bun.sleep(100)
    expect(wakes).toBe(0)
    expect(told(a.text)).toBe(0)
    const again = up(port)
    closing.push(() => (proxy.streams!.close(), again.server.stop(true)))
    proxy.streams!.reached(ID)
    await until(() => told(a.text) === 1)
    expect(told(a.text)).toBe(1)
    expect(wakes).toBe(0)
    a.stop()
    up = aModule
  })
})

describe('a module built before the watch (protocol 2.186.0)', () => {
  test('its streams are closed here and passed to it from then on', async () => {
    const enc = new TextEncoder()
    const old: Upstream = {
      list: async () => [tool('one')],
      /* An old module answers the watch as an agent's stream: a priming event with an id. */
      watch: async () => new ReadableStream({ start: (c) => c.enqueue(enc.encode('retry: 1000\nid: 12345678.n.0\ndata:\n\n')) }),
    }
    const streams = new DoorStreams(old, { retryMs: 10 })
    closing.push(() => streams.close())
    const first = heard((await streams.open(ID, '/mcp', '?t=A', null))!)
    await until(() => streams.isOld(ID))
    expect(streams.isOld(ID)).toBe(true)
    expect(await streams.open(ID, '/mcp', '?t=A', null)).toBeNull()
    first.stop()
  })
})
