import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { threadNewsOf } from '../server/agents/orchestrator/wiring.ts'
import { AgentMessages, type Reader, type Sender } from '../server/messages/agentMessages.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'

/**
 * A wake never reports as news a message its conversation was shown (#697, #666). The store's cursor is the last id
 * handed in order; a read by `since` or `thread` lists messages out of that order, and a message the parent answered was
 * plainly shown. Both count as shown, kept in `frame.sqlite`, so a host restart (a new store over the same file) forgets
 * nothing. A scratch database file and the real store.
 */

const AGENT = 'stand.one'
const OTHER = 'stand.two'
const SELF = { module: AGENT, session: 'c-root' }
const ROOT: Reader = { ...SELF, epic: null, parts: [], kehikko: null, space: [] }
const HOUR = 3_600_000

let folder: string
let file: string
let db: Database
let project: Project
let now: number
let messages: AgentMessages

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'wake-old-message-')))
  file = join(folder, 'frame.sqlite')
  db = open(file)
  const added = addProject(db, mkdtempSync(join(folder, 'thesis-')), 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = Date.parse('2026-12-10T09:00:00Z')
  messages = new AgentMessages(db, () => now)
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const at = (module: string, session: string, space: string[]): Sender => ({ module, session, name: module, epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: null, space })
const fromReview = at(OTHER, 'c-review', ['review'])
const mine = at(AGENT, SELF.session, [])

function send(from: Sender, to: Parameters<AgentMessages['send']>[3], extras: Parameters<AgentMessages['send']>[5] = {}, thread: string | null = null): number {
  now += 1000
  const sent = messages.send(project.id, from, 'words', to, thread, extras)
  if (!sent.ok) throw new Error(sent.why)
  return sent.id
}

/** What Root's wake counts as news of its sub-spaces, as the watch asks it. */
const news = (): number[] => threadNewsOf(messages.all(project.id), SELF, [], 0, 0, (id) => messages.shown(project.id, SELF, id)).map((one) => one.id)

/** The host restarts: the database is opened again from its file, and a new store made over it. */
function restart(): void {
  db.close()
  db = open(file)
  messages = new AgentMessages(db, () => now)
}

describe('a wake never re-reports a message its conversation was shown (#697)', () => {
  test('read by since, out of the cursor’s order: shown, never news again, never handed again — after a restart too', () => {
    const asked = send(fromReview, { session: SELF })
    const later = send(fromReview, { session: SELF })
    expect(news()).toEqual([asked, later])
    /* It reads the thread by `since`, which moves no cursor. */
    expect(messages.read(project.id, ROOT, { unread: false, since: asked - 1, limit: 1 }).messages.map((one) => one.id)).toEqual([asked])
    expect(news()).toEqual([later])
    now += 5 * HOUR
    restart()
    expect(news()).toEqual([later])
    expect(messages.shown(project.id, SELF, asked)).toBe(true)
    expect(messages.unread(project.id, ROOT).map((one) => one.id)).toEqual([later])
  })

  test('answered by the parent — a reply to it, or later in its thread — is shown, hours later and after a restart', () => {
    const relay = send(fromReview, { session: SELF })
    send(mine, { session: { module: OTHER, session: 'c-review' } }, { replyTo: relay })
    const inThread = send(fromReview, { session: SELF }, {}, 'push-5737')
    send(mine, { session: { module: OTHER, session: 'c-review' } }, {}, 'push-5737')
    const open = send(fromReview, { session: SELF })
    now += 5 * HOUR
    restart()
    expect(news()).toEqual([open])
    expect(news()).not.toContain(relay)
    expect(news()).not.toContain(inThread)
  })

  test('nothing is written for a read that shows nothing new past the cursor', () => {
    const one = send(fromReview, { session: SELF })
    messages.deliver(project.id, ROOT)
    messages.read(project.id, ROOT, { unread: false, since: 0, limit: 10 })
    expect(db.query<{ n: number }, []>('select count(*) as n from agent_message_seen').get()!.n).toBe(0)
    expect(messages.shown(project.id, SELF, one)).toBe(true)
  })
})
