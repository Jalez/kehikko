import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_DELIVERY, type ServiceProvider } from 'kehikot-module-protocol'

import { AgentMessages } from '../server/messages/agentMessages.ts'
import { createCanvas, open, type Canvas } from '../server/projects/canvases.ts'
import { doorToken, PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { createEpic } from '../server/projects/holdings.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { mcp, type Door } from '../server/mcp/mcp.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'

/**
 * One address rule for messages (#555), `project` on the message tools (#556), and who a message reached
 * and whether each was shown it (#557). Scratch projects and stand-in sessions only.
 */

const HOST = 'http://127.0.0.1:4180'
const A = 'stand.alpha'
const B = 'stand.beta'
const ONE = 'oooooooooooooooooooooooooooooooo'
const TWO = 'tttttttttttttttttttttttttttttttt'
const FAR = 'ffffffffffffffffffffffffffffffff'
const LONG_TWO = 'a18908c0-8fd8-4f00-b948-9ea5610e02f8'
const DELIVERY: ServiceProvider = { module: A, name: 'Alpha', descriptor: { name: 'Alpha', program: 'Alpha CLI', deliver: '/api/deliver', adopt: 'Type /alpha-here in it.' }, placed: null }
void AGENT_DELIVERY

let db: Database
let dirs: string[]
let thesis: Project
let paper: Project
let writing: Canvas
let records: Record<string, { conversation: string; epic: string | null; parts: string[]; kehikko: string | null } | undefined>
let places: ReturnType<typeof placeDesk>
let desk: ReturnType<typeof messageDesk>
let store: AgentMessages
let working: Map<string, boolean>

const net = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const url = new URL(request.url)
  if (url.origin === HOST) return (await places.route(request, url)) ?? new Response('{}', { status: 404 })
  if (url.pathname === '/api/kehikot/place') return Response.json({ ok: true, place: records[url.searchParams.get(PLACE_PARAM) ?? ''] ?? null })
  return new Response('{}', { status: 404 })
}) as unknown as typeof fetch

function project(name: string): Project {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), `message-addresses-${name}-`)))
  dirs.push(folder)
  const added = addProject(db, folder, name)
  if (!added.ok) throw new Error(added.why)
  return projectById(db, added.project.id)!
}

beforeEach(async () => {
  db = open(':memory:')
  dirs = []
  thesis = project('thesis')
  paper = project('paper')
  createEpic(thesis.path, { title: 'Methods', slug: 'methods' })
  writing = createCanvas(db, 'writing', thesis.id)
  store = new AgentMessages(db)
  working = new Map()
  records = {
    [ONE]: { conversation: 'conv-one', epic: 'methods', parts: [], kehikko: writing.key },
    [TWO]: { conversation: LONG_TWO, epic: 'methods', parts: [], kehikko: writing.key },
    [FAR]: { conversation: 'conv-far', epic: null, parts: [], kehikko: null },
  }
  places = placeDesk({
    db,
    inbox: new Inbox(db),
    hostUrl: () => `${HOST}/mcp`,
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async () => 'http://127.0.0.1:4701',
    messagesFor: (here, token) => desk.forNotes(here, token),
    fetch: net,
  })
  desk = messageDesk({
    db,
    messages: store,
    resolve: (token) => places.resolve(token, null),
    nameOf: () => 'Alpha',
    changed: () => {},
    working: (_project, one) => working.get(one.session) ?? null,
  })
  await issue(A, ONE, thesis)
  await issue(B, TWO, thesis)
  await issue(A, FAR, paper)
  /* ONE and FAR had a prompt since; TWO only had its token issued, so an address to it is asked of its module. */
  await notes(A, ONE, thesis)
  await notes(A, FAR, paper)
})
afterEach(() => {
  db.close()
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

async function issue(module: string, token: string, where: Project): Promise<void> {
  await net(`${HOST}/host/place`, { method: 'POST', body: JSON.stringify({ module, token, project: where.path, kehikko: where.id === thesis.id ? writing.key : null }) })
}

/** A session reads its notes, as at a prompt: the host hears from it, and it is handed what waits. */
async function notes(module: string, token: string, where: Project): Promise<void> {
  await net(`${HOST}/host/place`, { method: 'POST', body: JSON.stringify({ module, token, project: where.path, kehikko: where.id === thesis.id ? writing.key : null, messages: true }) })
}

async function call(name: string, args: Record<string, unknown>, token: string): Promise<{ text: string; isError: boolean }> {
  const key = doorToken(db, token, null, args)
  const { here } = await places.resolve(key, null)
  const door = {
    db,
    here,
    session: null,
    messaging: {
      serverAnswer: (module: string, method: 'messages.send' | 'messages.read', params: Record<string, unknown>, into?: Project | null) => desk.serverAnswer(module, method, params, null, into ?? null),
      deliverers: () => [DELIVERY],
      outside: desk.outside,
      reach: desk.reach,
    },
  } as unknown as Door
  const said = await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } as never, door, { name: 'host', version: '0' })
  const result = (said.body as { result: { content: { text: string }[]; isError?: boolean } }).result
  return { text: result.content.map((one) => one.text).join('\n'), isError: result.isError === true }
}

const address = (module: string, session: string) => JSON.stringify({ module, session })

describe('one address rule (#555)', () => {
  test('a short id is refused, never "Sent", and the whole address is named', async () => {
    const said = await call('send_message', { body: 'hello', to: { session: { module: B, session: 'a18908c0' } } }, ONE)
    expect(said.isError).toBe(true)
    expect(said.text).toStartWith('Not sent:')
    expect(said.text).not.toContain('Sent (')
    expect(said.text).toContain(`Did you mean ${address(B, LONG_TWO)}`)
    expect(store.count(thesis.id)).toBe(0)
  })

  test('an id no session has is refused; the right module with the wrong one is named', async () => {
    const none = await call('send_message', { body: 'hello', to: { session: { module: B, session: 'nobody-at-all' } } }, ONE)
    expect(none.isError).toBe(true)
    expect(none.text).toContain(`No session of ${thesis.name} has the address ${address(B, 'nobody-at-all')}`)
    const wrong = await call('send_message', { body: 'hello', to: { session: { module: A, session: LONG_TWO } } }, ONE)
    expect(wrong.isError).toBe(true)
    expect(wrong.text).toContain(address(B, LONG_TWO))
    expect(store.count(thesis.id)).toBe(0)
  })

  test('the whole address is sent, and the answer says who it reached and that it waits for a tool call', async () => {
    working.set(LONG_TWO, true)
    const said = await call('send_message', { body: 'hello', to: { session: { module: B, session: LONG_TWO } } }, ONE)
    expect(said.isError).toBe(false)
    expect(said.text).toContain('Sent (message #1).')
    expect(said.text).toContain(`In ${thesis.name} (${thesis.path}). To 1 session: ${address(B, LONG_TWO)} — not shown it yet: it is in a turn now and is shown it at its next tool call`)
  })

  test('a session of another project is named with the project to pass', async () => {
    const said = await call('send_message', { body: 'hello', to: { session: { module: A, session: 'conv-far' } } }, ONE)
    expect(said.isError).toBe(true)
    expect(said.text).toContain(`is a session of ${paper.name}, not of ${thesis.name}. Call send_message again with project: "${paper.name}"`)
  })
})

describe('project on the message tools (#556)', () => {
  test('is honoured: sent in that project, from no place of it, and read there', async () => {
    const said = await call('send_message', { body: 'over here', to: { session: { module: A, session: 'conv-far' } }, project: paper.path }, ONE)
    expect(said.isError).toBe(false)
    expect(said.text).toContain(`In ${paper.name} (${paper.path}). To 1 session: ${address(A, 'conv-far')}`)
    expect(store.count(thesis.id)).toBe(0)
    expect(store.all(paper.id).map((one) => [one.body, one.from.session, one.from.place.epic])).toEqual([['over here', 'conv-one', null]])
    const read = await call('read_messages', { project: paper.path }, ONE)
    expect(read.text).toContain('over here')
    expect(read.text).toContain(`In ${paper.name}.`)
  })

  test('a project the host does not hold is refused in words', async () => {
    const said = await call('send_message', { body: 'x', to: { project: true }, project: 'no such project' }, ONE)
    expect(said.isError).toBe(true)
    expect(said.text).toContain('This host has no project no such project')
  })

  test('an argument the tool does not take is refused, not dropped', async () => {
    const said = await call('send_message', { body: 'x', to: { project: true }, projet: paper.path }, ONE)
    expect(said.isError).toBe(true)
    expect(said.text).toContain('send_message does not take "projet"')
    expect(store.count(thesis.id) + store.count(paper.id)).toBe(0)
  })
})

describe('who a message reached (#557)', () => {
  test('a message to the project counts its sessions; read_messages says who was shown it once they were', async () => {
    working.set(LONG_TWO, false)
    await notes(B, TWO, thesis)
    const said = await call('send_message', { body: 'to everyone', to: { project: true } }, ONE)
    expect(said.text).toContain('To 1 session')
    expect(said.text).toContain('not in a turn now')
    expect((await call('read_messages', {}, ONE)).text).toContain('- #1: shown to 0 of 1.')
    await notes(B, TWO, thesis)
    const after = await call('read_messages', {}, ONE)
    expect(after.text).toContain('What this conversation sent, and who was shown it:')
    expect(after.text).toContain(`- #1: shown to 1 of 1. ${address(B, LONG_TWO)} — shown it`)
  })

  test('a message for nobody heard from says nobody has it', async () => {
    const said = await call('send_message', { body: 'anyone?', project: paper.path, to: { module: B } }, ONE)
    expect(said.isError).toBe(false)
    expect(said.text).toContain('nobody has it yet')
  })
})
