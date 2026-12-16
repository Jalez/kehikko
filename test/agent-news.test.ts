import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CHANGED_SINCE_HEAD, LIMITS, typedFrame, type AgentChange, type HostChanges } from 'kehikot-module-protocol'

import { changesOfCopy } from '../server/agents/agentChanges.ts'
import { lookForNews, type NewsModule } from '../server/agents/agentNews.ts'
import { UPDATED_FROM } from '../server/messages/updateNews.ts'
import { heard } from '../server/messages/addresses.ts'
import { ensureDoorPlaces, issue } from '../server/messages/doorPlaces.ts'
import { AgentMessages, type Reader } from '../server/messages/agentMessages.ts'
import { createCanvas, editCanvas, listCanvases, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'

/**
 * What an update changed for agents, told once (#578): on a new host version or a module's update, the
 * "For agents" lines of the releases in between go as the host's own message to every session of the
 * projects they concern, once each, and stay unread for a day for a session that starts later.
 */

let db: Database
let folders: string[]
let now: number
let messages: AgentMessages
let host: HostChanges | null
let modules: NewsModule[]
let thesis: number
let other: number

const project = (name: string): number => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), `agent-news-${name}-`)))
  folders.push(folder)
  const added = addProject(db, folder, name)
  if (!added.ok) throw new Error(added.why)
  return added.project.id
}

const look = () =>
  lookForNews({
    db,
    host: () => host,
    modules: () => modules,
    projects: () => [thesis, other],
    canvases: () => listCanvases(db),
    send: (to, body) => messages.send(to, { ...UPDATED_FROM, session: '', epic: null, parts: [], kehikko: null }, body, { project: true }, null, { kind: 'report' }),
    now: () => now,
  })

const session = (id: string): Reader => ({ module: 'kehikot.agent', session: id, epic: null, kehikko: null })
const bodies = (to: number, reader: Reader) => messages.deliver(to, reader).messages.map((one) => one.body)

const queue = (version: string, changes: AgentChange[] = []): NewsModule => ({ id: 'kehikot.queue', name: 'Test runs', version, changes })

beforeEach(() => {
  db = open(':memory:')
  folders = []
  now = Date.parse('2026-12-09T10:00:00Z')
  messages = new AgentMessages(db, () => now)
  host = { version: '11.0.0', changes: [{ version: '11.0.0', lines: ['eleven'] }] }
  modules = [queue('1.0.0')]
  thesis = project('thesis')
  other = project('other')
  const writing = createCanvas(db, 'writing', thesis)
  editCanvas(db, writing.id, { placements: [{ i: 'kehikot.queue', x: 0, y: 0, w: 6, h: 10 }] })
})
afterEach(() => {
  db.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

describe('an update', () => {
  test('what is seen first is recorded and says nothing', () => {
    expect(look()).toEqual([])
    expect(bodies(thesis, session('a'))).toEqual([])
  })

  test('Kehikot’s own: every project, every session, once', () => {
    look()
    const early = session('early')
    expect(bodies(thesis, early)).toEqual([])
    host = { version: '13.0.0', changes: [{ version: '13.0.0', lines: ['thirteen'] }, { version: '12.0.0', lines: ['twelve'] }, ...host!.changes] }
    expect(look()).toEqual([thesis, other])
    const said = bodies(thesis, early)
    expect(said).toHaveLength(1)
    expect(said[0]).toContain(CHANGED_SINCE_HEAD)
    expect(said[0]).toContain('- Kehikot: "twelve"')
    expect(said[0]).toContain('- Kehikot: "thirteen"')
    expect(said[0]).not.toContain('eleven')
    expect(bodies(other, early)).toHaveLength(1)
    /* Nothing said twice: not to the same session, and not by the next look. */
    expect(bodies(thesis, early)).toEqual([])
    expect(look()).toEqual([])
    expect(bodies(thesis, session('fresh'))).toHaveLength(1)
  })

  test('under the host’s own marker, as a report', () => {
    look()
    host = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['twelve'] }] }
    look()
    const [message] = messages.deliver(thesis, session('a')).messages
    expect(typedFrame(message!)).toStartWith(`⟦${UPDATED_FROM.name} · report #${message!.id}`)
  })

  test('a module’s: only to the projects whose kehikot place it, by its registered name and version', () => {
    look()
    modules = [queue('1.2.0', [{ version: '1.2.0', lines: ['queue_run checks first.'] }, { version: '1.1.0', lines: ['queue_wait waits.'] }])]
    expect(look()).toEqual([thesis])
    const said = bodies(thesis, session('a'))
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('- Test runs 1.1.0: "queue_wait waits."')
    expect(said[0]).toContain('- Test runs 1.2.0: "queue_run checks first."')
    expect(bodies(other, session('a'))).toEqual([])
  })

  test('with no “For agents” section, nothing is said, and the version is still recorded', () => {
    look()
    modules = [queue('1.1.0')]
    host = { version: '12.0.0', changes: host!.changes }
    expect(look()).toEqual([])
    expect(bodies(thesis, session('a'))).toEqual([])
    modules = [queue('1.2.0', [{ version: '1.2.0', lines: ['said'] }, { version: '1.1.0', lines: ['not again'] }])]
    look()
    const said = bodies(thesis, session('a'))
    expect(said[0]).toContain('"said"')
    expect(said[0]).not.toContain('not again')
  })

  test('a version that went back says nothing', () => {
    modules = [queue('1.2.0', [{ version: '1.2.0', lines: ['two'] }])]
    look()
    modules = [queue('1.1.0', [{ version: '1.1.0', lines: ['one'] }])]
    expect(look()).toEqual([])
  })

  test('read from the copy a module runs: its notes’ “For agents” sections', () => {
    const copy = realpathSync(mkdtempSync(join(tmpdir(), 'agent-news-copy-')))
    folders.push(copy)
    const release = (version: string, notes: Record<string, string>) => {
      writeFileSync(join(copy, 'package.json'), JSON.stringify({ name: 'queue', version }))
      mkdirSync(join(copy, 'notes'), { recursive: true })
      for (const [file, text] of Object.entries(notes)) writeFileSync(join(copy, 'notes', file), text)
    }
    const fromCopy = (): NewsModule[] => [{ id: 'kehikot.queue', name: 'Test runs', ...changesOfCopy(copy) }]
    release('1.0.0', { '1.0.0.md': 'Kind: feature\n\n- People.' })
    modules = fromCopy()
    look()
    release('2.0.0', { '2.0.0.md': 'Kind: breaking\n\n- People read this.\n\n## For agents\n\n- `queue_run` takes `cwd`.' })
    modules = fromCopy()
    look()
    const said = bodies(thesis, session('a'))
    expect(said[0]).toContain('- Test runs 2.0.0: "`queue_run` takes `cwd`."')
    expect(said[0]).not.toContain('People read this')
  })
})

describe('a session that starts later', () => {
  /* A session comes to the project when its module issues its place token (`issue`), and is heard under it (`heard`). */
  const comes = (id: string, at: number): Reader => {
    ensureDoorPlaces(db)
    const uid = db.query<{ uid: string }, [number]>('select uid from projects where id = ?').get(thesis)!.uid
    const token = `tok-${id}`.padEnd(24, 'x')
    expect(issue(db, token, 'kehikot.agent', uid, at)).toBe(true)
    heard(db, token, id, { epic: null, parts: [], key: null, space: null }, at)
    return session(id)
  }

  test('one that began before the update is handed it once; one that began after it is not', () => {
    look()
    const before = comes('before', now)
    now += 60_000
    host = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['twelve'] }] }
    look()
    now += 60 * 60_000
    const after = comes('after', now)
    expect(bodies(thesis, before)).toHaveLength(1)
    expect(bodies(thesis, before)).toEqual([])
    expect(bodies(thesis, after)).toEqual([])
  })

  test('only the update is held back: what another session said before it began still reaches it', () => {
    messages.send(thesis, { module: 'kehikot.agent', name: 'Claude', session: 'root', epic: null, parts: [], kehikko: null }, 'a rule for everyone', { project: true }, null, { kind: 'note' })
    host = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['twelve'] }] }
    look()
    look()
    now += 60_000
    expect(bodies(thesis, comes('later', now))).toEqual(['a rule for everyone'])
  })

  test('a session the host holds no token for is handed it as before, within the day', () => {
    look()
    host = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['twelve'] }] }
    look()
    now += 60 * 60_000
    expect(bodies(thesis, session('no-token'))).toHaveLength(1)
    now += LIMITS.MESSAGES_UNREAD_MS
    expect(bodies(thesis, session('next-day'))).toEqual([])
  })
})

/**
 * #890, as its issue tells it: the same "Kehikot updated" lines reached a conversation seven times in a row (reports
 * #3615–#3627, one every other id), after the one real notice earlier that day (#3495). Two hosts on one frame.sqlite
 * (the app and a host run from a checkout, or the old one and the new one across a restart) each record the version
 * they run under the one key: back says nothing, forward says the same lines again, at every look.
 */
describe('#890: one notice per release a project was not told about', () => {
  const old: HostChanges = { version: '11.0.0', changes: [{ version: '11.0.0', lines: ['eleven'] }] }
  const updated: HostChanges = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['read_orchestration keeps runs through a restart'] }] }

  test('two hosts at two versions, looking in turn, tell each project once', () => {
    host = old
    look()
    const root = session('root')
    for (let turn = 0; turn < 8; turn += 1) {
      host = updated
      look()
      now += 60_000
      host = old
      look()
      now += 60_000
    }
    for (const each of [thesis, other]) expect(bodies(each, root).filter((one) => one.includes('read_orchestration keeps runs'))).toHaveLength(1)
  })

  test('a release told once is not told again after a pin back and forward', () => {
    host = old
    look()
    host = updated
    expect(look()).toEqual([thesis, other])
    host = old
    expect(look()).toEqual([])
    host = updated
    expect(look()).toEqual([])
  })

  test('the next release is still said, and only it (from #894)', () => {
    host = old
    look()
    const told = { version: '12.0.0', changes: [...updated.changes, ...old.changes] }
    host = told
    expect(look()).toEqual([thesis, other])
    host = old
    look()
    host = { version: '13.0.0', changes: [{ version: '13.0.0', lines: ['thirteen'] }, ...told.changes] }
    expect(look()).toEqual([thesis, other])
    const last = bodies(thesis, session('later')).at(-1)!
    expect(last).toContain('thirteen')
    expect(last).not.toContain('read_orchestration keeps')
  })

  test('what was told survives a restart: it is kept in frame.sqlite', () => {
    host = old
    look()
    host = updated
    look()
    host = old
    look()
    expect(db.query<{ n: number }, []>('select count(*) as n from agent_news_told').get()?.n).toBeGreaterThan(0)
    host = updated
    expect(look()).toEqual([])
  })
})
