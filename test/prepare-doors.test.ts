import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PREPARE_SAYS, WELL_KNOWN, manifestSchema } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { anyPreparing, prepareOfToken } from '../server/agents/prepareStarts.ts'
import type { Door } from '../server/mcp/door.ts'
import { mcp } from '../server/mcp/mcp.ts'
import { toolList } from '../server/mcp/registry.ts'
import { ModuleProxy, forCaller, type CallerPlace, type ProxyTarget, type SocketData } from '../server/modules/moduleProxy.ts'
import { own } from '../server/guard.ts'
import { ensureDoorPlaces } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'

/**
 * A conversation that only reads (protocol 2.126.0), at every door this host answers or passes on: the host's record of
 * the start says it (`prepareOfToken`), the host's own door lists it only read-only tools and refuses the rest, and the
 * module doors it proxies do the same before the module is reached.
 */

const TOKEN = 'p'.repeat(32)
const OTHER = 'o'.repeat(32)
const DRAFT = { module: 'stand.planner', id: 'd-1', epic: null }

let folder: string
let db: Database
let starts: AgentStarts
let project: number

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'prepare-doors-')))
  db = open(join(folder, 'frame.sqlite'))
  ensureDoorPlaces(db)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project.id
  starts = new AgentStarts(db)
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A start in project 1 bound to a token; `prepare` marks it as one that only reads. */
function started(token: string, prepare: boolean, conversation = `c-${token.slice(0, 1)}`) {
  const { row } = starts.byPerson({ project, module: 'stand.planner', asker: null, agent: { module: 'stand.one', name: 'One' }, title: `t ${token}`, brief: 'b', place: null, folder, step: null, prepared: prepare ? 'd' : null })
  if (prepare) starts.prepared(row.id, DRAFT)
  starts.answered(row.id, conversation, false)
  starts.bound(row.id, token)
  return row
}
const here = (token: string, at?: number) => ({ token, via: 'token' as const, module: 'stand.one', conversation: null, project: { id: at ?? project } })

describe('the record says who only reads', () => {
  test('by the token the start was bound to, with its draft, in its own project only', () => {
    expect(anyPreparing(db)).toBe(false)
    started(TOKEN, true)
    started(OTHER, false)
    expect(anyPreparing(db)).toBe(true)
    expect(prepareOfToken(db, here(TOKEN))).toEqual({ prepare: true, draft: DRAFT })
    expect(prepareOfToken(db, here(OTHER))).toBeNull()
    expect(prepareOfToken(db, here(TOKEN, project + 1))).toBeNull()
    expect(prepareOfToken(db, { ...here('x'.repeat(32)), conversation: 'c-p' })).toEqual({ prepare: true, draft: DRAFT })
  })
  test('a start that failed names none', () => {
    const row = started(TOKEN, true)
    starts.ended(row.id, 'failed', 'no')
    expect(prepareOfToken(db, here(TOKEN))).toBeNull()
  })
})

describe('the host’s own door', () => {
  /* What the server hands the door (`mcpDoor` in server.ts): the place, and whether the record says it only reads. */
  const door = (token: string) => ({ db, here: { ...here(token), project: { id: project, path: folder } }, readsOnly: prepareOfToken(db, here(token)) !== null }) as unknown as Door
  const listed = async (token: string) => ((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' } as never, door(token), { name: 'host', version: '0' })).body as { result: { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] } }).result.tools
  const called = async (token: string, name: string) =>
    ((await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } } as never, door(token), { name: 'host', version: '0' })).body as { result: { content: { text: string }[]; isError?: boolean } }).result

  test('lists a caller that only reads only what only reads, and every caller else everything', async () => {
    started(TOKEN, true)
    started(OTHER, false)
    const reading = await listed(TOKEN)
    expect(reading.length).toBeGreaterThan(0)
    expect(reading.every((one) => one.annotations?.readOnlyHint === true)).toBe(true)
    expect((await listed(OTHER)).length).toBe(toolList().length)
    expect(reading.length).toBeLessThan(toolList().length)
  })
  test('refuses it a tool that changes something, in words, whatever it is called with', async () => {
    started(TOKEN, true)
    const changing = toolList().find((one) => (one as { annotations?: { readOnlyHint?: boolean } }).annotations?.readOnlyHint !== true)!
    const said = await called(TOKEN, changing.name)
    expect(said).toMatchObject({ isError: true, content: [{ text: PREPARE_SAYS.door }] })
  })
})

describe('the module doors this host passes on', () => {
  const READS = { name: 'read_it', annotations: { readOnlyHint: true } }
  const WRITES = { name: 'write_it', annotations: { readOnlyHint: false } }
  const DRAFTS = { name: 'propose_fields', acts: 'caller-draft', annotations: { readOnlyHint: true } }
  const listing = { jsonrpc: '2.0', id: 1, result: { tools: [READS, WRITES, DRAFTS] } }
  const names = (text: string | null) => (JSON.parse(text!) as typeof listing).result.tools.map((one) => one.name)
  const json = () => new Response(JSON.stringify(listing), { headers: { 'content-type': 'application/json' } })

  test('tools/list: a caller that only reads gets the read-only tools, and its own draft’s tool only from that draft’s module', async () => {
    const reading: CallerPlace = { step: null, prepare: true, draft: DRAFT }
    expect(names(await forCaller(json(), async () => reading, { module: 'stand.planner', ask: true }))).toEqual(['read_it', 'propose_fields'])
    expect(names(await forCaller(json(), async () => reading, { module: 'stand.other', ask: true }))).toEqual(['read_it'])
    expect(names(await forCaller(json(), async () => ({ step: null }), { module: 'stand.planner', ask: true }))).toEqual(['read_it', 'write_it'])
  })

  describe('through the proxy, to a door that answers', () => {
    const ID = 'stand.planner'
    const targets = new Map<string, ProxyTarget>()
    let calls: string[] = []
    let place: CallerPlace | null = null
    let module: ReturnType<typeof Bun.serve>
    let host: ReturnType<typeof Bun.serve>
    beforeAll(() => {
      module = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(request) {
          if (new URL(request.url).pathname === WELL_KNOWN) {
            return Response.json(manifestSchema.parse({ kind: 'kehikot.module', protocol: 2, id: ID, name: 'Planner', version: '1.0.0', entry: '/app', modes: [{ id: 'main', label: 'Main' }], partless: 'A stand-in with nothing in it that belongs to a part.' }))
          }
          const rpc = (await request.json()) as { id: number; method: string; params?: { name?: string } }
          if (rpc.method === 'tools/list') return Response.json({ ...listing, id: rpc.id })
          calls.push(String(rpc.params?.name))
          return Response.json({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: 'done' }] } })
        },
      })
      targets.set(ID, { origin: `http://127.0.0.1:${module.port}`, token: null })
      const deps = { port: 0, check: 'c', target: (wanted: { id: string }) => targets.get(wanted.id) ?? null, callerPlace: async () => place, preparing: () => true }
      const proxy = new ModuleProxy(deps)
      let hosts: ReadonlySet<string> = new Set()
      host = Bun.serve<SocketData>({ hostname: '127.0.0.1', port: 0, fetch: async (request, srv) => ((await proxy.handle(request, srv, hosts)) as Response | null) ?? new Response('host', { status: 200 }) })
      deps.port = host.port!
      hosts = own({}, host.port!, [`http://127.0.0.1:${host.port}`]).hosts
    })
    afterAll(() => {
      module.stop(true)
      host.stop(true)
    })
    const rpc = async (body: unknown) => {
      const text = JSON.stringify(body)
      const response = await fetch(`http://127.0.0.1:${host.port}/m/${ID}/mcp?kehikot-place=${TOKEN}`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(text.length) }, body: text })
      const said = await response.text()
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${said}`)
      return JSON.parse(said) as { result: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean } }
    }

    test('a caller that only reads: the changing tool is not listed, and its call never reaches the module', async () => {
      calls = []
      place = { step: null, prepare: true, draft: DRAFT }
      expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools!.map((one) => one.name)).toEqual(['read_it', 'propose_fields'])
      expect((await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'write_it' } })).result).toMatchObject({ isError: true, content: [{ text: PREPARE_SAYS.door }] })
      expect((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'never_listed' } })).result.isError).toBe(true)
      expect((await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'propose_fields' } })).result.content![0]!.text).toBe('done')
      expect(calls).toEqual(['propose_fields'])
    })
    test('any other caller calls what it likes', async () => {
      calls = []
      place = { step: null }
      await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      expect((await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'write_it' } })).result.content![0]!.text).toBe('done')
      expect(calls).toEqual(['write_it'])
    })
  })
})
