import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PLACE_TOKEN_ARG, messageMineResult, messageReadResult, type ServiceProvider } from 'kehikot-module-protocol'

import { AgentMessages } from '../server/messages/agentMessages.ts'
import { createCanvas, open, type Canvas } from '../server/projects/canvases.ts'
import { doorToken, openSession, PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { deliveryKnocker } from '../server/messages/doorMessages.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { mcp, type Door } from '../server/mcp/mcp.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { placeDesk } from '../server/agents/placeRoutes.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'

/**
 * Jalez/kehikko#834: a question a session asks Agent Questions, and the person's answer back to it, the whole
 * way through this host. The session asks with `send_message` to `{ module: 'kehikot.orchestrator' }` with
 * choices; the module's page reads it (`messages.mine`); the person presses a choice there, which the page
 * relays as theirs (`/host/messages/say`, replying to the question); the host keeps it for that session alone
 * and knocks on the module that runs the session (`agent.delivery`); and the session has it — what its module
 * reads for it on the knock, and its own `read_messages`. Both ways a session reaches the door: placed after it
 * started, passing its key as `placeToken` on a connection of its own (a background job whose turn ended: idle),
 * and launched with the key on the door's URL (live).
 */

const HOST = 'http://127.0.0.1:4180'
const CLAUDE = 'kehikot.claude'
const QUESTIONS = 'kehikot.orchestrator'
const CLAUDE_ORIGIN = 'http://127.0.0.1:4701'
const DELIVERY: ServiceProvider = {
  module: CLAUDE,
  name: 'Claude',
  descriptor: { name: 'Claude', program: 'Claude Code', deliver: '/api/delivery/deliver', adopt: 'Type /kehikot-here in it.' },
  placed: null,
}
const IDLE = 'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii'
const LIVE = 'vvvvvvvvvvvvvvvvvvvvvvvvvvvvvvvv'

let db: Database
let folder: string
let project: Project
let writing: Canvas
let records: Record<string, { conversation: string; epic: string | null; parts: string[]; kehikko: string | null }>
let places: ReturnType<typeof placeDesk>
let desk: ReturnType<typeof messageDesk>
let knocker: ReturnType<typeof deliveryKnocker>
let knocks: Array<{ project: string; sessions?: string[] }>

const net = (async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const url = new URL(request.url)
  if (url.origin === HOST) return (await places.route(request, url)) ?? new Response('{}', { status: 404 })
  if (url.pathname === '/api/kehikot/place') return Response.json({ ok: true, place: records[url.searchParams.get(PLACE_PARAM) ?? ''] ?? null })
  if (url.origin === CLAUDE_ORIGIN && url.pathname === '/api/delivery/deliver') {
    knocks.push((await request.json()) as { project: string })
    return Response.json({ outcome: 'later', delivered: 0, why: '' })
  }
  return new Response('{}', { status: 404 })
}) as unknown as typeof fetch

beforeEach(() => {
  db = open(':memory:')
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'answer-relay-')))
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = projectById(db, added.project.id)!
  writing = createCanvas(db, 'writing', project.id)
  knocks = []
  /* Both at Root of the project, on its kehikko: the place the session in #834 asked from. */
  records = {
    [IDLE]: { conversation: 'bg-job-1', epic: null, parts: [], kehikko: writing.key },
    [LIVE]: { conversation: 'live-1', epic: null, parts: [], kehikko: writing.key },
  }
  places = placeDesk({
    db,
    inbox: new Inbox(db),
    hostUrl: () => `${HOST}/mcp`,
    doors: async () => [],
    known: () => new Map(),
    open: () => null,
    changed: () => {},
    originOf: async () => CLAUDE_ORIGIN,
    messagesFor: (here, token) => desk.forNotes(here, token),
    fetch: net,
  })
  knocker = deliveryKnocker({ deliverers: () => [DELIVERY], issuersIn: () => [CLAUDE], pathOf: () => folder, originOf: async () => CLAUDE_ORIGIN, fetch: net, setTimer: (run) => run() })
  desk = messageDesk({
    db,
    messages: new AgentMessages(db),
    resolve: (token) => places.resolve(token, null),
    nameOf: (module) => (module === QUESTIONS ? 'Agent Questions' : 'Claude'),
    changed: (id, whom) => knocker.knock(id, 'messages', whom),
    hasProject: (id) => id === project.id,
    known: (module) => module === QUESTIONS,
    may: (module, capability) => module === QUESTIONS && ['agents:message', 'messages:as-person', 'activity:report'].includes(capability),
    /* The person turned on "Send messages to agent sessions as you". */
    granted: (module) => module === QUESTIONS,
  })
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A session's call at the host's door: the key from the URL, the argument or the connection's binding, as `server.ts` reads it. */
async function call(name: string, args: Record<string, unknown>, at: { url?: string; session?: string }): Promise<string> {
  const token = doorToken(db, at.url ?? null, at.session ?? null, args)
  const { here } = await places.resolve(token, at.session ?? null)
  const door = {
    db,
    here,
    session: at.session ?? null,
    messaging: { serverAnswer: (module: string, method: 'messages.send' | 'messages.read', params: Record<string, unknown>) => desk.serverAnswer(module, method, params), deliverers: () => [DELIVERY], outside: desk.outside },
  } as unknown as Door
  const said = await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } as never, door, { name: 'host', version: '0' })
  const result = (said.body as { result: { content: { text: string }[]; isError?: boolean } }).result
  if (result.isError) throw new Error(result.content.map((one) => one.text).join('\n'))
  return result.content.map((one) => one.text).join('\n')
}

/** The person's press on a choice, as the host's page relays it from the module's frame. */
async function personAnswers(question: { id: number; from: { module: string; session: string | null } }, body: string) {
  const response = await desk.route(
    new Request(`${HOST}/host/messages/say`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        module: QUESTIONS,
        project: project.id,
        pressed: true,
        place: { epic: null, parts: [], kehikko: writing.key },
        params: { body, to: { session: { module: question.from.module, session: question.from.session } }, replyTo: question.id },
      }),
    }),
    new URL(`${HOST}/host/messages/say`),
  )
  return ((await response!.json()) as { data: { outcome: string; id: number | null } }).data
}

const settle = () => new Promise((done) => setTimeout(done, 0))

async function roundTrip(token: string, conversation: string, at: { url?: string; session?: string }) {
  await net(`${HOST}/host/place`, { method: 'POST', body: JSON.stringify({ module: CLAUDE, token, project: folder, kehikko: writing.key }) })
  const asked = await call('send_message', { to: { module: QUESTIONS }, kind: 'question', body: 'Which way?', choices: ['Left', 'Right'], ...(at.url ? {} : { [PLACE_TOKEN_ARG]: token }) }, at)
  expect(asked).toStartWith('Sent (message #')

  /* Agent Questions' page reads it, from that session. */
  const page = await desk.pageAnswer(QUESTIONS, 'messages.mine', {}, project.id)
  if (!page.ok) throw new Error(page.error)
  const mine = messageMineResult.parse(page.data)
  const question = mine.messages.find((one) => one.kind === 'question')!
  expect(question).toMatchObject({ from: { module: CLAUDE, session: conversation }, choices: ['Left', 'Right'] })

  knocks.length = 0
  const said = await personAnswers(question, 'Left')
  expect(said.outcome).toBe('sent')
  await settle()

  /* The module that runs the session is knocked in its project, and what it reads for the session holds the answer. */
  expect(knocks).toEqual([{ project: folder }])
  const delivered = await desk.serverAnswer(CLAUDE, 'messages.read', { token, unread: true })
  expect(delivered.ok).toBe(true)
  const read = messageReadResult.parse((delivered as { data: unknown }).data)
  expect(read.messages.filter((one) => one.from.person).map((one) => ({ body: one.body, replyTo: one.replyTo, to: one.to }))).toEqual([
    { body: 'Left', replyTo: question.id, to: { session: { module: CLAUDE, session: conversation } } },
  ])

  /* And the session's own read_messages, on a connection of its own, says it: the person's, answering the question. */
  const again = at.url ? at : { session: openSession(db, 'claude-code') }
  const own = await call('read_messages', { unread: false, ...(at.url ? {} : { [PLACE_TOKEN_ARG]: token }) }, again)
  expect(own).toContain(`from your person through Agent Questions (${QUESTIONS}) to this conversation, answering #${question.id}: "Left"`)
}

describe('an answer in Agent Questions reaches the session that asked (#834)', () => {
  test('an idle session placed by placeToken, at Root', async () => {
    await roundTrip(IDLE, 'bg-job-1', { session: openSession(db, 'claude-code') })
  })

  test('a live session launched with its key on the door’s URL', async () => {
    await roundTrip(LIVE, 'live-1', { url: LIVE })
  })
})
