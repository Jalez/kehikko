import { wellFormed } from '../server/messages/doorPlaces.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SERVER_PASS_PATH } from 'kehikot-module-protocol'
import { askHost, forgetMessageHosts, serverPassReply } from 'kehikot-module-protocol/serve'

import { answer } from '../server/answers/answers.ts'
import { createCanvas, open, type Canvas } from '../server/projects/canvases.ts'
import { PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { createEpic } from '../server/projects/holdings.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { addProject } from '../server/projects/projects.ts'
import { serverAskDesk } from '../server/answers/serverAsk.ts'

/**
 * Protocol 2.85.0. `sessions.placeOf { session }`: a module's server asks which place an agent session
 * is filed under in a project, by the session's own id. The host answers from the records its door
 * already reads — the module that issued each place token in that project — and reads no module's folder.
 */

const HOST = 'http://127.0.0.1:4180'
const SESSIONS = 'stand.sessions'
const WORKER = 'stand.worker'
const TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const THIRD = 'cccccccccccccccccccccccccccccccc'
const ORIGIN: Record<string, string> = { [SESSIONS]: 'http://127.0.0.1:4701', [WORKER]: 'http://127.0.0.1:4702' }

let db: Database
let folder: string
let writing: Canvas
let records: Record<string, { conversation: string; epic: string | null; parts: string[]; kehikko: string | null; space?: string[] }>
let places: ReturnType<typeof placeDesk>
let ask: ReturnType<typeof serverAskDesk>
let capabilities: string[]

const net = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const url = new URL(request.url)
  if (url.origin === HOST) return (await ask.route(request, url)) ?? (await places.route(request, url)) ?? new Response('{}', { status: 404 })
  if (url.pathname === '/api/kehikot/place') {

    return Response.json({ ok: true, place: records[url.searchParams.get(PLACE_PARAM) ?? ''] ?? null })
  }
  if (url.pathname === SERVER_PASS_PATH) {
    const said = serverPassReply('GET', url.pathname, url.searchParams)!
    return Response.json(said.body, { status: said.status })
  }
  return new Response('{}', { status: 404 })
}) as unknown as typeof fetch

beforeEach(() => {
  db = open(':memory:')
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'place-of-')))
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  createEpic(folder, { title: 'Methods', slug: 'methods' })
  writing = createCanvas(db, 'writing', added.project.id)
  records = {
    [TOKEN]: { conversation: 'conv-alpha-0001', epic: 'methods', parts: ['p1'], kehikko: writing.key },
    [OTHER]: { conversation: 'conv-beta-0002', epic: null, parts: [], kehikko: null },
  }
  capabilities = ['sessions:place']
  places = placeDesk({
    db,
    inbox: new Inbox(db),
    hostUrl: () => `${HOST}/mcp`,
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async (id) => ORIGIN[id] ?? null,
    fetch: net,
  })
  ask = serverAskDesk({
    known: (id) => id in ORIGIN,
    originOf: async (id) => ORIGIN[id] ?? null,
    may: (_id, capability) => capabilities.includes(capability),
    projectAt: (at) => (at === folder ? folder : null),
    answer: () => ({ ok: false, reason: 'failed', error: 'not here' }),
    placeOf: (root, session) => places.placeOfSession(root, session),
    fetch: net,
  })
  forgetMessageHosts()
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A session's prompt: the module that runs it asks for its notes with its token, and the host keeps who issued it. */
async function prompt(token: string): Promise<void> {
  await net(`${HOST}/host/place`, { method: 'POST', body: JSON.stringify({ module: SESSIONS, token, project: folder, kehikko: writing.key }) })
}
const placeOf = (session: string, project = folder) => askHost('sessions.placeOf', { session }, { module: WORKER, project, env: { KEHIKOT_ORIGINS: HOST }, fetch: net })

describe('a recorded place is spelled as one (wellFormed)', () => {
  test('Root is `[]` with no epic and no parts; any other space goes with its epic', () => {
    expect(wellFormed({ epic: null, parts: [], kehikko: null, space: [] } as Parameters<typeof wellFormed>[0])).toBe(true)
    expect(wellFormed({ epic: 'methods', parts: [], kehikko: null, space: [] } as Parameters<typeof wellFormed>[0])).toBe(false)
    expect(wellFormed({ epic: null, parts: ['p1'], kehikko: null, space: [] } as Parameters<typeof wellFormed>[0])).toBe(false)
    expect(wellFormed({ epic: 'methods', parts: [], kehikko: null, space: ['methods', 'p1', 'fixes'] } as Parameters<typeof wellFormed>[0])).toBe(true)
    expect(wellFormed({ epic: 'other', parts: [], kehikko: null, space: ['methods'] } as Parameters<typeof wellFormed>[0])).toBe(false)
  })
})

describe('sessions.placeOf', () => {
  test('answers the place the record of that session says, now', async () => {
    await prompt(TOKEN)
    await prompt(OTHER)
    expect(await placeOf('conv-alpha-0001')).toEqual({ ok: true, data: { place: { epic: 'methods', parts: ['p1'], kehikko: writing.key } } })
    expect(await placeOf('conv-beta-0002')).toEqual({ ok: true, data: { place: { epic: null, parts: [], kehikko: null } } })
  })

  test('the space by its path of ids, one rule at every depth: Root, a top-level space and depth 3 (#561)', async () => {
    records[TOKEN] = { conversation: 'conv-alpha-0001', epic: null, parts: [], kehikko: writing.key, space: [] }
    records[OTHER] = { conversation: 'conv-beta-0002', epic: 'methods', parts: [], kehikko: null, space: ['methods'] }
    records[THIRD] = { conversation: 'conv-gamma-0003', epic: 'methods', parts: ['p1'], kehikko: null, space: ['methods', 'p1', 'fixes'] }
    for (const token of [TOKEN, OTHER, THIRD]) await prompt(token)
    /* What the host answers (`sessions.placeOf` says `space` from protocol 2.144.0). Root is a place, kept as `[]`: not dropped as a bad record. */
    expect(await places.placeOfSession(folder, 'conv-alpha-0001')).toEqual({ epic: null, parts: [], kehikko: writing.key, space: [] })
    expect(await places.placeOfSession(folder, 'conv-beta-0002')).toEqual({ epic: 'methods', parts: [], kehikko: null, space: ['methods'] })
    expect(await places.placeOfSession(folder, 'conv-gamma-0003')).toEqual({ epic: 'methods', parts: ['p1'], kehikko: null, space: ['methods', 'p1', 'fixes'] })
  })

  test('a session no record names, or a project with no tokens, has no place', async () => {
    expect(await placeOf('conv-alpha-0001')).toEqual({ ok: true, data: { place: null } })
    await prompt(TOKEN)
    expect(await placeOf('conv-nobody')).toEqual({ ok: true, data: { place: null } })
  })

  test('held to sessions:place, and to a project this host holds', async () => {
    await prompt(TOKEN)
    capabilities = []
    expect((await placeOf('conv-alpha-0001')).ok).toBe(false)
    capabilities = ['sessions:place']
    expect((await placeOf('conv-alpha-0001', '/no/such/folder')).ok).toBe(false)
  })

  test('a page is not answered', () => {
    expect(answer(WORKER, 'sessions.placeOf', { session: 'conv-alpha-0001' }, { knownModule: () => true })).toMatchObject({ ok: false })
  })
})
