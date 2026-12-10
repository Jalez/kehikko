import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { threadNewsOf } from '../server/agents/orchestrator/wiring.ts'
import { AgentMessages, type Sender } from '../server/messages/agentMessages.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'

/**
 * What a parent space's wake counts as news of its sub-spaces (#666): a message to its conversation, or in a thread it
 * opened, only from a conversation placed in one of its sub-spaces (at any depth below), and only while its
 * conversation was not handed it — the message store's cursor is the one record of that. Messages from its own space,
 * a module's own reports about its runs, and a reply from a sibling space reach it through its messages, never again
 * as sub-space news. A scratch database and the real store.
 */

const AGENT = 'stand.one'
const OTHER = 'stand.two'
/* The parent space's conversation, placed in auth. */
const SELF = { module: AGENT, session: 'c-auth' }
const AUTH = ['auth']

let folder: string
let db: Database
let project: Project
let now: number
let messages: AgentMessages

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'subspace-wake-news-')))
  db = open(join(folder, 'frame.sqlite'))
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-08T09:00:00Z')
  messages = new AgentMessages(db, () => now)
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

/** A session placed in a space, as the host stamps its messages. */
const at = (module: string, session: string, space: string[]): Sender => ({ module, session, name: module, epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: null })

/** A message kept in the project; its id. */
function send(from: Sender, to: Parameters<AgentMessages['send']>[3], extras: Parameters<AgentMessages['send']>[5] = {}): number {
  now += 1000
  const sent = messages.send(project.id, from, 'words', to, null, extras)
  if (!sent.ok) throw new Error(sent.why)
  return sent.id
}

/** What the parent's wake would count, with its space and the store's word on what its conversation was handed. */
const news = (space: readonly string[] = AUTH): number[] =>
  threadNewsOf(messages.all(project.id), SELF, space, 0, 0, (id) => messages.shown(project.id, SELF, id)).map((one) => one.id)

/** A message to its conversation from a conversation in its sub-space Login: news, beside what each case says is not. */
const fromLogin = (): number => send(at(OTHER, 'c-login', ['auth', 'login']), { session: SELF })

describe('a parent space’s thread news (#666)', () => {
  test('a message from a session in its own space, in a thread it opened, is not news of its sub-spaces', () => {
    const asked = send(at(AGENT, SELF.session, AUTH), { session: { module: OTHER, session: 'c-beside' } })
    send(at(OTHER, 'c-beside', AUTH), { session: SELF })
    send(at(OTHER, 'c-beside', AUTH), { session: SELF }, { replyTo: asked })
    const login = fromLogin()
    expect(news()).toEqual([login])
  })

  test('a module’s own report about its own runs (no session) is not news of its sub-spaces', () => {
    for (let i = 0; i < 3; i += 1) send({ module: 'stand.queue', session: '', name: 'Queue', epic: 'auth', parts: [], kehikko: null }, { session: SELF }, { kind: 'report', notice: true })
    const login = fromLogin()
    expect(news()).toEqual([login])
  })

  test('a reply from a session in an unrelated sibling space is not news of its sub-spaces', () => {
    const asked = send(at(AGENT, SELF.session, AUTH), { session: { module: OTHER, session: 'c-ci' } })
    send(at(OTHER, 'c-ci', ['ci']), { session: SELF }, { replyTo: asked })
    const login = fromLogin()
    expect(news()).toEqual([login])
  })

  test('a reply from a conversation in a sub-space is news until its conversation is handed it, then never again', () => {
    const asked = send(at(AGENT, SELF.session, AUTH), { place: { epic: 'auth', parts: ['login'] } })
    const reply = send(at(OTHER, 'c-login', ['auth', 'login']), { session: SELF }, { replyTo: asked })
    const told = send(at(OTHER, 'c-store', ['auth', 'store']), { session: SELF })
    expect(news()).toEqual([reply, told])
    /* The message path hands them to it at its next prompt: from then on they are no news, days later too. */
    messages.deliver(project.id, { ...SELF, epic: 'auth', parts: [], kehikko: null })
    now += 3 * 24 * 3_600_000
    expect(news()).toEqual([])
  })

  test('at Root, a conversation in any space, at any depth, is below it; one placed in none is not', () => {
    const deep = send(at(OTHER, 'c-login', ['auth', 'login']), { session: SELF })
    const top = send(at(OTHER, 'c-ci', ['ci']), { session: SELF })
    send(at(OTHER, 'c-nowhere', []), { session: SELF })
    expect(news([])).toEqual([deep, top])
  })
})
