import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TrackerRow, TrackerSignal } from 'kehikot-module-protocol'

import type { Runner } from '../server/git/feedback.ts'
import type { Adapter, Wanted } from '../server/trackers/common.ts'
import { Trackers } from '../server/trackers/reading.ts'
import type { Source } from '../server/trackers/sources.ts'
import { toWireContext } from '../src/host/context.ts'

/*
 * Jalez/kehikko-map#30: Map asked tracker.get for every node once a minute at rest, because a scheduled read moved
 * `at` though it found everything as it was. `changedAt` (protocol 2.182.0) moves only when the reading's content
 * did, by the same comparison its file is written by (`changedAfter`, `timelessOf`); `at` stays the last read.
 */

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-changed-at-')))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const remotes = (async (argv: string[]) =>
  argv.join(' ').startsWith('git -C')
    ? { code: 0, out: 'origin\thttps://github.com/Jalez/kehikko.git (fetch)\norigin\thttps://github.com/Jalez/kehikko.git (push)', err: '' }
    : { code: 1, out: '', err: 'nothing answers' }) as Runner

const row = (title: string, readAt: string): TrackerRow => ({
  ref: 'gh#41',
  tracker: 'github',
  host: 'github.com',
  repo: 'Jalez/kehikko',
  number: 41,
  kind: 'issue',
  state: 'open',
  title,
  url: 'https://github.com/Jalez/kehikko/issues/41',
  labels: [],
  assignees: [],
  links: [],
  readAt,
})

function fake(rows: () => TrackerRow[]): Adapter {
  return {
    async list(_source: Source) {
      return { ok: true as const, rows: rows(), notFound: [] }
    },
    async refs(_source: Source, wanted: readonly Wanted[]) {
      return { ok: true as const, rows: rows().filter((r) => wanted.some((w) => w.number === r.number)), notFound: [] }
    },
    async detail() {
      return new Map()
    },
  } as unknown as Adapter
}

describe('changedAt: the reading changed, not only read', () => {
  test('a read that found everything as it was moves at and keeps changedAt; a real change moves both', async () => {
    let clock = new Date('2026-10-05T12:00:00.000Z')
    let title = 'First'
    const told: TrackerSignal[] = []
    const trackers = new Trackers({
      run: remotes,
      adapters: { github: fake(() => [row(title, clock.toISOString())]) },
      told: (_root, signal) => told.push(signal),
      now: () => clock,
    })
    await trackers.refresh(folder, { space: [] }, 'press')
    const first = clock.toISOString()
    expect(told.at(-1)).toEqual({ at: first, refreshing: false, changedAt: first })

    clock = new Date('2026-10-05T12:01:00.000Z')
    await trackers.refresh(folder, { space: [] }, 'schedule')
    expect(told.at(-1)).toEqual({ at: clock.toISOString(), refreshing: false, changedAt: first })
    expect(trackers.signal(folder)).toEqual({ at: clock.toISOString(), refreshing: false, changedAt: first })

    clock = new Date('2026-10-05T12:02:00.000Z')
    title = 'Renamed'
    await trackers.refresh(folder, { space: [] }, 'schedule')
    expect(told.at(-1)).toEqual({ at: clock.toISOString(), refreshing: false, changedAt: clock.toISOString() })
  })

  test('the context carries it to every module', () => {
    const told = toWireContext({ epic: null, project: { id: 1, name: 'p', path: folder } } as never, 'light', {
      tracker: { at: '2026-10-05T12:01:00.000Z', refreshing: false, changedAt: '2026-10-05T12:00:00.000Z' },
    })
    expect(told.tracker).toEqual({ at: '2026-10-05T12:01:00.000Z', refreshing: false, changedAt: '2026-10-05T12:00:00.000Z' })
  })
})
