import { afterEach, describe, expect, test } from 'bun:test'

import { WELL_KNOWN } from 'kehikot-module-protocol'

import { routeOf } from '@/shared/moduleAddress.ts'
import { fetchManifest, look } from '../server/modules/discover.ts'
import { silenceOf } from '../server/modules/liveness.ts'
import { probe } from '../server/modules/manifests.ts'
import { KEEP_MS, ModuleProxy, type ProxyTarget } from '../server/modules/moduleProxy.ts'

/**
 * A module that is only slow is not a module that is not running (#550): one rule (`liveness.ts`)
 * tells them apart for the door, the sweep and the health door, and a door call to a slow module
 * waits for it instead of being dropped.
 */

const ID = 'kehikot.example'
const DOOR = `/m/${ID}/mcp`

/** A fake module whose manifest answers after `late` ms (never, when `hang`). Its door answers at once. */
function aModule(options: { late?: number; hang?: boolean } = {}) {
  let calls = 0
  const state = { late: options.late ?? 0, hang: options.hang ?? false }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request): Promise<Response> {
      const path = new URL(request.url).pathname
      if (path === WELL_KNOWN || path === '/healthz') {
        if (state.hang) return new Promise<Response>(() => {})
        if (state.late) await Bun.sleep(state.late)
        return Response.json({ id: ID })
      }
      if (path === '/mcp') {
        calls += 1
        const body = (await request.json()) as { id: number; method: string }
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { method: body.method } })
      }
      return new Response('Not found', { status: 404 })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  return { origin, state, calls: () => calls, stop: () => server.stop(true) }
}

/** An address nothing listens on: a port the system handed out, closed again. */
function aDownModule(): string {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const origin = `http://127.0.0.1:${server.port}`
  server.stop(true)
  return origin
}

const stops: Array<() => unknown> = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

function rpc(method: string, id = 1): Request {
  return new Request(`http://127.0.0.1:4170${DOOR}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method }),
  })
}

function aProxy(origin: string, options: { holdMs?: number; now?: () => number } = {}) {
  const lines: string[] = []
  let woken = 0
  const proxy = new ModuleProxy({
    port: 4170,
    target: (): ProxyTarget => ({ origin, token: null }),
    starting: () => false,
    wake: () => {
      woken += 1
      return null
    },
    log: (line) => lines.push(line),
    holdMs: options.holdMs ?? 3_000,
    pollMs: 20,
    identifyMs: 100,
    ...(options.now ? { now: options.now } : {}),
  })
  return { proxy, lines, woken: () => woken }
}

const route = () => routeOf(null, DOOR)!

async function message(answer: Response): Promise<string> {
  return ((await answer.json()) as { error: { message: string } }).error.message
}

describe('the one rule', () => {
  test('cut off for time is slow; anything else is down', () => {
    expect(silenceOf(new DOMException('aborted', 'AbortError'))).toBe('slow')
    expect(silenceOf(new DOMException('timed out', 'TimeoutError'))).toBe('slow')
    expect(silenceOf(Object.assign(new Error('Unable to connect'), { code: 'ConnectionRefused' }))).toBe('down')
    expect(silenceOf(null)).toBe('down')
  })
})

describe('a door call to a module that answers late', () => {
  test('waits for it and is forwarded, without waking it', async () => {
    const slow = aModule({ late: 300 })
    stops.push(slow.stop)
    const { proxy, lines, woken } = aProxy(slow.origin)
    const answer = await proxy.answer(rpc('tools/call', 4), route())
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ jsonrpc: '2.0', id: 4, result: { method: 'tools/call' } })
    expect(slow.calls()).toBe(1)
    expect(woken()).toBe(0)
    /* #685: what the first check saw — it connected, and the answer did not come in time — then the held call. */
    expect(lines[0]).toMatch(new RegExp(`the check of ${ID} at ${slow.origin} timed out: connected in [\\d.]+ ms, then no answer within \\d+ ms`))
    expect(lines.at(-1)).toMatch(/while it was slow: forwarded to/)
  })

  test('that never answers is told it is still waiting, never that the module is not running', async () => {
    const stuck = aModule({ hang: true })
    stops.push(stuck.stop)
    const { proxy, lines } = aProxy(stuck.origin, { holdMs: 300 })
    const answer = await proxy.answer(rpc('tools/call', 5), route())
    expect(answer.status).toBe(503)
    const said = await message(answer)
    expect(said).toContain(`Still waiting for ${ID}`)
    expect(said).not.toContain('not running')
    expect(stuck.calls()).toBe(0)
    expect(lines[0]).toContain('timed out')
  })

  test('is forwarded at once when the module answered as itself a moment ago', async () => {
    const module = aModule()
    stops.push(module.stop)
    let now = 1_000_000
    const { proxy, lines } = aProxy(module.origin, { now: () => now })
    expect((await proxy.answer(rpc('tools/list'), route())).status).toBe(200)
    module.state.hang = true
    now += KEEP_MS + 1
    const answer = await proxy.answer(rpc('tools/call', 6), route())
    expect(answer.status).toBe(200)
    expect(module.calls()).toBe(2)
    /* Not held; the check that timed out is still said. */
    expect(lines.filter((line) => line.includes('held'))).toHaveLength(0)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('timed out: connected in')
  })

  test('a page’s request to it is told the module is busy, not stopped', async () => {
    const stuck = aModule({ hang: true })
    stops.push(stuck.stop)
    const { proxy } = aProxy(stuck.origin)
    const answer = await proxy.answer(new Request(`http://127.0.0.1:4170/m/${ID}/api/runs`), routeOf(null, `/m/${ID}/api/runs`)!)
    expect(answer.status).toBe(503)
    const said = await answer.text()
    expect(said).toContain('is busy, not stopped')
    expect(said).not.toContain('not running')
  })
})

describe('a door call to a module that is down', () => {
  test('is told at once it is not running, and the host is asked to wake it', async () => {
    const origin = aDownModule()
    const { proxy, lines, woken } = aProxy(origin)
    const began = Date.now()
    const answer = await proxy.answer(rpc('tools/call', 7), route())
    expect(Date.now() - began).toBeLessThan(1_000)
    expect(answer.status).toBe(503)
    expect(await message(answer)).toContain(`${ID} is not running: nothing answers at ${origin}.`)
    expect(woken()).toBe(1)
    expect(lines).toHaveLength(0)
  })
})

describe('the sweep and the health door, by the same rule', () => {
  test('a manifest that answers late is reached and said to be running', async () => {
    const stuck = aModule({ hang: true })
    stops.push(stuck.stop)
    const got = await fetchManifest(stuck.origin, fetch, 100)
    expect(got).toMatchObject({ ok: false, reached: true })
    const presence = await look({ id: ID, url: stuck.origin } as Parameters<typeof look>[0], fetch, 100)
    expect(presence.reached).toBe(true)
    expect(presence.busy).toBe(true)
    expect(presence.line).toContain('is busy, not stopped')
    expect(presence.line).not.toContain('not running')
    expect((await probe(`${stuck.origin}/healthz`, fetch, 100)).reached).toBe(true)
  })

  test('nothing at the address is not reached and said to be not running', async () => {
    const origin = aDownModule()
    expect(await fetchManifest(origin, fetch, 1_000)).toMatchObject({ ok: false, reached: false })
    const presence = await look({ id: ID, url: origin } as Parameters<typeof look>[0], fetch, 1_000)
    expect(presence.reached).toBe(false)
    expect(presence.busy).toBeUndefined()
    expect(presence.line).toContain('It is not running')
    expect((await probe(`${origin}/healthz`, fetch, 1_000)).reached).toBe(false)
  })
})
