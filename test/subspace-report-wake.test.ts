import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MessageTo } from 'kehikot-module-protocol'

import { parentReader, subSpaceReports } from '../server/agents/orchestrator/subSpaceReports.ts'
import { AgentMessages, type Reader, type Sender } from '../server/messages/agentMessages.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import type { Entry } from '../src/shared/inbox.ts'
import { OUTSIDE } from '../src/shared/outside.ts'

/**
 * A parent's wake names a sub-space's report only when `read_messages` lists it for the parent (#688). A conversation
 * outside Kehikot, placed in a sub-space, reports; the parent is told of it, and its read lists it — at Root and at
 * every depth alike. A report addressed to anybody else is never named to it, and one it was handed already is no news
 * (#666). A scratch database and the real message store; the outside conversation's message is kept as
 * `messageDesk.outside.send` keeps it (the host's id for such conversations, the connection's address, its place).
 */

const AGENT = 'stand.one'
const OUT_ADDRESS = 'o-1234567890abcdef'

let folder: string
let db: Database
let project: Project
let now: number
let messages: AgentMessages

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'subspace-report-wake-')))
  db = open(join(folder, 'frame.sqlite'))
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

/** A conversation outside Kehikot that named its place in `space`, as `outside.send` stamps it. */
const outsider = (space: string[]): Sender => ({ module: OUTSIDE.module, session: OUT_ADDRESS, name: OUTSIDE.name, epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: null, space })

/** Its report, addressed as `to`; the kept id. */
function report(from: Sender, to: MessageTo): number {
  now += 1000
  const sent = messages.send(project.id, from, 'Done: the form validates.', to, null, { kind: 'report' })
  if (!sent.ok) throw new Error(sent.why)
  return sent.id
}

/** The parent's conversation, placed in `space`; its open Inbox entry says its kehikko. */
const parentAt = (space: string[]) => {
  const self = { module: AGENT, session: `c-${space.join('-') || 'root'}` }
  const entries = [{ module: AGENT, session: self.session, place: { epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: 'wide' } }] as unknown as Entry[]
  return { self, space, entries, reader: parentReader(self, space, entries) }
}

/** What the wake names of one direct sub-space, as `orchestratorWatching` asks it (`exact`, the parent's reader, the store's cursor). */
const named = (parent: ReturnType<typeof parentAt>, child: string[]): number[] =>
  subSpaceReports(messages.all(project.id), { exact: child }, 0, parent.reader, (id) => messages.shown(project.id, parent.self, id)).map((one) => one.id)

/** What read_messages lists for the parent after `since`. */
const read = (reader: Reader, since: number): number[] => messages.read(project.id, reader, { unread: false, since, limit: 50 }).messages.map((one) => one.id)
const unread = (reader: Reader): number[] => messages.read(project.id, reader, { unread: true, limit: 50 }).messages.map((one) => one.id)

describe('a sub-space’s report, woken and read (#688)', () => {
  test('an outside conversation’s report to its parent’s conversation is named in the wake, and read_messages lists it', () => {
    const parent = parentAt(['auth'])
    const id = report(outsider(['auth', 'login']), { session: parent.self })
    expect(named(parent, ['auth', 'login'])).toEqual([id])
    expect(unread(parent.reader)).toEqual([id])
    /* Handed now: never named again (#666's rule, not widened), and a read by since lists it still. */
    expect(named(parent, ['auth', 'login'])).toEqual([])
    expect(read(parent.reader, id - 1)).toEqual([id])
  })

  test('a report to the place of the space it is in reaches that space and under it, not its parent: never named to a parent that cannot read it, at Root as at any depth (#744)', () => {
    const root = parentAt([])
    const auth = parentAt(['auth'])
    /* The door stamps the space's first id as the epic (`withEpicFromSpace`). */
    const atAuth = report(outsider(['auth']), { place: { epic: 'auth', space: ['auth'] } })
    const atLogin = report(outsider(['auth', 'login']), { place: { epic: 'auth', space: ['auth', 'login'] } })
    expect(named(root, ['auth'])).toEqual([])
    expect(read(root.reader, 0)).toEqual([])
    expect(named(auth, ['auth', 'login'])).toEqual([])
    /* Auth reads what is addressed to its own place, from any depth below it; not Login's place. */
    expect(read(auth.reader, 0)).toEqual([atAuth])
    /* Addressed to the parent's place, a sub-space's report is named to it and read. */
    const toParent = report(outsider(['auth', 'login']), { place: { epic: 'auth', space: ['auth'] } })
    expect(named(auth, ['auth', 'login'])).toEqual([toParent])
    expect(read(auth.reader, atLogin)).toEqual([toParent])
  })

  test('a report addressed to anybody else is never named to the parent, which could not read it', () => {
    const parent = parentAt(['auth'])
    const login = outsider(['auth', 'login'])
    report(login, { session: { module: AGENT, session: 'c-somebody-else' } })
    report(login, { module: 'stand.notes' })
    report(login, { place: { epic: 'ci', space: ['ci'] } })
    report(login, { place: { epic: 'auth', space: ['auth'], kehikko: 'another' } })
    expect(named(parent, ['auth', 'login'])).toEqual([])
    expect(read(parent.reader, 0)).toEqual([])
  })

  test('a place beside or under the parent’s never reaches it, at Root as at any depth (#744)', () => {
    const auth = parentAt(['auth'])
    const ci = report(outsider(['ci']), { place: { epic: 'ci', space: ['ci'] } })
    expect(read(auth.reader, 0)).not.toContain(ci)
    expect(read(parentAt([]).reader, 0)).toEqual([])
  })
})
