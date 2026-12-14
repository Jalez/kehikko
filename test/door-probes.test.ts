import { afterEach, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'

import { WELL_KNOWN } from 'kehikot-module-protocol'

import { routeOf } from '@/shared/moduleAddress.ts'
import { silenceOf, slowSaid } from '../server/modules/liveness.ts'
import { ModuleProxy, type ProxyTarget } from '../server/modules/moduleProxy.ts'
import { holdsOpen, ownConnection, ownSockets, Unanswered } from '../server/modules/ownConnection.ts'
import { HOST_WIDE_MOST, HOST_WIDE_WINDOW_MS, hostWideLine, ProbeWatch, sweepOutcome } from '../server/modules/probeWatch.ts'

/**
 * #685: for half an hour every module's door said "Still waiting for …" while the modules sat idle.
 * Bun's `fetch` runs at most 256 requests at once, and every agent's MCP client holds an event stream
 * open at each door it uses, all relayed by the host. Past 256 streams the host's check of a module's
 * manifest, and the call after it, waited unsent behind the streams. The check and the streams now go
 * over connections of their own (`ownConnection.ts`), and many modules silent at once is said once as
 * the host's problem (`probeWatch.ts`).
 */

/** Past the 256 requests Bun's `fetch` runs at once. */
const STREAMS = 300

const encoder = new TextEncoder()

/** A module whose door holds every listening stream open, answers calls at once, and whose manifest hangs when told to. */
function aModule(id: string, options: { hang?: boolean } = {}) {
  let open = 0
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    async fetch(request): Promise<Response> {
      const path = new URL(request.url).pathname
      if (path === WELL_KNOWN) return options.hang ? new Promise<Response>(() => {}) : Response.json({ id })
      if (path === '/mcp' && request.method === 'GET') {
        open += 1
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`id: 1\ndata: {"open":${open}}\n\n`))
          },
          cancel() {
            open -= 1
          },
        })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
      }
      if (path === '/mcp') {
        const body = (await request.json()) as { id: number; method: string }
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { method: body.method } })
      }
      return new Response('Not found', { status: 404 })
    },
  })
  return { origin: `http://127.0.0.1:${server.port}`, open: () => open, stop: () => server.stop(true) }
}

const stops: Array<() => unknown> = []
afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop()
})

const doorOf = (id: string) => `/m/${id}/mcp`

function listening(id: string, signal: AbortSignal): Request {
  return new Request(`http://127.0.0.1:4170${doorOf(id)}`, { headers: { accept: 'text/event-stream' }, signal })
}

function rpc(id: string, method: string, n = 1): Request {
  return new Request(`http://127.0.0.1:4170${doorOf(id)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: n, method }),
  })
}

describe('the check and the calls, while many door streams are held open', () => {
  test(`a door call is answered at once with ${STREAMS} listening streams open through the host`, async () => {
    const ID = 'kehikot.example'
    const module = aModule(ID)
    stops.push(module.stop)
    const lines: string[] = []
    const proxy = new ModuleProxy({ port: 4170, target: (): ProxyTarget => ({ origin: module.origin, token: null }), log: (line) => lines.push(line), holdMs: 2_000, pollMs: 20, identifyMs: 1_000 })
    const route = routeOf(null, doorOf(ID))!
    const control = new AbortController()
    stops.push(() => control.abort())
    /* Every agent conversation's listening stream, relayed as the host relays them, and each one open:
       opened a few at a time, as conversations connect (all at once would only test the module's listen backlog). */
    const streams: Response[] = []
    while (streams.length < STREAMS) streams.push(...(await Promise.all(Array.from({ length: 20 }, () => proxy.answer(listening(ID, control.signal), route)))))
    expect(streams.filter((one) => one.status !== 200 || !(one.headers.get('content-type') ?? '').includes('text/event-stream'))).toHaveLength(0)
    const first = await streams[0]!.body!.getReader().read()
    expect(new TextDecoder().decode(first.value)).toContain('data: {"open":')
    expect(module.open()).toBe(STREAMS)

    const began = performance.now()
    const answer = await proxy.answer(rpc(ID, 'tools/call', 7), route)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ jsonrpc: '2.0', id: 7, result: { method: 'tools/call' } })
    /* Neither the check nor the call waited behind the streams: no hold, no timed-out check. */
    expect(performance.now() - began).toBeLessThan(500)
    expect(lines).toEqual([])
  }, 20_000)

  test('a stream the client gives up closes its connection to the module', async () => {
    const ID = 'kehikot.example'
    const module = aModule(ID)
    stops.push(module.stop)
    const proxy = new ModuleProxy({ port: 4170, target: (): ProxyTarget => ({ origin: module.origin, token: null }), log: () => {} })
    const control = new AbortController()
    const answer = await proxy.answer(listening(ID, control.signal), routeOf(null, doorOf(ID))!)
    await answer.body!.getReader().read()
    expect(module.open()).toBe(1)
    control.abort()
    for (let i = 0; i < 50 && module.open() > 0; i += 1) await Bun.sleep(10)
    expect(module.open()).toBe(0)
  })

  test(`${STREAMS} streams opened and given up leave no connection open, on either side`, async () => {
    const ID = 'kehikot.example'
    const module = aModule(ID)
    stops.push(module.stop)
    const proxy = new ModuleProxy({ port: 4170, target: (): ProxyTarget => ({ origin: module.origin, token: null }), log: () => {} })
    const route = routeOf(null, doorOf(ID))!
    const before = ownSockets()
    const control = new AbortController()
    const streams: Response[] = []
    while (streams.length < STREAMS) streams.push(...(await Promise.all(Array.from({ length: 20 }, () => proxy.answer(listening(ID, control.signal), route)))))
    expect(module.open()).toBe(STREAMS)
    expect(ownSockets() - before).toBe(STREAMS)
    control.abort()
    for (let i = 0; i < 100 && (module.open() > 0 || ownSockets() > before); i += 1) await Bun.sleep(20)
    expect(module.open()).toBe(0)
    expect(ownSockets()).toBe(before)
  }, 20_000)

  test('what goes over a connection of its own: a GET for an event stream, nothing else', () => {
    expect(holdsOpen('GET', new Headers({ accept: 'text/event-stream' }))).toBe(true)
    expect(holdsOpen('get', new Headers({ accept: 'application/json, text/event-stream' }))).toBe(true)
    expect(holdsOpen('POST', new Headers({ accept: 'application/json, text/event-stream' }))).toBe(false)
    expect(holdsOpen('GET', new Headers({ accept: 'text/html' }))).toBe(false)
    expect(holdsOpen('GET', new Headers())).toBe(false)
  })
})

describe('many modules silent at once is the host’s problem, said once', () => {
  test(`${HOST_WIDE_MOST} modules whose checks all time out: one host-wide line, and their per-call lines are counted, not logged`, async () => {
    const ids = ['kehikot.a', 'kehikot.b', 'kehikot.c']
    const modules = new Map(ids.map((id) => [id, aModule(id, { hang: true })]))
    for (const module of modules.values()) stops.push(module.stop)
    const lines: string[] = []
    const proxy = new ModuleProxy({
      port: 4170,
      target: (wanted): ProxyTarget => ({ origin: modules.get(wanted.id)!.origin, token: null }),
      log: (line) => lines.push(line),
      holdMs: 300,
      pollMs: 20,
      identifyMs: 100,
    })
    const said = await Promise.all(ids.flatMap((id) => [1, 2].map((n) => proxy.answer(rpc(id, 'tools/call', n), routeOf(null, doorOf(id))!))))
    expect(said.every((one) => one.status === 503)).toBe(true)
    const wide = lines.filter((line) => line.includes("modules did not answer the host's check at once"))
    expect(wide).toHaveLength(1)
    for (const id of ids) expect(wide[0]).toContain(id)
    /* No held line for each of the six calls once it was said for all. */
    expect(lines.filter((line) => line.includes('while it was slow')).length).toBeLessThan(said.length)
  })

  test('a single slow module keeps its own lines, and no host-wide line is said', async () => {
    const slow = aModule('kehikot.slow', { hang: true })
    const fine = aModule('kehikot.fine')
    stops.push(slow.stop, fine.stop)
    const lines: string[] = []
    const origins: Record<string, string> = { 'kehikot.slow': slow.origin, 'kehikot.fine': fine.origin }
    const proxy = new ModuleProxy({ port: 4170, target: (wanted): ProxyTarget => ({ origin: origins[wanted.id]!, token: null }), log: (line) => lines.push(line), holdMs: 300, pollMs: 20, identifyMs: 100 })
    expect((await proxy.answer(rpc('kehikot.fine', 'tools/list'), routeOf(null, doorOf('kehikot.fine'))!)).status).toBe(200)
    expect((await proxy.answer(rpc('kehikot.slow', 'tools/call'), routeOf(null, doorOf('kehikot.slow'))!)).status).toBe(503)
    expect(lines.some((line) => line.includes('at once'))).toBe(false)
    expect(lines.some((line) => line.startsWith(`kehikko: the check of kehikot.slow at ${slow.origin} timed out: connected in`))).toBe(true)
    expect(lines.some((line) => line.includes('held POST /mcp for kehikot.slow') && line.includes('while it was slow: timed out'))).toBe(true)
  })

  test('a check the caller gave up is no evidence: not counted towards the host-wide line, not logged, not kept', async () => {
    const ids = ['kehikot.a', 'kehikot.b', 'kehikot.c']
    const modules = new Map(ids.map((id) => [id, aModule(id, { hang: true })]))
    for (const module of modules.values()) stops.push(module.stop)
    const lines: string[] = []
    const watch = new ProbeWatch((line) => lines.push(line))
    const proxy = new ModuleProxy({ port: 4170, target: () => null, log: (line) => lines.push(line), watch })
    const given = await Promise.all(
      ids.map((id) => {
        const control = new AbortController()
        setTimeout(() => control.abort(), 50)
        return proxy.identify(id, id, { origin: modules.get(id)!.origin, token: null }, 1_000, control.signal)
      }),
    )
    expect(given.every((one) => !one.ok)).toBe(true)
    expect(watch.hostWide).toBe(false)
    expect(lines).toEqual([])
  })

  test('the watch: once into it, once out of it, with what was not logged', () => {
    let now = 0
    const lines: string[] = []
    const watch = new ProbeWatch((line) => lines.push(line), () => now)
    watch.saw('a', 'slow')
    watch.line('a line about a')
    watch.saw('b', 'slow')
    expect(watch.hostWide).toBe(false)
    watch.saw('c', 'slow')
    expect(watch.hostWide).toBe(true)
    watch.saw('a', 'slow')
    watch.saw('d', 'slow')
    watch.line('a line about b')
    watch.line('a line about c')
    now += 30_000
    watch.saw('b', 'answered')
    expect(watch.hostWide).toBe(false)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('a line about a')
    expect(lines[1]).toContain('3 modules did not answer')
    expect(lines[2]).toContain('modules answer the host again (b first) after 30 s in which 4 did not; 2 lines about single modules were not logged meanwhile')
  })

  test('the watch: one module that answers among the slow ones keeps it per module; old outcomes do not count', () => {
    let now = 0
    const lines: string[] = []
    const watch = new ProbeWatch((line) => lines.push(line), () => now)
    watch.saw('a', 'slow')
    watch.saw('b', 'answered')
    watch.saw('c', 'slow')
    watch.saw('d', 'slow')
    expect(watch.hostWide).toBe(false)
    now += HOST_WIDE_WINDOW_MS + 1
    watch.saw('a', 'slow')
    watch.saw('c', 'slow')
    expect(watch.hostWide).toBe(false)
    expect(lines).toEqual([])
  })
})

describe('the sweep the pages are told: never a Start on every container for one host-side stall', () => {
  const at = (n: number) => `http://127.0.0.1:${20_000 + n}`
  const slowOne = (id: string, n: number) => ({ id, at: at(n), condition: 'silent', reached: true, line: slowSaid(id, at(n), 2_500) })
  const unanswering = (id: string, n: number) => ({ ...slowOne(id, n), line: `${id} was started and is still running, but has not answered at ${at(n)}.`, detail: ['ready'] })

  test(`${HOST_WIDE_MOST} modules slow in one sweep: each says the host's line, not "has not answered", and it is logged once`, () => {
    const lines: string[] = []
    const watch = new ProbeWatch((line) => lines.push(line))
    const swept = [slowOne('kehikot.a', 1), slowOne('kehikot.b', 2), slowOne('kehikot.c', 3), { id: 'kehikot.asleep', at: at(4), condition: 'silent', reached: false, line: 'not running' }]
    const told = { presences: [unanswering('kehikot.a', 1), unanswering('kehikot.b', 2), { ...slowOne('kehikot.c', 3), lifecycle: { kind: 'starting' } }, swept[3]!] }
    const page = watch.view(swept, told)
    expect(page.presences[0]!.line).toBe(hostWideLine('kehikot.a', 3))
    expect(page.presences[0]!.line).toContain('nothing needs starting')
    expect('detail' in page.presences[0]!).toBe(false)
    expect(page.presences[1]!.line).toBe(hostWideLine('kehikot.b', 3))
    /* One the host is starting keeps what the host says of it; one nothing listens for keeps its own. */
    expect(page.presences[2]!.line).toBe(told.presences[2]!.line)
    expect(page.presences[3]!.line).toBe('not running')
    watch.view(swept, told)
    expect(lines.filter((line) => line.includes('did not answer the host'))).toHaveLength(1)
  })

  test('one module slow while the others answer keeps its own words', () => {
    const watch = new ProbeWatch(() => {})
    const swept = [slowOne('kehikot.a', 1), { id: 'kehikot.b', at: at(2), condition: 'ready', reached: true, line: 'ok' }, { id: 'kehikot.c', at: at(3), condition: 'ready', reached: true, line: 'ok' }]
    const told = { presences: [unanswering('kehikot.a', 1), swept[1]!, swept[2]!] }
    expect(watch.view(swept, told)).toBe(told)
  })

  test('what a presence says the check came to', () => {
    expect(sweepOutcome(slowOne('kehikot.a', 1))).toBe('slow')
    expect(sweepOutcome({ id: 'kehikot.a', at: at(1), condition: 'silent', reached: false, line: 'nothing' })).toBeNull()
    expect(sweepOutcome({ id: 'kehikot.a', at: at(1), condition: 'silent', reached: true, line: 'answered 404 at /.well-known' })).toBe('answered')
    expect(sweepOutcome({ id: 'kehikot.a', at: at(1), condition: 'ready', reached: true, line: '' })).toBe('answered')
  })

  test('the sweep and the health door still answer with every place in fetch’s pool held by a stream', async () => {
    const { fetchManifest } = await import('../server/modules/discover.ts')
    const { probe } = await import('../server/modules/manifests.ts')
    const module = aModule('kehikot.example')
    stops.push(module.stop)
    const control = new AbortController()
    stops.push(() => control.abort())
    /* 256 streams through this process's own `fetch`: its pool is full, as the host's was. */
    const held = await Promise.all(Array.from({ length: 256 }, () => fetch(`${module.origin}/mcp`, { signal: control.signal }).catch(() => null)))
    expect(held.filter(Boolean)).toHaveLength(256)
    const began = performance.now()
    expect(await fetchManifest(module.origin, undefined, 1_000)).toMatchObject({ ok: true })
    expect((await probe(`${module.origin}${WELL_KNOWN}`, undefined, 1_000)).reached).toBe(true)
    expect(performance.now() - began).toBeLessThan(500)
  }, 20_000)
})

describe('a connection of its own', () => {
  test('a chunked answer arrives unframed, piece by piece', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(encoder.encode('one,'))
              await Bun.sleep(20)
              controller.enqueue(encoder.encode('two'))
              controller.close()
            },
          }),
          { headers: { 'x-said': 'yes' } },
        ),
    })
    stops.push(() => server.stop(true))
    const answer = await ownConnection(`http://127.0.0.1:${server.port}/x?y=1`)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('x-said')).toBe('yes')
    expect(await answer.text()).toBe('one,two')
  })

  test('a JSON answer with a length, a HEAD and a 204 come whole, the bodiless ones without a body', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => (new URL(request.url).pathname === '/none' ? new Response(null, { status: 204 }) : Response.json({ id: 'kehikot.example' })),
    })
    stops.push(() => server.stop(true))
    expect(await (await ownConnection(`http://127.0.0.1:${server.port}${WELL_KNOWN}`)).json()).toEqual({ id: 'kehikot.example' })
    const head = await ownConnection(`http://127.0.0.1:${server.port}/`, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()
    expect((await ownConnection(`http://127.0.0.1:${server.port}/none`)).status).toBe(204)
  })

  test('nothing listening: refused in the connect phase, which the one rule calls down', async () => {
    const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const origin = `http://127.0.0.1:${server.port}`
    server.stop(true)
    const error = await ownConnection(origin).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(Unanswered)
    expect((error as Unanswered).phase).toBe('connect')
    expect((error as Unanswered).connectedMs).toBeNull()
    expect(silenceOf(error)).toBe('down')
  })

  test('connected and never answered: a timeout in the response phase, which the one rule calls slow', async () => {
    const sockets: import('node:net').Socket[] = []
    const silent: Server = createServer((socket) => void sockets.push(socket))
    await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done))
    stops.push(() => {
      for (const socket of sockets) socket.destroy()
      silent.close()
    })
    const port = (silent.address() as { port: number }).port
    const error = await ownConnection(`http://127.0.0.1:${port}/`, { connectMs: 200, headMs: 200 }).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(Unanswered)
    expect((error as Unanswered).name).toBe('TimeoutError')
    expect((error as Unanswered).phase).toBe('response')
    expect((error as Unanswered).connectedMs).not.toBeNull()
    expect((error as Unanswered).tookMs).toBeGreaterThanOrEqual(190)
    expect(silenceOf(error)).toBe('slow')
  })

  test('given up by the caller: an AbortError', async () => {
    const sockets: import('node:net').Socket[] = []
    const silent: Server = createServer((socket) => void sockets.push(socket))
    await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done))
    stops.push(() => {
      for (const socket of sockets) socket.destroy()
      silent.close()
    })
    const port = (silent.address() as { port: number }).port
    const error = await ownConnection(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(50) }).catch((thrown: unknown) => thrown)
    expect((error as Unanswered).name).toBe('AbortError')
    expect(silenceOf(error)).toBe('slow')
  })

  test('repeated headers (each cookie) come through as fetch gives them', async () => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        const headers = new Headers({ 'content-type': 'text/plain' })
        headers.append('set-cookie', 'a=1')
        headers.append('set-cookie', 'b=2')
        return new Response('ok', { headers })
      },
    })
    stops.push(() => server.stop(true))
    const answer = await ownConnection(`http://127.0.0.1:${server.port}/`)
    expect(answer.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
    expect(await answer.text()).toBe('ok')
  })
})
