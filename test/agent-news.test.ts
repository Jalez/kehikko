import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CHANGED_SINCE_HEAD, LIMITS, typedFrame, type AgentChange, type HostChanges } from 'kehikot-module-protocol'

import { changesOfCopy } from '../server/agents/agentChanges.ts'
import { lookForNews, type NewsModule } from '../server/agents/agentNews.ts'
import { newsWords, UPDATED_FROM } from '../server/messages/updateNews.ts'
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

  /*
   * Jalez/kehikko#890, replayed: Kehikot's notes about `read_orchestration` were said once (#3495), then seven times
   * more in a row (#3615 … #3627). The host's version went back and forth: two hosts on one frame.sqlite, or a
   * restart onto the other build. Each time it came back to the newer one, "the version last seen" was the older,
   * so the same release was said again. A release is said to a project once, whatever the versions do after.
   */
  test('#890: a release is said once to a project, however often the version goes back and forth', () => {
    look()
    const told = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['read_orchestration keeps every run you started through a restart'] }, { version: '11.0.0', lines: ['eleven'] }] }
    host = told
    expect(look()).toEqual([thesis, other]) // #3495
    for (let restart = 0; restart < 7; restart++) {
      now += 60_000
      host = { version: '11.0.0', changes: [{ version: '11.0.0', lines: ['eleven'] }] }
      expect(look()).toEqual([])
      now += 60_000
      host = told
      expect(look()).toEqual([]) // #3615, #3617 … #3627: not again
    }
    expect(bodies(thesis, session('root')).filter((one) => one.includes('read_orchestration keeps'))).toHaveLength(1)
    /* The next release is still said, and only it. */
    host = { version: '13.0.0', changes: [{ version: '13.0.0', lines: ['thirteen'] }, ...told.changes] }
    expect(look()).toEqual([thesis, other])
    const last = bodies(thesis, session('later')).at(-1)!
    expect(last).toContain('thirteen')
    expect(last).not.toContain('read_orchestration keeps')
  })

  test('#890: what was said is kept in frame.sqlite, so a restart of the host does not say it again', () => {
    look()
    host = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['twelve'] }] }
    expect(look()).toEqual([thesis, other])
    /* Restart: what the host held in memory is gone, the database is the same; the version last seen is put back. */
    db.query("update agent_news_versions set version = '11.0.0' where source = 'kehikot.host'").run()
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
  test('is handed it within the day, and my_place says it for that day', () => {
    look()
    host = { version: '12.0.0', changes: [{ version: '12.0.0', lines: ['twelve'] }] }
    look()
    now += 60 * 60_000
    expect(bodies(thesis, session('later'))).toHaveLength(1)
    const words = newsWords(messages.all(thesis), now)
    expect(words).toContain(UPDATED_FROM.name)
    expect(words).toContain('"twelve"')
    now += LIMITS.MESSAGES_UNREAD_MS
    expect(bodies(thesis, session('next-day'))).toEqual([])
    expect(newsWords(messages.all(thesis), now)).toBe('')
  })

  test('my_place says nothing of a module’s or a session’s own messages', () => {
    messages.send(thesis, { module: 'kehikot.queue', name: 'Test runs', session: '', epic: null, parts: [], kehikko: null }, 'not an update', { project: true }, null, { kind: 'report' })
    expect(newsWords(messages.all(thesis), now)).toBe('')
  })
})
