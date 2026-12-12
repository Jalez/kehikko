import { afterEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'

import { ensureDoorPlaces, openSession } from '../server/messages/doorPlaces.ts'
import { LateDoors } from '../server/mcp/lateDoors.ts'
import { holdsStaleList, mcp, type Door } from '../server/mcp/mcp.ts'
import { mcpDesk } from '../server/mcp/mcpRoutes.ts'
import { toolList } from '../server/mcp/registry.ts'
import { relayedTool } from '../server/mcp/relayedTool.ts'
import { ensureSettings, recordMade } from '../server/settings/agentSettings.ts'

/*
 * Jalez/kehikko#801: a Root session showed the kehikko door as "connected, but listing their tools failed" for hours,
 * while calls through it still worked. An MCP client checks the whole `tools/list` answer against the protocol's shape
 * and drops every tool when one does not fit, or when the list is an error; Claude Code never asks again. Proved here
 * against the MCP SDK's own client, the transport Claude Code speaks.
 */

/** A module's list with one tool of every kind the protocol refuses beside one it takes. */
const ODD_TOOLS = [
  { name: 'fine', description: 'Fits.', inputSchema: { type: 'object', properties: { a: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'no_schema', description: 'No inputSchema.' },
  { name: 'string_schema', description: 'Not an object.', inputSchema: { type: 'string' } },
  { name: 'odd_hint', description: 'A hint that is not true/false.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: 'yes', title: 7, priority: 1 } },
  { name: 'odd_output', description: 'An output that is not an object schema.', inputSchema: { type: 'object' }, outputSchema: { type: 'array' } },
  { name: 'odd_props', description: 'Properties that are not an object.', inputSchema: { type: 'object', properties: ['a'] } },
  { name: 'no_description', inputSchema: { type: 'object' } },
]

let server: ReturnType<typeof Bun.serve> | null = null
const clients: Client[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {})
  server?.stop(true)
  server = null
})

function serve(door: (session: string | null, method: unknown) => Promise<Door>): number {
  const routes = mcpDesk({ mcp, stale: holdsStaleList, patient: () => {}, about: { name: 'kehikko', version: '0.0.0-test' }, door: (_r, _u, body, session) => door(session, body.method) })
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 0,
    fetch: async (request) => (await routes.route(request, new URL(request.url))) ?? new Response(null, { status: 404 }),
    /* What the host's listener answers a request that threw. */
    error: () => new Response('failed', { status: 500 }),
  })
  return server.port!
}

async function agent(port: number): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
  const client = new Client({ name: 'stand-in agent', version: '1.0.0' }, { capabilities: {} })
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`))
  await client.connect(transport)
  clients.push(client)
  return { client, transport }
}

function store(): Database {
  const db = new Database(':memory:')
  ensureDoorPlaces(db)
  ensureSettings(db)
  return db
}

const sessionDoor = (db: Database, late: LateDoors | null) => async (session: string | null) =>
  ({
    db,
    here: null,
    readsOnly: false,
    session: session && /^[A-Za-z0-9_-]{16,64}$/.test(session) ? session : null,
    late,
    places: { open: (client: string) => openSession(db, client), bind: () => null },
  }) as unknown as Door

describe('a relayed tool the protocol would refuse', () => {
  test('is left out, or kept only in the shape the protocol takes', () => {
    const kept = ODD_TOOLS.map(relayedTool)
    expect(kept.map((one) => one?.name ?? null)).toEqual(['fine', null, null, 'odd_hint', 'odd_output', null, 'no_description'])
    expect(kept[3]!.annotations).toBeUndefined()
    expect((kept[4] as { outputSchema?: unknown }).outputSchema).toBeUndefined()
    expect(kept[6]!.description).toBe('')
    expect(relayedTool({ name: 'dotted.name', inputSchema: { type: 'object' } })).toBeNull()
    for (const one of kept) if (one) expect(ListToolsResultSchema.safeParse({ tools: [one] }).success).toBe(true)
  })

  test('never fails the list of a session that started before its door was connected', async () => {
    const db = store()
    const late = new LateDoors(db, async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: ODD_TOOLS } })))
    const { client } = await agent(serve(sessionDoor(db, late)))
    /* Connected after the session started: its tools are relayed through this door. */
    recordMade(db, { module: 'kehikot.odd', name: 'odd', url: 'http://127.0.0.1:1/mcp', title: 'Odd' }, Date.now() + 60_000)
    await late.refresh()
    const listed = await client.listTools()
    const names = listed.tools.map((one) => one.name)
    expect(names).toEqual(expect.arrayContaining(['odd__fine', 'odd__odd_hint', 'odd__odd_output', 'odd__no_description']))
    expect(names.some((name) => /odd__(no_schema|string_schema|odd_props)/.test(name))).toBe(false)
    expect(names.length).toBe(toolList().length + 4)
  })

  test('this host’s own door is never relayed through itself', async () => {
    const db = store()
    const late = new LateDoors(db, async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: toolList() } })))
    const { client } = await agent(serve(sessionDoor(db, late)))
    recordMade(db, { module: 'kehikko', name: 'kehikko', url: 'http://127.0.0.1:1/mcp', title: 'Kehikot' }, Date.now() + 60_000)
    await late.refresh()
    expect((await client.listTools()).tools.length).toBe(toolList().length)
  })
})

describe('a list whose door could not be made', () => {
  test('is answered from the tools this host holds; a call still says it failed', async () => {
    const db = store()
    let failing = false
    const healthy = sessionDoor(db, null)
    /* A request on the session's stream is not what fails here. */
    const { client } = await agent(serve(async (session, method) => (failing && String(method).startsWith('tools/') ? Promise.reject(new Error('database is locked')) : healthy(session))))
    failing = true
    const started = performance.now()
    expect((await client.listTools()).tools.length).toBe(toolList().length)
    expect(performance.now() - started).toBeLessThan(1_000)
    await expect(client.callTool({ name: 'my_place', arguments: {} })).rejects.toThrow()
  })

  test('a store that cannot keep what was listed never fails the list', async () => {
    const db = store()
    const door = sessionDoor(db, null)
    const { client } = await agent(serve(door))
    db.run(`create trigger busy before update of listed on door_sessions begin select raise(abort, 'database is locked'); end`)
    expect((await client.listTools()).tools.length).toBe(toolList().length)
  })
})
