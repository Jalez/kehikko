import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { threadNewsOf } from '../server/agents/orchestrator/wiring.ts'
import { AgentMessages, sessionIdOf, type SessionKey } from '../server/messages/agentMessages.ts'
import { ensureDoorPlaces, issue, type Here } from '../server/messages/doorPlaces.ts'
import { messageDesk } from '../server/messages/messageRoutes.ts'
import { reachOf } from '../server/messages/reach.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'

/**
 * Where a message is from, at any depth: the host keeps the sender's whole space (`from.place.space`) with each
 * message, so a parent space's wake hears a conversation three levels down, and a message to a place three levels down
 * reaches the sessions there. A row kept before the space was is read as it is. A scratch database, the real store and
 * the host's message desk, with sessions whose places are said directly.
 */

const AGENT = 'stand.one'

let folder: string
let db: Database
let project: Project
let messages: AgentMessages
let desk: ReturnType<typeof messageDesk>
/* Each session's place by its token, as its module's record would say it. */
let places: Record<string, string[]>

const token = (n: number): string => String(n).repeat(32)
const PARENT = token(1)
const FORM = token(2)
const BESIDE = token(3)
const SIBLING = token(4)
const conversation = (key: string): string => `conv-${key.slice(0, 4)}`
const sessionOf = (key: string): SessionKey => ({ module: AGENT, session: sessionIdOf(conversation(key), key) })

function hereOf(key: string): Here | null {
  const space = places[key]
  if (!space) return null
  return { token: key, via: 'token', module: AGENT, conversation: conversation(key), project, epic: space[0] ?? null, parts: space.slice(1, 2), key: null, canvas: null, space }
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'sender-full-place-')))
  db = open(join(folder, 'frame.sqlite'))
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  messages = new AgentMessages(db)
  places = { [PARENT]: ['auth', 'login'], [FORM]: ['auth', 'login', 'form'], [BESIDE]: ['auth', 'login'], [SIBLING]: ['auth', 'login', 'reset'] }
  ensureDoorPlaces(db)
  for (const key of Object.keys(places)) issue(db, key, AGENT, project.uid!)
  desk = messageDesk({ db, messages, resolve: async (key) => ({ here: hereOf(key) }), nameOf: (id) => id, changed: () => {} })
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** What a session sends through the host's desk, as `send_message` does; the kept id. */
async function send(from: string, to: Record<string, unknown>): Promise<number> {
  const said = await desk.serverAnswer(AGENT, 'messages.send', { token: from, body: 'words', to })
  const data = (said as { ok: true; data: { outcome: string; id?: number; why?: string } }).data
  if (data?.outcome !== 'sent' || !data.id) throw new Error(`not sent: ${JSON.stringify(said)}`)
  return data.id
}

/** What the parent's wake counts as news of its sub-spaces. */
const news = (): number[] =>
  threadNewsOf(messages.all(project.id), sessionOf(PARENT), places[PARENT]!, 0, 0, (id) => messages.shown(project.id, sessionOf(PARENT), id)).map((one) => one.id)

describe('a sender’s place at any depth', () => {
  test('a message from a conversation three levels down keeps its whole space, and is news to the space above it', async () => {
    const deep = await send(FORM, { session: sessionOf(PARENT) })
    await send(BESIDE, { session: sessionOf(PARENT) })
    expect(messages.one(project.id, deep)!.from.place.space).toEqual(['auth', 'login', 'form'])
    expect(news()).toEqual([deep])
  })

  test('a message to a place three levels down reaches the sessions there and under it, never one above or beside it (#744)', async () => {
    for (const key of [PARENT, BESIDE, SIBLING]) await send(key, { session: sessionOf(FORM) })
    const told = await send(PARENT, { place: { epic: 'auth', space: ['auth', 'login', 'form'] } })
    const reached = reachOf({ db, messages }, project, told, sessionOf(PARENT))!.sessions.map((one) => one.session)
    expect(reached).toEqual([sessionOf(FORM).session])
    /* To the space above: that space and everything under it, the sender left out. */
    const up = await send(FORM, { place: { epic: 'auth', space: ['auth', 'login'] } })
    expect(reachOf({ db, messages }, project, up, sessionOf(FORM))!.sessions.map((one) => one.session).sort()).toEqual([sessionOf(PARENT).session, sessionOf(BESIDE).session, sessionOf(SIBLING).session].sort())
  })

  test('a message kept before the space was is read as it is: its epic and parts, and no space', async () => {
    const old = await send(FORM, { session: sessionOf(PARENT) })
    db.query('update agent_messages set from_place = ? where id = ?').run(JSON.stringify({ epic: 'auth', parts: ['login'], kehikko: null }), old)
    const place = messages.one(project.id, old)!.from.place
    expect(place.epic).toBe('auth')
    expect(place.parts).toEqual(['login'])
    expect(place.space).toBeUndefined()
  })
})
