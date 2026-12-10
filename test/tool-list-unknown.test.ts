import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { ensureDoorPlaces, openSession } from '../server/messages/doorPlaces.ts'
import { holdsStaleList, mcp, type Door } from '../server/mcp/mcp.ts'
import { mcpDesk } from '../server/mcp/mcpRoutes.ts'
import { toolList } from '../server/mcp/registry.ts'
import { STARTED, holdsStale, keepListed, listedOf, revisionOf } from '../server/mcp/toolListChanged.ts'

/*
 * A session kept edit_space's schema from before `describe` for hours, after #630 taught the door to send
 * `notifications/tools/list_changed`. The door judged a session stale only when a list it was given was ON RECORD and
 * differed from now's; a session opened before the record existed (`door_sessions.listed` came with #630), or under an
 * earlier process that never recorded one, had none, so it was never told. Now a session made before this process
 * started with no list on record is told once, reads the list again, and is on record from then on. A session made in
 * this process that has not listed yet is not told (it is about to).
 */

const NOW = revisionOf(toolList())

describe('a session whose list is not on record', () => {
  let db: Database
  beforeEach(() => {
    db = new Database(':memory:')
    ensureDoorPlaces(db)
  })
  afterEach(() => db.close())

  test('made before this process started: stale until it lists; made in it: not stale', () => {
    const before = openSession(db, 'older', STARTED - 60_000)
    const fresh = openSession(db, 'newer', STARTED + 1)
    expect(listedOf(db, before)).toBeNull()
    expect(holdsStale(db, before, NOW)).toBe(true)
    expect(holdsStale(db, fresh, NOW)).toBe(false)
    keepListed(db, before, NOW)
    expect(holdsStale(db, before, NOW)).toBe(false)
    expect(holdsStale(db, before, 'a-later-build')).toBe(true)
    expect(holdsStale(db, 'not-a-session-this-door-gave', NOW)).toBe(false)
    expect(holdsStale(db, null, NOW)).toBe(false)
  })
})

describe('an agent connected before the list was on record is told when it comes back (MCP SDK client)', () => {
  let db: Database
  let server: ReturnType<typeof Bun.serve>
  let port: number
  const clients: Client[] = []

  function serve(at: number): void {
    const routes = mcpDesk({
      mcp,
      stale: holdsStaleList,
      patient: () => {},
      about: { name: 'kehikko', version: '0.0.0-test' },
      door: async (_request, _url, _body, session) =>
        ({
          db,
          here: null,
          readsOnly: false,
          session: session && /^[A-Za-z0-9_-]{16,64}$/.test(session) ? session : null,
          places: { open: (client: string) => openSession(db, client), bind: () => null },
        }) as unknown as Door,
    })
    server = Bun.serve({ hostname: '127.0.0.1', port: at, idleTimeout: 0, fetch: async (request) => (await routes.route(request, new URL(request.url))) ?? new Response(null, { status: 404 }) })
    port = server.port!
  }

  const until = async (done: () => boolean, ms = 5000): Promise<void> => {
    const end = Date.now() + ms
    while (!done()) {
      if (Date.now() > end) throw new Error('waited too long')
      await Bun.sleep(20)
    }
  }

  beforeEach(() => {
    db = new Database(':memory:')
    ensureDoorPlaces(db)
    serve(0)
  })
  afterEach(async () => {
    for (const client of clients.splice(0)) await client.close().catch(() => {})
    server.stop(true)
    db.close()
  })

  test('its stream opens again against a restarted host, it is told, and it reads the list', async () => {
    const changed: unknown[][] = []
    const client = new Client(
      { name: 'stand-in agent', version: '1.0.0' },
      { listChanged: { tools: { autoRefresh: true, debounceMs: 0, onChanged: (error, tools) => void (error ? null : changed.push(tools ?? [])) } } },
    )
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      reconnectionOptions: { initialReconnectionDelay: 50, maxReconnectionDelay: 200, reconnectionDelayGrowFactor: 1.5, maxRetries: 20 },
    })
    await client.connect(transport)
    clients.push(client)
    /* A new connection is not told before it lists. */
    await Bun.sleep(150)
    expect(changed).toEqual([])
    /* It is a session from before the record: made under an earlier process, no list on record. */
    db.query('update door_sessions set listed = null, made = ? where id = ?').run(STARTED - 60_000, transport.sessionId!)
    server.stop(true)
    serve(port)
    await until(() => changed.length > 0)
    expect(listedOf(db, transport.sessionId)).toBe(NOW)
  })
})
