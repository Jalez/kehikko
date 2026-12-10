import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { onlyReads } from 'kehikot-module-protocol'

import { ensureDoorPlaces, openSession } from '../server/messages/doorPlaces.ts'
import { holdsStaleList, mcp, type Door } from '../server/mcp/mcp.ts'
import { mcpDesk } from '../server/mcp/mcpRoutes.ts'
import { toolList } from '../server/mcp/registry.ts'
import { listedOf, revisionOf } from '../server/mcp/toolListChanged.ts'

/*
 * #630: an agent kept the host door's tool descriptions from before an update until its conversation restarted,
 * and followed rules the host no longer had. The door now declares `tools: { listChanged: true }` and sends
 * `notifications/tools/list_changed` when the list a connection holds is not the one it would be given now — on
 * the stream the client holds open (`GET /mcp`), or beside the answer to its next call.
 *
 * Proved against the MCP SDK's own client (`@modelcontextprotocol/sdk`), the transport Claude Code and other agents
 * speak: its `listChanged.tools` handler asks `tools/list` again only for a server that declares `listChanged`, so
 * on `main` (which declared `tools: {}` and had no stream) none of this happens.
 */

let db: Database
let readsOnly: boolean
let server: ReturnType<typeof Bun.serve>
let port: number
/** The streams agents hold open on the host serving now. */
let streams: { size: number }
const clients: Client[] = []

const desk = () =>
  mcpDesk({
    mcp,
    stale: holdsStaleList,
    patient: () => {},
    about: { name: 'kehikko', version: '0.0.0-test' },
    door: async (_request, _url, _body, session) =>
      ({
        db,
        here: null,
        readsOnly,
        session: session && /^[A-Za-z0-9_-]{16,64}$/.test(session) ? session : null,
        places: { open: (client: string) => openSession(db, client), bind: () => null },
      }) as unknown as Door,
  })

/** This host, serving the door on `at` (0: any free port the system gives). */
function serve(at: number): void {
  const routes = desk()
  streams = routes.streams
  server = Bun.serve({ hostname: '127.0.0.1', port: at, idleTimeout: 0, fetch: async (request) => (await routes.route(request, new URL(request.url))) ?? new Response(null, { status: 404 }) })
  port = server.port!
}

/** An agent's client, telling `changed` every time it was told the list changed and read it again. */
async function agent(changed: { name: string }[][]): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
  const client = new Client(
    { name: 'stand-in agent', version: '1.0.0' },
    { listChanged: { tools: { autoRefresh: true, debounceMs: 0, onChanged: (error, tools) => void (error ? null : changed.push(tools ?? [])) } } },
  )
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    reconnectionOptions: { initialReconnectionDelay: 50, maxReconnectionDelay: 200, reconnectionDelayGrowFactor: 1.5, maxRetries: 20 },
  })
  await client.connect(transport)
  clients.push(client)
  return { client, transport }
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
  readsOnly = false
  serve(0)
})

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {})
  server.stop(true)
  db.close()
})

describe('the host door tells an agent when the tool list it holds changed (#630)', () => {
  test('it declares tools.listChanged, and gives every client a session to be told on', async () => {
    const { client, transport } = await agent([])
    expect(client.getServerCapabilities()?.tools).toEqual({ listChanged: true })
    expect(transport.sessionId).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
    const listed = await client.listTools()
    expect(listed.tools.map((one) => one.name)).toEqual(toolList().map((one) => one.name))
    expect(listedOf(db, transport.sessionId)).toBe(revisionOf(toolList()))
  })

  test('a host updated and restarted under a running agent: the agent’s stream opens again and it reads the new list', async () => {
    const changed: { name: string }[][] = []
    const { client, transport } = await agent(changed)
    await client.listTools()
    /* The stream the agent holds open (`GET /mcp`) is open. */
    await until(() => streams.size === 1)
    /* The list it holds was given by the build before the update. */
    db.query('update door_sessions set listed = ? where id = ?').run('the-build-before', transport.sessionId!)
    /* The host restarts on the same address: the old process's stream ends, and the agent opens it again. */
    server.stop(true)
    serve(port)
    await until(() => changed.length > 0)
    expect(streams.size).toBe(1)
    expect(changed[0]!.map((one) => one.name)).toEqual(toolList().map((one) => one.name))
    expect(listedOf(db, transport.sessionId)).toBe(revisionOf(toolList()))
  })

  test('what a connection may call changed while it works: it is told beside the answer to its next call', async () => {
    readsOnly = true
    const changed: { name: string }[][] = []
    const { client } = await agent(changed)
    expect((await client.listTools()).tools.length).toBe(toolList().filter(onlyReads).length)
    /* The conversation that only read may act now. */
    readsOnly = false
    const answer = await client.callTool({ name: 'no_such_tool', arguments: {} })
    expect(answer.isError).toBe(true)
    await until(() => changed.length > 0)
    expect(changed[0]!.length).toBe(toolList().length)
  })

  test('a connection that holds the list it would be given is told nothing', async () => {
    const changed: { name: string }[][] = []
    const { client } = await agent(changed)
    await client.listTools()
    await client.callTool({ name: 'no_such_tool', arguments: {} })
    await Bun.sleep(150)
    expect(changed).toEqual([])
  })

  test('the stream is only for a session this door gave out', async () => {
    const ask = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${port}/mcp`, { headers })
    expect((await ask({ accept: 'text/event-stream' })).status).toBe(405)
    expect((await ask({ accept: 'text/event-stream', 'mcp-session-id': 'x'.repeat(24) })).status).toBe(405)
    const held = openSession(db, 'someone')
    expect((await ask({ accept: 'application/json', 'mcp-session-id': held })).status).toBe(405)
  })
})
