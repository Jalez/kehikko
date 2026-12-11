import { beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'

import { ensureDoorPlaces, openSession } from '../server/messages/doorPlaces.ts'
import { holdsStaleList, mcp, type Door } from '../server/mcp/mcp.ts'
import { LateDoors } from '../server/mcp/lateDoors.ts'
import { keepListed, revisionOf } from '../server/mcp/toolListChanged.ts'
import { ensureSettings, recordMade } from '../server/settings/agentSettings.ts'

/*
 * #773: a module's door connected after a conversation started was not reachable from it until it restarted, since
 * an agent reads its MCP servers once. This host's door, which every session has, now relays such a door's tools.
 */

const TRY_TOOLS = [
  { name: 'read_try', description: 'What Try it runs.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'press_try', description: 'Not read-only.', inputSchema: { type: 'object' } },
]

let db: Database
let calls: { url: string; method: string; params: unknown }[]
let late: LateDoors

beforeEach(() => {
  db = new Database(':memory:')
  ensureDoorPlaces(db)
  ensureSettings(db)
  calls = []
  late = new LateDoors(db, async (url, init) => {
    const body = JSON.parse(String(init.body)) as { method: string; params: unknown }
    calls.push({ url, method: body.method, params: body.params })
    const result = body.method === 'tools/list' ? { tools: TRY_TOOLS } : { content: [{ type: 'text', text: 'Nothing has been tried.' }] }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }))
  })
})

const doorFor = (session: string, readsOnly = false, placeToken: string | null = null) =>
  ({ db, here: null, readsOnly, session, late, placeToken, places: { open: (client: string) => openSession(db, client), bind: () => null } }) as unknown as Door
const ask = (door: Door, method: string, params: Record<string, unknown> = {}) => mcp({ jsonrpc: '2.0', id: 1, method, params } as never, door, { name: 'kehikko', version: '0' })
const names = async (door: Door) => ((await ask(door, 'tools/list')).body as { result: { tools: { name: string }[] } }).result.tools.map((one) => one.name)

describe('a module door connected after the conversation started', () => {
  test('is listed through this door, as <server>__<tool>, and its call is relayed to the module as made', async () => {
    const session = openSession(db, 'claude', 1_000)
    recordMade(db, { module: 'kehikot.try', name: 'try', url: 'http://127.0.0.1:8180/mcp', title: 'Try it' }, 2_000)
    const door = doorFor(session)
    expect(await names(door)).toEqual(expect.arrayContaining(['try__read_try', 'try__press_try']))
    const answer = await ask(door, 'tools/call', { name: 'try__read_try', arguments: { project: '/p' } })
    expect((answer.body as { result: { content: { text: string }[] } }).result.content[0]!.text).toBe('Nothing has been tried.')
    expect(calls.at(-1)).toEqual({ url: 'http://127.0.0.1:8180/mcp', method: 'tools/call', params: { name: 'read_try', arguments: { project: '/p' } } })
  })

  test('a conversation started after it has the module’s own server, and is given no relay', async () => {
    recordMade(db, { module: 'kehikot.try', name: 'try', url: 'http://127.0.0.1:8180/mcp', title: 'Try it' }, 2_000)
    const session = openSession(db, 'claude', 3_000)
    expect((await names(doorFor(session))).some((name) => name.startsWith('try__'))).toBe(false)
  })

  test('a conversation that only reads is listed and may call only what the module marks read-only', async () => {
    const session = openSession(db, 'claude', 1_000)
    recordMade(db, { module: 'kehikot.try', name: 'try', url: 'http://127.0.0.1:8180/mcp', title: 'Try it' }, 2_000)
    const door = doorFor(session, true)
    const listed = await names(door)
    expect(listed).toContain('try__read_try')
    expect(listed).not.toContain('try__press_try')
    await ask(door, 'tools/call', { name: 'try__press_try', arguments: {} })
    expect(calls.some((one) => one.method === 'tools/call')).toBe(false)
  })

  test('the session holding the list from before is told it changed, beside its next answer', async () => {
    const session = openSession(db, 'claude', 1_000)
    const door = doorFor(session)
    await names(door)
    expect(holdsStaleList(door)).toBe(false)
    recordMade(db, { module: 'kehikot.try', name: 'try', url: 'http://127.0.0.1:8180/mcp', title: 'Try it' }, 2_000)
    const answered = await ask(door, 'tools/call', { name: 'my_place', arguments: {} })
    expect((answered as { notify?: unknown[] }).notify).toEqual([{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }])
    keepListed(db, session, revisionOf([]))
  })

  test('a relayed call carries the calling session’s own place token, as its direct call would, and nothing of the host’s', async () => {
    const session = openSession(db, 'claude', 1_000)
    recordMade(db, { module: 'kehikot.try', name: 'try', url: 'http://127.0.0.1:8180/mcp?kehikot-place=someone-elses-token-xxxxxxx', title: 'Try it' }, 2_000)
    const token = 'A'.repeat(32)
    await ask(doorFor(session, false, token), 'tools/call', { name: 'try__read_try', arguments: { project: '/p', placeToken: token } })
    const last = calls.at(-1)!
    expect(new URL(last.url).searchParams.getAll('kehikot-place')).toEqual([token])
    expect(last.params).toEqual({ name: 'read_try', arguments: { project: '/p' } })
    await ask(doorFor(session), 'tools/call', { name: 'try__read_try', arguments: {} })
    expect(new URL(calls.at(-1)!.url).searchParams.has('kehikot-place')).toBe(false)
  })
})

describe('names: the host’s own always win, and nothing collides', () => {
  test('a relayed name that is one of the host’s tools is never listed or relayed; a host tool is always the host’s', async () => {
    const session = openSession(db, 'claude', 1_000)
    recordMade(db, { module: 'kehikot.try', name: 'try', url: 'http://127.0.0.1:8180/mcp', title: 'Try it' }, 2_000)
    await late.refresh()
    expect(late.toolsFor(session, false, new Set(['try__read_try'])).map((one) => one.name)).toEqual(['try__press_try'])
    expect(late.find(session, 'try__read_try', false, new Set(['try__read_try']))).toBeNull()
    /* my_place is the host's: answered by the host, never sent to a module. */
    await ask(doorFor(session), 'tools/call', { name: 'my_place', arguments: {} })
    expect(calls.some((one) => one.method === 'tools/call')).toBe(false)
  })

  test('two doors that would make the same name are both left out; a tool or door name with __ is never relayed', async () => {
    const session = openSession(db, 'claude', 1_000)
    const listing = new LateDoors(db, async (url) => {
      const tools = url.includes('8181') ? [{ name: 'b__c', description: '', inputSchema: {} }, { name: 'ok', description: '', inputSchema: {} }] : [{ name: 'c', description: '', inputSchema: {} }]
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools } }))
    })
    recordMade(db, { module: 'kehikot.a', name: 'a', url: 'http://127.0.0.1:8181/mcp', title: 'A' }, 2_000)
    recordMade(db, { module: 'kehikot.ab', name: 'a__b', url: 'http://127.0.0.1:8182/mcp', title: 'AB' }, 2_000)
    await listing.refresh()
    expect(listing.toolsFor(session, false).map((one) => one.name)).toEqual(['a__ok'])
  })
})

