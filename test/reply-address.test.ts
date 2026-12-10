import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceProvider } from 'kehikot-module-protocol'

import { AgentMessages, type Reader } from '../server/messages/agentMessages.ts'
import { createCanvas, open, type Canvas } from '../server/projects/canvases.ts'
import { doorToken, PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { createEpic } from '../server/projects/holdings.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { mcp, type Door } from '../server/mcp/mcp.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { REPLY_ADDRESS_SAYS } from '../server/messages/replyAddress.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'

/**
 * Who a message that names nobody is for (#665): a reply (`replyTo`, no `to`) goes back to the sender of
 * the message it answers and to nobody else; the whole project is `to: { project: true }`, said on
 * purpose; a message with neither is refused in words. Scratch project, stand-in sessions, the host's door.
 */

const HOST = 'http://127.0.0.1:4180'
const A = 'stand.alpha'
const B = 'stand.beta'
/* The asker in space methods, a session of another program in an unrelated sibling space results, a
   bystander in a third space and a second session in methods beside the asker. */
const ASKER = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const REPLIER = 'rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr'
const BYSTANDER = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const BESIDE = 'ssssssssssssssssssssssssssssssss'
const DELIVERY: ServiceProvider = { module: A, name: 'Alpha', descriptor: { name: 'Alpha', program: 'Alpha CLI', deliver: '/api/deliver', adopt: 'Type /alpha-here in it.' }, placed: null }

let db: Database
let folder: string
let thesis: Project
let writing: Canvas
let records: Record<string, { conversation: string; epic: string | null; parts: string[]; kehikko: string | null }>
let places: ReturnType<typeof placeDesk>
let desk: ReturnType<typeof messageDesk>
let store: AgentMessages

const net = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const url = new URL(request.url)
  if (url.origin === HOST) return (await places.route(request, url)) ?? new Response('{}', { status: 404 })
  if (url.pathname === '/api/kehikot/place') return Response.json({ ok: true, place: records[url.searchParams.get(PLACE_PARAM) ?? ''] ?? null })
  return new Response('{}', { status: 404 })
}) as unknown as typeof fetch

const MODULE_OF: Record<string, string> = { [ASKER]: A, [REPLIER]: B, [BYSTANDER]: A, [BESIDE]: B }

beforeEach(async () => {
  db = open(':memory:')
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'reply-address-')))
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  thesis = projectById(db, added.project.id)!
  for (const slug of ['methods', 'results', 'other']) createEpic(folder, { title: slug, slug })
  writing = createCanvas(db, 'writing', thesis.id)
  store = new AgentMessages(db)
  records = {
    [ASKER]: { conversation: 'conv-asker', epic: 'methods', parts: [], kehikko: writing.key },
    [REPLIER]: { conversation: 'conv-replier', epic: 'results', parts: [], kehikko: writing.key },
    [BYSTANDER]: { conversation: 'conv-bystander', epic: 'other', parts: [], kehikko: writing.key },
    [BESIDE]: { conversation: 'conv-beside', epic: 'methods', parts: [], kehikko: writing.key },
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
  desk = messageDesk({ db, messages: store, resolve: (token) => places.resolve(token, null), nameOf: (id) => id, changed: () => {} })
  for (const token of Object.keys(records)) {
    await net(`${HOST}/host/place`, { method: 'POST', body: JSON.stringify({ module: MODULE_OF[token], token, project: folder, kehikko: writing.key, messages: true }) })
  }
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

async function call(args: Record<string, unknown>, token: string): Promise<{ text: string; isError: boolean }> {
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
    },
  } as unknown as Door
  const said = await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_message', arguments: args } } as never, door, { name: 'host', version: '0' })
  const result = (said.body as { result: { content: { text: string }[]; isError?: boolean } }).result
  return { text: result.content.map((one) => one.text).join('\n'), isError: result.isError === true }
}

/** The id `Sent (message #n).` names. */
const sentId = (said: { text: string }): number => Number(/message #(\d+)/.exec(said.text)?.[1])

/** A session as the store reads for it, at its place now. */
const readerOf = (token: string): Reader => {
  const at = records[token]!
  return { module: MODULE_OF[token]!, session: at.conversation, epic: at.epic, parts: at.parts, kehikko: at.kehikko }
}

/** The bodies waiting unread for a session. */
const waiting = (token: string): string[] => store.unread(thesis.id, readerOf(token)).map((one) => one.body)

describe('a reply with no to (#665)', () => {
  test('goes to the sender of the message it answers alone: an unrelated space’s session gets nothing', async () => {
    const asked = await call({ body: 'Does results use the new loader?', kind: 'question', to: { session: { module: B, session: 'conv-replier' } } }, ASKER)
    expect(asked.isError).toBe(false)
    const replied = await call({ body: 'Yes, since Monday.', replyTo: sentId(asked) }, REPLIER)
    expect(replied.isError).toBe(false)
    expect(store.one(thesis.id, sentId(replied))!.to).toEqual({ session: { module: A, session: 'conv-asker' } })
    expect(waiting(ASKER)).toEqual(['Yes, since Monday.'])
    expect(waiting(BYSTANDER)).toEqual([])
    expect(waiting(BESIDE)).toEqual([])
  })

  test('to a message sent to a place, goes to its sender and not to the others at that place', async () => {
    const asked = await call({ body: 'Who owns the parser?', to: { place: { space: ['methods'] } } }, BESIDE)
    expect(waiting(ASKER)).toEqual(['Who owns the parser?'])
    const replied = await call({ body: 'I do.', replyTo: sentId(asked) }, ASKER)
    expect(store.one(thesis.id, sentId(replied))!.to).toEqual({ session: { module: B, session: 'conv-beside' } })
    expect(waiting(BESIDE)).toEqual(['I do.'])
    expect(waiting(BYSTANDER)).toEqual([])
    expect(waiting(REPLIER)).toEqual([])
  })

  test('to a message sent to the whole project, goes to its sender and never to the project again', async () => {
    const asked = await call({ body: 'Anyone on the loader?', to: { project: true } }, ASKER)
    expect(waiting(BYSTANDER)).toEqual(['Anyone on the loader?'])
    const replied = await call({ body: 'Me.', replyTo: sentId(asked) }, REPLIER)
    expect(store.one(thesis.id, sentId(replied))!.to).toEqual({ session: { module: A, session: 'conv-asker' } })
    expect(waiting(BYSTANDER)).toEqual(['Anyone on the loader?'])
    expect(waiting(BESIDE)).toEqual(['Anyone on the loader?'])
  })

  test('to its own message, follows up with that message’s audience', async () => {
    const first = await call({ body: 'Starting on the loader.', to: { session: { module: B, session: 'conv-replier' } } }, ASKER)
    const more = await call({ body: 'Done with it.', replyTo: sentId(first) }, ASKER)
    expect(store.one(thesis.id, sentId(more))!.to).toEqual({ session: { module: B, session: 'conv-replier' } })
    expect(waiting(REPLIER)).toEqual(['Starting on the loader.', 'Done with it.'])
  })

  test('to a module’s own message, goes to that module, which reads what is sent to it', async () => {
    const notice = store.send(thesis.id, { module: 'stand.queue', name: 'Queue', session: '', epic: null, parts: [], kehikko: null }, 'Run passed.', { session: { module: A, session: 'conv-asker' } }, null, { kind: 'report', notice: true })
    if (!notice.ok) throw new Error(notice.why)
    const replied = await call({ body: 'Thanks, run it again.', replyTo: notice.id }, ASKER)
    expect(store.one(thesis.id, sentId(replied))!.to).toEqual({ module: 'stand.queue' })
    expect(store.mine(thesis.id, 'stand.queue', { limit: 10 }).messages.map((one) => one.body)).toContain('Thanks, run it again.')
    expect(waiting(BYSTANDER)).toEqual([])
  })

  test('to a message this conversation could not read, or one that is not there, is refused and sends nothing', async () => {
    const elsewhere = await call({ body: 'Private.', to: { session: { module: B, session: 'conv-replier' } } }, ASKER)
    const kept = store.count(thesis.id)
    const nosy = await call({ body: 'Answering that.', replyTo: sentId(elsewhere) }, BYSTANDER)
    expect(nosy).toEqual({ text: `Not sent: ${REPLY_ADDRESS_SAYS.unknown(sentId(elsewhere))}`, isError: true })
    expect((await call({ body: 'Answering nothing.', replyTo: 999 }, ASKER)).isError).toBe(true)
    expect(store.count(thesis.id)).toBe(kept)
  })
})

describe('a message that names nobody (#665)', () => {
  test('is refused in words that say how to address one, and nobody is sent anything', async () => {
    const said = await call({ body: 'Hello?' }, ASKER)
    expect(said).toEqual({ text: `Not sent: ${REPLY_ADDRESS_SAYS.nobody}`, isError: true })
    expect(said.text).toContain('{"project":true}')
    expect(said.text).toContain('replyTo')
    expect(store.count(thesis.id)).toBe(0)
  })

  test('the whole project is said on purpose, and reaches every session', async () => {
    const said = await call({ body: 'Rebasing main in five minutes.', to: { project: true } }, ASKER)
    expect(said.isError).toBe(false)
    for (const token of [REPLIER, BYSTANDER, BESIDE]) expect(waiting(token)).toEqual(['Rebasing main in five minutes.'])
  })
})
