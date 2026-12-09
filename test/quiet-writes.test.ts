import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TrackerRow } from 'kehikot-module-protocol'

import { changedOnly, flushWrites, LastWritten, Later, Stamps, writeIfChanged } from '../server/base/quietWrites.ts'
import { githubGateway } from '../server/git/github.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { heard, knownIn } from '../server/messages/addresses.ts'
import { doorToken, ensureDoorPlaces, issue, issuerOf, keepSaid, openSession, sessionOf, tokensOf } from '../server/messages/doorPlaces.ts'
import { createCanvas, editCanvas, keepFor, keepState, open } from '../server/projects/canvases.ts'
import { keepInstance, keepInstanceView } from '../server/projects/instanceState.ts'
import { addProject } from '../server/projects/projects.ts'
import { instanceView } from '../src/shared/instances.ts'
import type { Ran, Runner } from '../server/git/feedback.ts'
import type { Adapter, Wanted } from '../server/trackers/common.ts'
import { readingFolder, Trackers } from '../server/trackers/reading.ts'
import type { Source } from '../server/trackers/sources.ts'

/**
 * No change → no write (`server/base/quietWrites.ts`). Antivirus on a work machine scans every file that
 * changes; each path below was writing on every call with nothing new to keep. Each is called again and
 * again with the same input and must write nothing, must still write a real change, and must lose nothing
 * on the way out (`flushWrites`, what `exit` runs).
 */

/** Rows written to the database since it was opened: a statement that changes nothing counts none. */
const written = (db: Database): number => db.query<{ n: number }, []>('select total_changes() as n').get()!.n

describe('the helper', () => {
  test('changedOnly skips an upsert that would leave the row as it is', () => {
    const db = open(':memory:')
    db.exec('create table t (k text primary key, v text)')
    const put = (v: string) => db.query(`insert into t (k, v) values ('a', ?) on conflict (k) do update set v = excluded.v ${changedOnly('t', ['v'])}`).run(v).changes
    expect(put('x')).toBe(1)
    expect(put('x')).toBe(0)
    expect(put('y')).toBe(1)
    db.close()
  })

  test('writeIfChanged writes a file only when its text differs, from disk or from what it remembers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kehikko-quiet-'))
    try {
      const file = join(dir, 'f.json')
      expect(writeIfChanged(file, 'a')).toBe(true)
      expect(writeIfChanged(file, 'a')).toBe(false)
      expect(writeIfChanged(file, 'b')).toBe(true)
      const last = new LastWritten()
      expect(writeIfChanged(file, 'c', { last })).toBe(true)
      expect(writeIfChanged(file, 'c', { last })).toBe(false)
      expect(readFileSync(file, 'utf8')).toBe('c')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('Later writes at once when nothing was written lately, else once at the end of the wait, and on the way out', () => {
    let clock = 0
    let writes = 0
    const later = new Later(() => void (writes += 1), { everyMs: 1000, now: () => clock })
    later.due()
    expect(writes).toBe(1)
    clock = 10
    later.due()
    later.due()
    expect(writes).toBe(1)
    flushWrites()
    expect(writes).toBe(2)
    later.pend()
    expect(writes).toBe(2)
    flushWrites()
    expect(writes).toBe(3)
    flushWrites()
    expect(writes).toBe(3)
  })

  test('Stamps hold the latest time in memory, read it over the stored one, and write it together', () => {
    const out: [string, number][] = []
    const stamps = new Stamps((held) => void out.push(...held))
    stamps.touch('a', 5)
    stamps.touch('a', 9)
    stamps.touch('a', 7)
    expect(stamps.at('a', 3)).toBe(9)
    expect(stamps.at('a', 12)).toBe(12)
    expect(out).toEqual([])
    flushWrites()
    expect(out).toEqual([['a', 9]])
    expect(stamps.at('a', 3)).toBe(3)
  })
})

describe('frame.sqlite', () => {
  test('is opened with WAL and synchronous NORMAL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kehikko-quiet-'))
    try {
      const db = open(join(dir, 'frame.sqlite'))
      expect(db.query<{ journal_mode: string }, []>('pragma journal_mode').get()!.journal_mode).toBe('wal')
      expect(db.query<{ synchronous: number }, []>('pragma synchronous').get()!.synchronous).toBe(1)
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the door: tokens and MCP sessions', () => {
  const TOKEN = 'tok_aaaaaaaaaaaaaaaaaaaaaaaa'
  const OTHER = 'tok_bbbbbbbbbbbbbbbbbbbbbbbb'
  let db: Database
  beforeEach(() => {
    db = open(':memory:')
    ensureDoorPlaces(db)
  })
  afterEach(() => db.close())
  const used = (table: string, key: string, id: string) => db.query<{ used: number }, [string]>(`select used from ${table} where ${key} = ?`).get(id)!.used

  test('a token issued, asked about and bound again and again writes nothing after its first issue', () => {
    expect(issue(db, TOKEN, 'a.module', 'uid-1', 1000)).toBe(true)
    const session = openSession(db, 'client', 1000)
    const before = written(db)
    for (let i = 1; i <= 20; i += 1) {
      issue(db, TOKEN, 'a.module', 'uid-1', 1000 + i)
      issuerOf(db, TOKEN, 1000 + i)
      sessionOf(db, session, 1000 + i)
      doorToken(db, null, session, { placeToken: TOKEN }, 1000 + i)
      keepSaid(db, TOKEN, { epic: null, parts: [], kehikko: null })
      heard(db, TOKEN, 'sess-1', { epic: null, parts: [], key: null, space: null }, 1000 + i)
    }
    /* The first bind, the first said and the first heard are real changes: three rows, then nothing. */
    expect(written(db) - before).toBe(3)
  })

  test('a real change is written at once', () => {
    issue(db, TOKEN, 'a.module', 'uid-1', 1000)
    keepSaid(db, TOKEN, { epic: null, parts: [], kehikko: null })
    const before = written(db)
    issue(db, TOKEN, 'b.module', 'uid-1', 2000)
    expect(written(db) - before).toBe(1)
    expect(db.query<{ module: string; said: string | null }, [string]>('select module, said from door_tokens where token = ?').get(TOKEN)).toEqual({ module: 'b.module', said: null })
    keepSaid(db, TOKEN, { epic: 'methods', parts: [], kehikko: null })
    expect(written(db) - before).toBe(2)
  })

  test('when a token was last used is read from memory, and written on the way out', () => {
    issue(db, TOKEN, 'a.module', 'uid-1', 1000)
    issue(db, OTHER, 'a.module', 'uid-1', 2000)
    const session = openSession(db, 'client', 1000)
    issuerOf(db, TOKEN, 5000)
    sessionOf(db, session, 6000)
    heard(db, TOKEN, 'sess-1', { epic: null, parts: [], key: null, space: null }, 5000)
    expect(tokensOf(db, 'uid-1').map((one) => one.token)).toEqual([TOKEN, OTHER])
    expect(knownIn(db, 'uid-1', 5000).map((one) => one.heard)).toEqual([5000])
    expect(used('door_tokens', 'token', TOKEN)).toBe(1000)
    flushWrites()
    expect(used('door_tokens', 'token', TOKEN)).toBe(5000)
    expect(used('door_sessions', 'id', session)).toBe(6000)
  })
})

describe('the Inbox: a list re-posted unchanged', () => {
  let db: Database
  let dir: string
  let project: number
  let clock: number
  beforeEach(() => {
    db = open(':memory:')
    dir = mkdtempSync(join(tmpdir(), 'kehikko-quiet-inbox-'))
    const added = addProject(db, dir, 'p')
    if (!added.ok) throw new Error(added.why)
    project = added.project.id
    clock = 10_000_000
  })
  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const heardAt = () => db.query<{ at: number }, [number]>('select at from inbox_heard where project = ?').get(project)?.at

  test('writes nothing but when it was heard, held in memory and kept on the way out', () => {
    const inbox = new Inbox(db, () => clock)
    inbox.report(project, 'a.module', 'A', [{ id: 'x', state: 'working', label: 'X' }])
    const before = written(db)
    for (let i = 0; i < 10; i += 1) {
      clock += 1000
      inbox.report(project, 'a.module', 'A', [{ id: 'x', state: 'working', label: 'X' }])
    }
    expect(written(db) - before).toBe(0)
    expect(inbox.open(project)[0]!.heard).toBe(clock)
    expect(heardAt()).toBe(10_000_000)
    flushWrites()
    expect(heardAt()).toBe(clock)
  })

  test('a changed list is written', () => {
    const inbox = new Inbox(db, () => clock)
    inbox.report(project, 'a.module', 'A', [{ id: 'x', state: 'working', label: 'X' }])
    const before = written(db)
    clock += 1000
    inbox.report(project, 'a.module', 'A', [{ id: 'x', state: 'attention', label: 'X' }])
    expect(written(db) - before).toBeGreaterThan(0)
    expect(heardAt()).toBe(clock)
  })
})

describe('module state', () => {
  let db: Database
  let dir: string
  beforeEach(() => {
    db = open(':memory:')
    dir = mkdtempSync(join(tmpdir(), 'kehikko-quiet-state-'))
  })
  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  test('the same string kept again is not written again; a new one is', () => {
    const added = addProject(db, dir, 'p')
    if (!added.ok) throw new Error(added.why)
    const canvas = createCanvas(db, 'one', added.project.id)
    editCanvas(db, canvas.id, { placements: [{ i: 'a.module', x: 0, y: 0, w: 6, h: 10 }] })
    keepState(db, 'a.module', 's1')
    keepFor(db, canvas.id, 'a.module', 's1')
    keepInstance(db, added.project.id, '', 'a.module', 's1')
    keepInstanceView(db, added.project.id, '', 'a.module', instanceView({}))
    const before = written(db)
    for (let i = 0; i < 5; i += 1) {
      keepState(db, 'a.module', 's1')
      keepFor(db, canvas.id, 'a.module', 's1')
      keepInstance(db, added.project.id, '', 'a.module', 's1')
      keepInstanceView(db, added.project.id, '', 'a.module', instanceView({}))
    }
    expect(written(db) - before).toBe(0)
    keepState(db, 'a.module', 's2')
    keepFor(db, canvas.id, 'a.module', 's2')
    keepInstance(db, added.project.id, '', 'a.module', 's2')
    expect(written(db) - before).toBe(3)
  })
})

describe('the GitHub answers file', () => {
  test('gh answering the same again writes nothing; a new answer is written', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kehikko-quiet-gh-'))
    try {
      const file = join(dir, 'github-cache.json')
      let clock = 1_000_000
      let value: unknown = [1]
      const gateway = githubGateway({ file, now: () => clock, gh: async () => ({ ok: true, value }) })
      await gateway.api('/repos/a/b', 0)
      await gateway.written()
      const first = statSync(file).mtimeMs
      const text = readFileSync(file, 'utf8')
      for (let i = 0; i < 5; i += 1) {
        clock += 1000
        await gateway.api('/repos/a/b', 0)
        await gateway.written()
      }
      expect(readFileSync(file, 'utf8')).toBe(text)
      expect(statSync(file).mtimeMs).toBe(first)
      value = [2]
      clock += 1000
      await gateway.api('/repos/a/b', 0)
      await gateway.written()
      const kept = JSON.parse(readFileSync(file, 'utf8')) as { answers: Record<string, { value: unknown; at: number }> }
      expect(kept.answers['/repos/a/b']).toMatchObject({ value: [2], at: clock })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the tracker reading', () => {
  let folder: string
  beforeEach(() => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-quiet-trackers-')))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  /** Every file on the reading's shelf, with when it was last written and what it holds. */
  const onShelf = (shelf: string): Record<string, { mtime: number; text: string }> =>
    Object.fromEntries(readdirSync(shelf).map((name) => [name, { mtime: statSync(join(shelf, name)).mtimeMs, text: readFileSync(join(shelf, name), 'utf8') }]))
  const ok = (out: string): Ran => ({ code: 0, out, err: '' })
  const remotes: Runner = async (argv) =>
    argv.join(' ').startsWith('git -C') ? ok('origin\thttps://github.com/Jalez/kehikko.git (fetch)\n') : { code: 1, out: '', err: 'no' }
  const row = (number: number, title: string, readAt: string): TrackerRow =>
    ({
      ref: `gh#${number}`,
      tracker: 'github',
      host: 'github.com',
      repo: 'Jalez/kehikko',
      number,
      kind: 'issue',
      state: 'open',
      title,
      url: `u${number}`,
      labels: [],
      assignees: [],
      links: [],
      updatedAt: '2026-01-01T00:00:00Z',
      readAt,
    }) as unknown as TrackerRow

  test('a refresh that reads the same again writes nothing; a change is written; the times are kept on the way out', async () => {
    let clock = Date.parse('2026-10-05T12:00:00.000Z')
    let title = 'One'
    const adapter: Adapter = {
      list: async (source: Source) => ({ ok: true, rows: [row(1, title, new Date(clock).toISOString())].filter((r) => r.repo === source.repo), notFound: [] }),
      refs: async (_source: Source, _wanted: readonly Wanted[]) => ({ ok: true, rows: [], notFound: [] }),
      detail: async () => new Map(),
    } as unknown as Adapter
    const trackers = new Trackers({ run: remotes, adapters: { github: adapter }, now: () => new Date(clock), log: () => {} })
    await trackers.refresh(folder, { space: [] }, 'press')
    await trackers.ready(folder)
    const shelf = readingFolder(folder)!
    const before = onShelf(shelf)
    expect(Object.keys(before).length).toBe(2)
    for (let i = 0; i < 3; i += 1) {
      clock += 60_000
      await trackers.refresh(folder, { space: [] }, 'press')
      await trackers.ready(folder)
    }
    expect(onShelf(shelf)).toEqual(before)
    title = 'One, renamed'
    clock += 60_000
    await trackers.refresh(folder, { space: [] }, 'press')
    await trackers.ready(folder)
    /* Within the wait: held, then written on the way out with its times. */
    expect(onShelf(shelf)).toEqual(before)
    flushWrites()
    const rowsFile = Object.keys(before).find((name) => name.startsWith('rows.'))!
    const kept = JSON.parse(readFileSync(join(shelf, rowsFile), 'utf8')) as { rows: { title: string }[] }
    expect(kept.rows[0]!.title).toBe('One, renamed')
    expect((JSON.parse(readFileSync(join(shelf, 'reading.json'), 'utf8')) as { at: string }).at).toBe(new Date(clock).toISOString())
  })

  test('a reading on disk, read the same again by a new host, is not written', async () => {
    const clock = Date.parse('2026-10-05T12:00:00.000Z')
    const adapter = {
      list: async () => ({ ok: true, rows: [row(1, 'One', new Date(clock).toISOString())], notFound: [] }),
      refs: async () => ({ ok: true, rows: [], notFound: [] }),
      detail: async () => new Map(),
    } as unknown as Adapter
    const first = new Trackers({ run: remotes, adapters: { github: adapter }, now: () => new Date(clock), log: () => {} })
    await first.refresh(folder, { space: [] }, 'press')
    await first.ready(folder)
    flushWrites()
    const shelf = readingFolder(folder)!
    const before = onShelf(shelf)
    const again = new Trackers({ run: remotes, adapters: { github: adapter }, now: () => new Date(clock + 60_000), log: () => {} })
    await again.refresh(folder, { space: [] }, 'press')
    await again.ready(folder)
    expect(onShelf(shelf)).toEqual(before)
  })
})
