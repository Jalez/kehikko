import { afterEach, describe, expect, test } from 'bun:test'

import { closingAfter, isDoorPath } from '../server/mcp/doorConnections.ts'

/*
 * #801: after a Kehikot restart Claude Code listed its doors as "connected, but listing their tools failed".
 * Its own logs (2026-12-14 16:37Z) say why: the reconnect's `initialize` was answered, then `tools/list` failed
 * with ECONNRESET three times in 750 ms, on sockets its pool kept from before the restart. A door's answer now
 * ends its connection, so a restart leaves no socket in any agent's pool.
 */

describe('which answers end their connection', () => {
  test('the host’s door and every module’s door through it', () => {
    for (const path of ['/mcp', '/m/kehikot.claude/mcp', '/m/kehikot.queue/mcp']) expect(isDoorPath(path)).toBe(true)
    for (const path of ['/', '/host/watch', '/m/kehikot.claude/', '/m/kehikot.claude/api/x', '/mcp/x', '/m//mcp']) expect(isDoorPath(path)).toBe(false)
  })

  test('a door’s answer says Connection: close, whether its headers can be changed or not', async () => {
    expect(closingAfter('/mcp', new Response('{}')).headers.get('connection')).toBe('close')
    const relayed = await fetch(`data:application/json,{}`)
    const closed = closingAfter('/m/kehikot.queue/mcp', relayed)
    expect(closed.headers.get('connection')).toBe('close')
    expect(await closed.text()).toBe('{}')
  })

  test('nothing else is touched: the page, its streams, a socket upgrade', () => {
    const page = new Response('x')
    expect(closingAfter('/host/watch', page)).toBe(page)
    expect(page.headers.get('connection')).toBeNull()
  })
})

/*
 * The failure itself, end to end: Bun's `fetch` (Claude Code's runtime) behind a front that passes bytes on and holds
 * the port, as the desktop shell's does (`front.rs`), across a restart of the server behind it.
 */
interface Front {
  port: number
  to(port: number): void
  /** The server behind went away: every connection passed on to it is half-closed towards its caller, as the shell's are. */
  drop(): void
  stop(): void
}

function front(): Front {
  let upstream = 0
  const pairs = new Set<{ client: Bun.Socket<unknown>; server: Bun.Socket<unknown> | null; queued: Uint8Array[]; gone: boolean }>()
  type Pair = typeof pairs extends Set<infer P> ? P : never
  const listener = Bun.listen<Pair>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      async open(client) {
        const pair: Pair = { client, server: null, queued: [], gone: false }
        client.data = pair
        pairs.add(pair)
        pair.server = await Bun.connect({
          hostname: '127.0.0.1',
          port: upstream,
          socket: {
            open(server) {
              for (const chunk of pair.queued) server.write(chunk)
              pair.queued = []
            },
            data(_server, chunk) {
              client.write(chunk)
            },
            /* As `copy` in front.rs: the side that ended closes the other's WRITING side only, and the front goes on reading it. */
            close() {
              pairs.delete(pair)
              pair.gone = true
              client.shutdown()
            },
            error() {
              pair.gone = true
              client.shutdown()
            },
          },
        })
      },
      data(client, chunk) {
        const pair = client.data
        /* Bytes for a server that is gone: the write fails and the connection ends under the caller. */
        if (pair.gone) return void client.terminate()
        if (pair.server) pair.server.write(chunk)
        else pair.queued.push(new Uint8Array(chunk))
      },
      close(client) {
        pairs.delete(client.data)
        client.data.server?.end()
      },
    },
  })
  return {
    port: listener.port,
    to: (port) => void (upstream = port),
    drop() {
      for (const pair of [...pairs]) pair.server?.end()
    },
    stop: () => listener.stop(true),
  }
}

const servers: { stop(close?: boolean): void }[] = []
let held: Front | null = null
afterEach(() => {
  for (const one of servers.splice(0)) one.stop(true)
  held?.stop()
  held = null
})

function door(answer: (path: string, response: Response) => Response) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const path = new URL(request.url).pathname
      await request.text()
      return answer(path, Response.json({ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'my_place' }] } }))
    },
  })
  servers.push(server)
  return server
}

/** Sessions listing tools on their doors, then again right after the server behind the front restarted. How many calls failed after it. */
async function restartUnder(answer: (path: string, response: Response) => Response, sessions = 24): Promise<number> {
  held = front()
  held.to(door(answer).port!)
  const url = (n: number) => `http://127.0.0.1:${held!.port}/m/kehikot.m${n % 6}/mcp`
  const list = (n: number) => fetch(url(n), { method: 'POST', body: '{"jsonrpc":"2.0","id":2,"method":"tools/list"}', keepalive: true }).then((r) => r.json())
  await Promise.all(Array.from({ length: sessions }, (_, n) => list(n)))
  await Promise.all(Array.from({ length: sessions }, (_, n) => list(n)))
  /* The restart: the old server goes, the front ends what it passed on, a new server answers on another port. */
  servers.shift()!.stop(true)
  held.drop()
  held.to(door(answer).port!)
  let failed = 0
  await Promise.all(
    Array.from({ length: sessions }, (_, n) =>
      list(n).catch(() => {
        failed += 1
      }),
    ),
  )
  return failed
}

describe('a restart under agents that keep their connections', () => {
  test('with the door’s answers ending their connections, no call after the restart fails', async () => {
    expect(await restartUnder(closingAfter)).toBe(0)
  })
})
