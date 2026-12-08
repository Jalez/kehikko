import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TrackerReading, TrackerRow } from 'kehikot-module-protocol'

import { readingText } from '../server/mcp/tools/tracker.ts'
import { Trackers } from '../server/trackers/reading.ts'
import { ageSaid, readSince, rowReadSaid, SINCE_SHOWN } from '../src/shared/trackerAge.ts'
import { fixtureTracker } from './trackerFixture.ts'

/**
 * The reading's age is its last WHOLE read: refreshing one item reads that item, not the
 * project, so it never makes the strip say the project was read "just now". What was read
 * since is said apart, and each such row carries its own time for an agent.
 */

const NOW = Date.parse('2026-12-08T12:00:00.000Z')
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()

describe('the rule', () => {
  const fullAt = iso(NOW - 120 * MIN)
  const rows = [
    { ref: '#1', readAt: iso(NOW - 200 * MIN) },
    { ref: '#2', readAt: fullAt },
    { ref: '!5796', readAt: iso(NOW - 3 * MIN) },
    { ref: '!7', readAt: iso(NOW - 30 * MIN) },
  ]

  test('only rows read after the whole read are read since, newest first; a row read at or before it is not', () => {
    expect(readSince(rows, fullAt)).toEqual({ since: [{ ref: '!5796', at: iso(NOW - 3 * MIN) }, { ref: '!7', at: iso(NOW - 30 * MIN) }], count: 2 })
  })

  test('never read whole: every row was read on its own', () => {
    expect(readSince(rows, null).count).toBe(4)
  })

  test('at most SINCE_SHOWN are named; the count says them all', () => {
    const many = Array.from({ length: SINCE_SHOWN + 5 }, (_, i) => ({ ref: `#${i}`, readAt: iso(NOW - i * 1000) }))
    const got = readSince(many, fullAt)
    expect(got.since).toHaveLength(SINCE_SHOWN)
    expect(got.count).toBe(SINCE_SHOWN + 5)
    expect(ageSaid({ at: iso(NOW), fullAt, since: got.since, sinceCount: got.count }, NOW).more).toBe(5)
  })

  test('a whole read: its age, nothing since', () => {
    expect(ageSaid({ at: fullAt, fullAt, since: [], sinceCount: 0 }, NOW)).toEqual({ age: '2 h ago', since: null, lines: [], more: 0 })
  })

  test('one item refreshed after it: the age stays the whole read’s, and "1 item since" names it', () => {
    const said = ageSaid({ at: iso(NOW - 3 * MIN), fullAt, since: [{ ref: '!5796', at: iso(NOW - 3 * MIN) }], sinceCount: 1 }, NOW)
    expect(said).toEqual({ age: '2 h ago', since: '1 item since', lines: ['!5796 · 3 min ago'], more: 0 })
  })

  test('never read whole, items read: no age, "2 items read"', () => {
    const said = ageSaid({ at: iso(NOW), fullAt: null, since: [{ ref: '#1', at: iso(NOW) }, { ref: '#2', at: iso(NOW) }], sinceCount: 2 }, NOW)
    expect(said.age).toBeNull()
    expect(said.since).toBe('2 items read')
  })

  test('an older host, which says only `at`: that is the age, and nothing is said since', () => {
    expect(ageSaid({ at: iso(NOW - 3 * MIN) }, NOW)).toEqual({ age: '3 min ago', since: null, lines: [], more: 0 })
  })

  test('a row says its own time only when it was read after the whole read', () => {
    expect(rowReadSaid(iso(NOW - 200 * MIN), fullAt)).toBe('')
    expect(rowReadSaid(fullAt, fullAt)).toBe('')
    expect(rowReadSaid(iso(NOW - 3 * MIN), fullAt)).toBe(` read:${iso(NOW - 3 * MIN)} (after the whole read)`)
    expect(rowReadSaid(iso(NOW), null)).toContain('never read whole')
  })
})

describe('read_tracker’s lines', () => {
  const row = (ref: string, readAt: string): TrackerRow =>
    ({ tracker: 'gitlab', host: 'gitlab.example.org', repo: 'acme/app', ref, number: Number(ref.slice(1)), kind: 'change', state: 'open', title: `t ${ref}`, url: 'https://gitlab.example.org/x', labels: [], assignees: [], links: [], readAt }) as unknown as TrackerRow
  const fullAt = iso(NOW - 120 * MIN)
  const reading: TrackerReading = { at: iso(NOW - 3 * MIN), refreshing: false, sources: [], rows: [row('!7', iso(NOW - 200 * MIN)), row('!5796', iso(NOW - 3 * MIN))], missing: [] }

  test('dated by the whole read; the row read since carries its time, the rest do not', () => {
    const text = readingText('app', reading, fullAt)
    expect(text).toStartWith(`Tracker reading for app, read whole ${fullAt}; 1 item read since, marked read:.`)
    const lines = text.split('\n')
    expect(lines.find((l) => l.startsWith('!5796'))).toContain(` read:${iso(NOW - 3 * MIN)} (after the whole read)`)
    expect(lines.find((l) => l.startsWith('!7'))).not.toContain(' read:')
  })

  test('nothing read since: no marks, no count', () => {
    expect(readingText('app', { ...reading, at: fullAt, rows: [row('!7', fullAt)] }, fullAt)).toStartWith(`Tracker reading for app, read whole ${fullAt}.`)
  })

  test('a host that does not say when it read whole: as before', () => {
    expect(readingText('app', reading)).toStartWith(`Tracker reading for app, last changed ${iso(NOW - 3 * MIN)}.`)
  })
})

describe('a refresh of one item, against the fixture tracker', () => {
  let folder: string
  beforeEach(() => {
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-tracker-age-')))
    mkdirSync(join(folder, '.git'))
    writeFileSync(join(folder, '.git', 'config'), '[remote "origin"]\n')
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  test('moves `at` and not `fullAt`; the item is read since; the next whole read takes it back in', async () => {
    let clock = NOW
    const f = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 40, now: NOW })
    const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(clock), log: () => {} })
    await trackers.refresh(folder, { project: true }, 'schedule')
    const whole = trackers.freshness(folder)
    expect(whole).toEqual({ fullAt: iso(NOW), since: [], sinceCount: 0 })
    const it = [...f.items.values()].find((one) => one.state === 'open')!
    clock += 90 * MIN
    expect((await trackers.refresh(folder, { refs: [`gh#${it.number}`], agent: true }, 'asked')).outcome).toBe('read')
    expect(trackers.signal(folder).at).toBe(iso(clock))
    expect(trackers.freshness(folder)).toEqual({ fullAt: iso(NOW), since: [{ ref: `gh#${it.number}`, at: iso(clock) }], sinceCount: 1 })
    clock += 30 * MIN
    await trackers.refresh(folder, { project: true }, 'press')
    expect(trackers.freshness(folder)).toEqual({ fullAt: iso(clock), since: [], sinceCount: 0 })
  })
})
