import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trackerRowSchema, type TrackerRow } from 'kehikot-module-protocol'

import { loadReading } from '../server/trackers/reading.ts'
import { BUCKETS, loadShelf, shardOf, shelfDir, OLD_FILE } from '../server/trackers/shelf.ts'
import type { Stored } from '../server/trackers/stored.ts'

/**
 * The tracker reading's shelf (`server/trackers/shelf.ts`): a folder of small files instead of one big
 * one. A change to one item rewrites the one file it is in; times alone write nothing until the way out;
 * a row's detail is never kept; a broken file costs only its rows; the old single file is read once.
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

/** Every file on the shelf, with when it was written and what it holds. */
const onShelf = (): Record<string, { mtime: number; text: string }> => {
  const dir = shelfDir(folder)!
  return Object.fromEntries(readdirSync(dir).map((name) => [name, { mtime: statSync(join(dir, name)).mtimeMs, text: readFileSync(join(dir, name), 'utf8') }]))
}
const changedFiles = (before: Record<string, { text: string }>, after: Record<string, { text: string }>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name]?.text !== after[name]?.text).sort()

describe('the tracker reading’s shelf', () => {
  test('rows are kept per repository in buckets, read back whole, without their detail', async () => {
    const rows = [
      ...Array.from({ length: 30 }, (_, i) => row('a/one', i + 1)),
      ...Array.from({ length: 5 }, (_, i) => row('b/two', i + 1, { detail: trackerDetailOf(`body ${i}`) })),
    ]
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const files = Object.keys(onShelf())
    expect(files).toContain('reading.json')
    const shards = files.filter((name) => name.startsWith('rows.'))
    /* Two repositories, never more than `BUCKETS` files each. */
    expect(shards.filter((name) => name.includes('a-one')).length).toBeLessThanOrEqual(BUCKETS)
    expect(shards.filter((name) => name.includes('b-two')).length).toBeGreaterThan(0)
    expect(new Set(rows.map(shardOf))).toEqual(new Set(shards))
    const back = (await loadReading(folder)).stored
    expect(back.rows.map((r) => r.ref).sort()).toEqual(rows.map((r) => r.ref).sort())
    expect(back.rows.some((r) => r.detail !== undefined)).toBe(false)
    expect(back.asked).toEqual(['gh:a/one#1'])
    expect(JSON.stringify(onShelf())).not.toContain('body 0')
  })

  test('one changed item rewrites its own file and the reading’s, nothing else', async () => {
    const rows = Array.from({ length: 300 }, (_, i) => row('a/one', i + 1))
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const before = onShelf()
    expect(Object.keys(before).length).toBe(BUCKETS + 1)
    const changed = rows.map((r) => (r.number === 7 ? { ...r, title: 'Renamed' } : r))
    await writer.write(reading(changed, '2026-01-03T00:00:00.000Z'))
    expect(changedFiles(before, onShelf())).toEqual([shardOf(rows[6]!), 'reading.json'].sort())
  })

  test('times alone write nothing, and are written on the way out', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => row('a/one', i + 1))
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const before = onShelf()
    const later = reading(rows.map((r) => ({ ...r, readAt: '2026-01-05T00:00:00.000Z' })), '2026-01-05T00:00:00.000Z')
    expect(await writer.write(later)).toBe(true)
    expect(onShelf()).toEqual(before)
    writer.writeNow(later)
    const after = onShelf()
    expect(changedFiles(before, after).length).toBe(Object.keys(before).length)
    expect((await loadReading(folder)).stored.at).toBe('2026-01-05T00:00:00.000Z')
  })

  test('a bucket left empty is taken off the shelf', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row('a/one', i + 1))
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const gone = shardOf(rows[0]!)
    const kept = rows.filter((r) => shardOf(r) !== gone)
    await writer.write(reading(kept))
    expect(Object.keys(onShelf())).not.toContain(gone)
    expect((await loadReading(folder)).stored.rows.length).toBe(kept.length)
  })

  test('a file that will not read costs only its rows', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row('a/one', i + 1))
    const { writer } = await loadReading(folder)
    await writer.write(reading(rows))
    const broken = shardOf(rows[0]!)
    writeFileSync(join(shelfDir(folder)!, broken), '{"rows": [')
    const back = await loadShelf(folder)
    expect(back!.stored.rows.length).toBe(rows.filter((r) => shardOf(r) !== broken).length)
    expect(back!.shards).not.toContain(broken)
  })

  test('the old single file is read once, and left as it was', async () => {
    const old = join(shelfDir(folder)!, '..', OLD_FILE)
    const rows = [row('a/one', 1, { detail: trackerDetailOf('kept in memory') })]
    const { agentAsked: _a, agentDetailed: _d, ...file } = reading(rows)
    await Bun.write(old, JSON.stringify(file))
    const text = readFileSync(old, 'utf8')
    const first = await loadReading(folder)
    expect(first.migrated).toBe(true)
    /* In memory, as it was; on the shelf once written, without the detail. */
    expect(first.stored.rows[0]!.detail?.body).toBe('kept in memory')
    await first.writer.write(first.stored)
    expect(existsSync(join(shelfDir(folder)!, 'reading.json'))).toBe(true)
    expect(readFileSync(old, 'utf8')).toBe(text)
    const second = await loadReading(folder)
    expect(second.migrated).toBe(false)
    expect(second.stored.rows.map((r) => r.ref)).toEqual(['gh:a/one#1'])
  })
})

describe('kept off the loop', () => {
  test('the reading touches no file synchronously, and the shelf only on the way out', () => {
    const reading = readFileSync(join(import.meta.dir, '../server/trackers/reading.ts'), 'utf8')
    expect(reading).not.toMatch(/from 'node:fs'/)
    const shelf = readFileSync(join(import.meta.dir, '../server/trackers/shelf.ts'), 'utf8')
    const syncCalls = [...shelf.matchAll(/\b(\w+Sync)\(/g)].map((m) => m[1])
    expect(new Set(syncCalls)).toEqual(new Set(['writeFileSync', 'renameSync', 'unlinkSync']))
    /* Each of them inside `writeNow`, the way out. */
    const way = shelf.slice(shelf.indexOf('  writeNow('), shelf.indexOf('\n  }\n', shelf.indexOf('  writeNow(')))
    for (const name of new Set(syncCalls)) expect(way).toContain(`${name}(`)
    expect(shelf.replace(way, '')).not.toMatch(/\w+Sync\(/)
  })
})

function trackerDetailOf(body: string): NonNullable<TrackerRow['detail']> {
  return { body, readAt: '2026-01-02T00:00:00.000Z' } as NonNullable<TrackerRow['detail']>
}
