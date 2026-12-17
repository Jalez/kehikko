import { afterEach, describe, expect, test } from 'bun:test'

import { WELL_KNOWN } from 'kehikot-module-protocol'

import { routeOf } from '@/shared/moduleAddress.ts'
import { doorWaking } from '../server/modules/doorWaking.ts'
import { doorWake, failedDoorLine, GRACE_MS, personStoppedDoorLine, toStop, type Standing } from '../server/modules/lifecycle.ts'
import { Idleness } from '../server/modules/idleness.ts'
import { ModuleProxy, type ProxyTarget } from '../server/modules/moduleProxy.ts'

/**
 * A module that is not running is started by a request at its MCP door and answers it, whoever
 * stopped it (this host for being idle, or the host before it on its way out); one the person
 * stopped is refused in words; and a door request counts as use for the idle stop for as long as it
 * is open — an agent's event stream keeps its module.
 */

const ID = 'kehikot.example'
const DOOR = `/m/${ID}/mcp`
const route = () => routeOf(null, DOOR)!

function aModule() {
  let port = 0
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request): Promise<Response> {
      const path = new URL(request.url).pathname
      if (path === WELL_KNOWN) return Response.json({ id: ID })
      if (path === '/api/guard') return new Response(null, { status: 204 })
      if (path === '/mcp') {
        const body = (await request.json()) as { id: number; method: string }
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { method: body.method, port } })
      }
      return new Response('Not found', { status: 404 })
    },
  })
  port = server.port!
  return { origin: `http://127.0.0.1:${port}`, port, stop: () => server.stop(true) }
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

/** A dead port: a module that was stopped leaves nothing listening there. */
function deadOrigin(): string {
  const gone = aModule()
  gone.stop()
  return gone.origin
}

describe('doorWake', () => {
  test('the person’s stop wins; a module the host can start starts; a failed or unstartable one is left alone', () => {
    const base = { personStopped: false, failed: false, registered: true, startable: true }
    expect(doorWake(base)).toBe('start')
    expect(doorWake({ ...base, personStopped: true })).toBe('refuse')
    expect(doorWake({ ...base, personStopped: true, failed: true })).toBe('refuse')
    expect(doorWake({ ...base, failed: true })).toBe('none')
    expect(doorWake({ ...base, registered: false })).toBe('none')
    expect(doorWake({ ...base, startable: false })).toBe('none')
  })

  /* 2026-12-10, 10:01:57: an app update restarted the host, which had stopped every module on its
     way out. The new host had nothing in `sleeping` (it is memory), so an agent reconnecting to a
     module the open kehikko did not have was refused "not running", its client gave the door up,
     and the agent had no tools until the person opened that module's kehikko an hour later. */
  test('a fresh host — nothing stopped by it, nothing asleep — wakes a module at its door', () => {
    expect(doorWake({ personStopped: false, failed: false, registered: true, startable: true })).toBe('start')
  })
})

describe('every conversation back at once', () => {
  test('each module is begun once, and never two in one turn of the event loop', async () => {
    const ids = Array.from({ length: 8 }, (_, n) => `kehikot.m${n}`)
    const starting = new Set<string>()
    const begun: { id: string; turn: number }[] = []
    let turn = 0
    let turning = true
    const next = () => {
      turn += 1
      if (turning) setImmediate(next)
    }
    setImmediate(next)
    const wake = doorWaking({
      registered: new Map(ids.map((id) => [id, { id, url: 'http://127.0.0.1:1', file: `${id}.json` }])),
      registrationOf: async () => null,
      personStopped: () => false,
      failure: () => undefined,
      startable: () => ({ ok: true }),
      name: (id) => id,
      begin: (id) => (begun.push({ id, turn }), starting.add(id)),
      isStarting: (id) => starting.has(id),
    })
    const woken = await Promise.all(Array.from({ length: 20 }, () => ids.map((id) => wake(id))).flat())
    turning = false
    expect(woken.every((one) => one?.ok === true)).toBe(true)
    expect(begun.map((one) => one.id)).toEqual(ids)
    const perTurn = new Map<number, number>()
    for (const one of begun) perTurn.set(one.turn, (perTurn.get(one.turn) ?? 0) + 1)
    /* Two, where the first goes at once and the second in the same turn's immediates. */
    expect(Math.max(...perTurn.values())).toBeLessThanOrEqual(2)
  })
})

describe('a request at the MCP door of a stopped module', () => {
  test('idle-stopped: the host starts it and the request is answered by the new process', async () => {
    const state = { target: { origin: deadOrigin(), token: null } as ProxyTarget | null, starting: false, asleep: true }
    const woken: string[] = []
    const lines: string[] = []
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => state.target,
      starting: () => state.starting,
      wake: (id) => {
        if (!state.asleep || doorWake({ personStopped: false, failed: false, registered: true, startable: true }) !== 'start') return null
        woken.push(id)
        state.asleep = false
        state.starting = true
        /* The start takes a moment, then the module answers on a new port. */
        setTimeout(() => {
          const fresh = aModule()
          stops.push(fresh.stop)
          state.target = { origin: fresh.origin, token: null }
        }, 100)
        return { ok: true }
      },
      log: (line) => lines.push(line),
      holdMs: 5_000,
      pollMs: 20,
    })
    const answer = await proxy.answer(rpc('tools/call', 4), route())
    expect(woken).toEqual([ID])
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as { id: number }).id).toBe(4)
    expect(lines[0]).toContain('forwarded to')
  })

  test('person-stopped: refused in words saying so and how to start it, and not started', async () => {
    let started = false
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => ({ origin: deadOrigin(), token: null }),
      starting: () => started,
      wake: () => {
        const rule = doorWake({ personStopped: true, failed: false, registered: true, startable: true })
        if (rule === 'start') started = true
        return rule === 'refuse' ? { ok: false, why: personStoppedDoorLine('Example') } : null
      },
      holdMs: 2_000,
      pollMs: 20,
    })
    const began = Date.now()
    const answer = await proxy.answer(rpc('tools/list', 9), route())
    expect(Date.now() - began).toBeLessThan(1_500)
    expect(started).toBe(false)
    expect(answer.status).toBe(503)
    const body = (await answer.json()) as { id: number; error: { message: string } }
    expect(body.id).toBe(9)
    expect(body.error.message).toContain('stopped by the person')
    expect(body.error.message).toContain('presses Start')
  })

  /* 10:01:57.758 that day: "held POST /mcp for kehikot.flows 541 ms while it started: it stopped". The
     request came while the fresh host was still reading the module's installed copy (it counts as
     starting); the read ended, no kehikko had the module, so nothing started it and the door refused. */
  test('held while the host read its copy at start, and nothing started it after: the door asks once more', async () => {
    const state = { target: { origin: deadOrigin(), token: null } as ProxyTarget, starting: true }
    const woken: string[] = []
    const lines: string[] = []
    setTimeout(() => (state.starting = false), 60)
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => state.target,
      starting: () => state.starting,
      wake: (id) => {
        woken.push(id)
        state.starting = true
        setTimeout(() => {
          const fresh = aModule()
          stops.push(fresh.stop)
          state.target = { origin: fresh.origin, token: null }
        }, 60)
        return { ok: true }
      },
      log: (line) => lines.push(line),
      holdMs: 5_000,
      pollMs: 20,
    })
    const answer = await proxy.answer(rpc('tools/call', 7), route())
    expect(woken).toEqual([ID])
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as { id: number }).id).toBe(7)
    expect(lines[0]).toContain('forwarded to')
  })

  /* #707: a host that has not swept yet reads the registration before it answers. */
  test('a wake that answers later (the registration read first) still starts the module and holds the call', async () => {
    const state = { target: { origin: deadOrigin(), token: null } as ProxyTarget, starting: false }
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => state.target,
      starting: () => state.starting,
      wake: async () => {
        await Bun.sleep(30)
        state.starting = true
        setTimeout(() => {
          const fresh = aModule()
          stops.push(fresh.stop)
          state.target = { origin: fresh.origin, token: null }
        }, 60)
        return { ok: true }
      },
      holdMs: 5_000,
      pollMs: 20,
    })
    const answer = await proxy.answer(rpc('tools/call', 5), route())
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as { id: number }).id).toBe(5)
  })

  test('a module whose start failed is refused in words saying what failed, never a bare "nothing answers"', async () => {
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => ({ origin: deadOrigin(), token: null }),
      starting: () => false,
      wake: () => ({ ok: false, why: failedDoorLine('Example', 'Example stopped on its own (exit code 1).') }),
      holdMs: 2_000,
      pollMs: 20,
    })
    const body = (await (await proxy.answer(rpc('tools/list', 3), route())).json()) as { error: { message: string } }
    expect(body.error.message).toContain('exit code 1')
    expect(body.error.message).toContain('presses Start or Restart')
    expect(body.error.message).not.toContain('nothing answers')
  })

  test('a module the host does not wake is refused at once, as before', async () => {
    const proxy = new ModuleProxy({ port: 4170, target: () => ({ origin: deadOrigin(), token: null }), starting: () => false, wake: () => null, holdMs: 2_000, pollMs: 20 })
    const answer = await proxy.answer(rpc('tools/list'), route())
    expect(answer.status).toBeGreaterThanOrEqual(500)
  })
})

describe('door traffic counts as use', () => {
  test('a door request is reported as use, and resets the idle timer the stop measures from', async () => {
    const live = aModule()
    stops.push(live.stop)
    const idleness = new Idleness()
    let now = 1_000
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => ({ origin: live.origin, token: null }),
      using: (id) => {
        const end = idleness.began(id, now)
        return () => end(now)
      },
    })
    const startedAt = 0
    const standing = (at: number): Standing => ({ id: ID, needed: false, answering: true, startable: true, ours: true, keep: false, idleSince: idleness.since(ID, startedAt, at), starting: false })

    now = GRACE_MS - 10_000
    const answer = await proxy.answer(rpc('tools/list'), route())
    expect(answer.status).toBe(200)
    await answer.text()
    /* Past the grace period from its start, but not from the agent's last call: kept. */
    expect(toStop([standing(GRACE_MS + 1_000)], GRACE_MS + 1_000)).toEqual([])
    /* A grace period after the last call with no more: stopped. */
    expect(toStop([standing(now + GRACE_MS)], now + GRACE_MS)).toEqual([ID])
  })

  /* The fault: an agent's client holds its door's event stream (GET /mcp) open for the whole
     conversation. Counted only when it arrived, the module looked idle five minutes later and was
     stopped under the open stream; the client reconnected at once and woke it again — every five and
     a half minutes, 10,542 stops in the host's log from 13 November to 10 December. */
  test('an open event stream at the door is use for as long as it is open, and the grace runs from its end', async () => {
    let closed = false
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request): Response {
        const path = new URL(request.url).pathname
        if (path === WELL_KNOWN) return Response.json({ id: ID })
        if (path !== '/mcp' || request.method !== 'GET') return new Response('Not found', { status: 404 })
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(': open\n\n'))
          },
          cancel() {
            closed = true
          },
        })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
      },
    })
    stops.push(() => server.stop(true))
    const idleness = new Idleness()
    const proxy = new ModuleProxy({ port: 4170, target: () => ({ origin: `http://127.0.0.1:${server.port}`, token: null }), using: (id) => idleness.began(id, 0) })
    const standing = (at: number): Standing => ({ id: ID, needed: false, answering: true, startable: true, ours: true, keep: false, idleSince: idleness.since(ID, 0, at), starting: false })

    const answer = await proxy.answer(new Request(`http://127.0.0.1:4170${DOOR}`, { headers: { accept: 'text/event-stream' } }), route())
    expect(answer.status).toBe(200)
    const reader = answer.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toContain(': open')
    /* Hours after it opened, with the stream still open: in use, not stopped. */
    expect(toStop([standing(10 * GRACE_MS)], 10 * GRACE_MS)).toEqual([])

    /* The agent's client goes away: the grace period starts from then, and the module's side is closed too. */
    await reader.cancel()
    const ended = Date.now()
    expect(toStop([standing(ended + GRACE_MS - 1_000)], ended + GRACE_MS - 1_000)).toEqual([])
    expect(toStop([standing(ended + GRACE_MS + 1_000)], ended + GRACE_MS + 1_000)).toEqual([ID])
    for (let i = 0; i < 50 && !closed; i++) await Bun.sleep(10)
    expect(closed).toBe(true)
  })

  test('a refusal at the door ends its use once it is sent', async () => {
    const idleness = new Idleness()
    const proxy = new ModuleProxy({ port: 4170, target: () => ({ origin: deadOrigin(), token: null }), starting: () => false, wake: () => null, using: (id) => idleness.began(id, 0) })
    const answer = await proxy.answer(rpc('tools/list'), route())
    expect(answer.status).toBeGreaterThanOrEqual(500)
    await answer.text()
    const after = Date.now() + GRACE_MS + 1_000
    expect(toStop([{ id: ID, needed: false, answering: true, startable: true, ours: true, keep: false, idleSince: idleness.since(ID, 0, after), starting: false }], after)).toEqual([ID])
  })

  test('a module’s other paths are not counted', async () => {
    const live = aModule()
    stops.push(live.stop)
    const used: string[] = []
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => ({ origin: live.origin, token: null }),
      using: (id) => {
        used.push(id)
        return () => {}
      },
    })
    await proxy.answer(new Request(`http://127.0.0.1:4170/m/${ID}/api/x`), routeOf(null, `/m/${ID}/api/x`)!)
    expect(used).toEqual([])
  })
})

/*
 * #766: once an agent's client had given up on its doors after a restart, only its session hooks still reached its
 * module — through the host's stable address — and a hook never woke a module the host had stopped. Every hook
 * said "Kehikot did not answer (it may be restarting)" for hours while the host was up.
 */
describe('an agent session’s hook at a stopped module’s stable address', () => {
  function sleeping() {
    const state = { target: { origin: deadOrigin(), token: null } as ProxyTarget | null, starting: false, asleep: true }
    const woken: string[] = []
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => state.target,
      starting: () => state.starting,
      wake: (id) => {
        if (!state.asleep) return null
        woken.push(id)
        state.asleep = false
        state.starting = true
        setTimeout(() => {
          const fresh = aModule()
          stops.push(fresh.stop)
          state.target = { origin: fresh.origin, token: null }
        }, 100)
        return { ok: true }
      },
      log: () => {},
      holdMs: 5_000,
      pollMs: 20,
    })
    return { proxy, woken }
  }
  const hook = (method: string) =>
    new Request(`http://127.0.0.1:4170/m/${ID}/api/guard?session=s`, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })

  test('a POST wakes it, is held while it starts, and is answered by the new process', async () => {
    const { proxy, woken } = sleeping()
    const answer = await proxy.answer(hook('POST'), routeOf(null, `/m/${ID}/api/guard`)!)
    expect(woken).toEqual([ID])
    expect(answer.status).toBe(204)
  })

  test('a GET is no agent at work: it wakes nothing', async () => {
    const { proxy, woken } = sleeping()
    const answer = await proxy.answer(hook('GET'), routeOf(null, `/m/${ID}/api/guard`)!)
    expect(woken).toEqual([])
    expect(answer.status).not.toBe(204)
  })
})

/*
 * #770: a call sent to a module that was stopped a moment ago (an idle stop between the host's look and the send)
 * found nothing taking the connection. Nothing of it was sent, so it is held while the module is woken and sent to the
 * new process, once, instead of failing.
 */
describe('a call whose module went just before it was sent', () => {
  test('is woken, held and answered by the new process — not refused, not reset', async () => {
    const old = aModule()
    stops.push(old.stop)
    const state = { target: { origin: old.origin, token: null } as ProxyTarget | null, starting: false }
    const woken: string[] = []
    let sends = 0
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => state.target,
      starting: () => state.starting,
      wake: (id) => {
        woken.push(id)
        state.starting = true
        setTimeout(() => {
          const fresh = aModule()
          stops.push(fresh.stop)
          state.target = { origin: fresh.origin, token: null }
        }, 100)
        return { ok: true }
      },
      /* The first send finds the old process gone: refused, as a socket nothing listens on is. */
      fetch: (async (url: string, init?: RequestInit) => {
        sends += 1
        if (sends === 1) throw Object.assign(new Error('Unable to connect. Is the computer able to access the url?'), { code: 'ConnectionRefused' })
        return fetch(url, init)
      }) as typeof fetch,
      log: () => {},
      holdMs: 5_000,
      pollMs: 20,
    })
    const sent = JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call' })
    /* With its length, as an agent's client sends a call: read whole, so it can be sent again. */
    const call = new Request(`http://127.0.0.1:4170${DOOR}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'content-length': String(sent.length) },
      body: sent,
    })
    const answer = await proxy.answer(call, route())
    expect(woken).toEqual([ID])
    expect(answer.status).toBe(200)
    expect(((await answer.json()) as { id: number }).id).toBe(7)
    expect(sends).toBe(2)
  })

  test('a send that failed after it may have reached the module is not sent again', async () => {
    const live = aModule()
    stops.push(live.stop)
    let sends = 0
    const proxy = new ModuleProxy({
      port: 4170,
      target: () => ({ origin: live.origin, token: null }),
      starting: () => false,
      wake: () => ({ ok: true }),
      fetch: (async () => {
        sends += 1
        throw Object.assign(new Error('The socket connection was closed unexpectedly.'), { code: 'ECONNRESET' })
      }) as unknown as typeof fetch,
      log: () => {},
      holdMs: 500,
      pollMs: 20,
    })
    const answer = await proxy.answer(rpc('tools/call', 8), route())
    expect(sends).toBe(1)
    expect(answer.status).not.toBe(200)
  })
})
