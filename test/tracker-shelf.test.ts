import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { trackerRowSchema, type TrackerRow } from 'kehikot-module-protocol'

import { loadReading } from '../server/trackers/reading.ts'
import { readingFile, SHELF } from '../server/trackers/shelf.ts'
import type { Stored } from '../server/trackers/stored.ts'

/**
 * The tracker reading's file (`server/trackers/shelf.ts`): one file, written off the loop's path and only when
 * something besides its times changed; times alone wait for the way out; a row's detail is never kept; a file that
 * will not read is a cache to rebuild; the folder of files it was kept in before is taken away.
 */

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-shelf-')))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const row = (repo: string, number: number, extra: Partial<TrackerRow> = {}): TrackerRow =>
  trackerRowSchema.parse({
    ref: `gh:${repo}#${number}`,
    tracker: 'github',
    host: 'github.com',
    repo,
    number,
    kind: 'issue',
    state: 'open',
    title: `Item ${number}`,
    url: `https://github.com/${repo}/issues/${number}`,
    labels: [],
    assignees: [],
    links: [],
    updatedAt: '2026-01-01T00:00:00Z',
    readAt: '2026-01-02T00:00:00.000Z',
    ...extra,
  })

const reading = (rows: TrackerRow[], at = '2026-01-02T00:00:00.000Z'): Stored => ({
  version: 1,
  at,
  fullAt: at,
  sources: [],
  rows,
  asked: ['gh:a/one#1'],
  detailed: [],
  agentAsked: [],
  agentDetailed: [],
  notFound: [],
  boards: [],
  branches: [],
})

const file = () => readingFile(folder)!
const written = () => ({ mtime: statSync(file()).mtimeMs, text: readFileSync(file(), 'utf8') })

describe('the tracker reading’s file', () => {
  test('is one file, read back whole, without the rows’ detail', async () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => row('a/one', i + 1)),
      ...Array.from({ length: 5 }, (_, i) => row('b/two', i + 1, { detail: trackerDetailOf(`body ${i}`) })),
    ]
    const { writer } = await loadReading(folder)
    expect(await writer.write(reading(rows))).toBe(false)
    expect(file()).toBe(join(folder, '.kehikot', 'host', 'tracker-reading.json'))
    const back = (await loadReading(folder)).stored
    expect(back.rows.map((r) => r.ref).sort()).toEqual(rows.map((r) => r.ref).sort())
    expect(back.rows.some((r) => r.detail !== undefined)).toBe(false)
    expect(back.asked).toEqual(['gh:a/one#1'])
    expect(written().text).not.toContain('body 0')
  })

  test('one changed item writes it again; the same reading writes nothing', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => row('a/one', i + 1))
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const before = written()
    await writer.write(reading(rows))
    expect(written()).toEqual(before)
    await writer.write(reading(rows.map((r) => (r.number === 7 ? { ...r, title: 'Renamed' } : r)), '2026-01-03T00:00:00.000Z'))
    expect(written().text).toContain('Renamed')
  })

  test('times alone write nothing, and are written on the way out', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => row('a/one', i + 1))
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const before = written()
    const later = reading(rows.map((r) => ({ ...r, readAt: '2026-01-05T00:00:00.000Z' })), '2026-01-05T00:00:00.000Z')
    expect(await writer.write(later)).toBe(true)
    expect(written()).toEqual(before)
    writer.writeNow(later)
    expect(written().text).not.toBe(before.text)
    expect((await loadReading(folder)).stored.at).toBe('2026-01-05T00:00:00.000Z')
  })

  test('what was loaded is not written again', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => row('a/one', i + 1))
    await (await loadReading(folder)).writer.write(reading(rows))
    const before = written()
    const again = await loadReading(folder)
    expect(await again.writer.write(again.stored)).toBe(true)
    again.writer.writeNow(again.stored)
    expect(written().mtime).toBe(before.mtime)
  })

  test('a file that will not read is a cache to rebuild', async () => {
    mkdirSync(dirname(file()), { recursive: true })
    writeFileSync(file(), '{"rows": [')
    expect((await loadReading(folder)).stored.rows).toEqual([])
  })

  test('the folder of files it was kept in before is not read, and the first write takes it away', async () => {
    const shelf = join(dirname(file()), SHELF)
    mkdirSync(shelf, { recursive: true })
    writeFileSync(join(shelf, 'reading.json'), '{}')
    const first = await loadReading(folder)
    expect(first.stored.rows).toEqual([])
    await first.writer.write(reading([row('a/one', 1)]))
    expect(existsSync(shelf)).toBe(false)
    expect(existsSync(file())).toBe(true)
  })
})

describe('kept off the loop', () => {
  test('the reading touches no file synchronously, and its file only on the way out', () => {
    const reading = readFileSync(join(import.meta.dir, '../server/trackers/reading.ts'), 'utf8')
    expect(reading).not.toMatch(/from 'node:fs'/)
    const shelf = readFileSync(join(import.meta.dir, '../server/trackers/shelf.ts'), 'utf8')
    const syncCalls = [...shelf.matchAll(/\b(\w+Sync)\(/g)].map((m) => m[1])
    expect(new Set(syncCalls)).toEqual(new Set(['writeFileSync', 'renameSync']))
    /* Each of them inside `writeNow`, the way out. */
    const way = shelf.slice(shelf.indexOf('  writeNow('), shelf.indexOf('\n  }\n', shelf.indexOf('  writeNow(')))
    for (const name of new Set(syncCalls)) expect(way).toContain(`${name}(`)
    expect(shelf.replace(way, '')).not.toMatch(/\w+Sync\(/)
  })
})

function trackerDetailOf(body: string): NonNullable<TrackerRow['detail']> {
  return { body, readAt: '2026-01-02T00:00:00.000Z' } as NonNullable<TrackerRow['detail']>
}
