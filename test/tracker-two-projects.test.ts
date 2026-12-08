import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Trackers } from '../server/trackers/reading.ts'
import { fixtureTracker } from './trackerFixture.ts'

/**
 * Two projects that read the same repository (a repository and a worktree of it, say) each keep
 * their own reading, so each must be told what changed since ITS last read. The conditional probe
 * ("nothing was updated since") is kept per reading: one project's read landing must not make
 * the other's next probe answer "the same" over a change it never read.
 */

let a: string
let b: string
const folder = () => {
  const one = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-tracker-two-')))
  mkdirSync(join(one, '.git'))
  writeFileSync(join(one, '.git', 'config'), '[remote "origin"]\n')
  return one
}
beforeEach(() => {
  a = folder()
  b = folder()
})
afterEach(() => {
  rmSync(a, { recursive: true, force: true })
  rmSync(b, { recursive: true, force: true })
})

const START = Date.parse('2026-10-05T12:00:00.000Z')
const MIN = 60_000

for (const tracker of ['gitlab', 'github'] as const) {
  describe(`${tracker}: one repository read by two projects`, () => {
    test('a change one project read first is still read by the other on its next scheduled read', async () => {
      let clock = START
      const f = fixtureTracker({ tracker, host: tracker === 'github' ? 'github.com' : 'gitlab.example.org', repo: 'acme/widgets', size: 60, now: START })
      const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(clock) })
      const read = (root: string) => trackers.refresh(root, { project: true }, 'schedule')
      const spell = tracker === 'github' ? 'gh#' : '!'
      expect((await read(a)).outcome).toBe('read')
      expect((await read(b)).outcome).toBe('read')
      const change = [...f.items.values()].find((it) => it.kind === 'change' && it.state === 'open')!
      const ref = `${spell}${change.number}`
      const rowOf = (root: string) => trackers.rowsHeld(root).find((r) => r.number === change.number && r.kind === 'change')
      /* An agent in the second project read what is written on it. */
      clock += MIN
      await trackers.readOne(b, ref)
      const detailBefore = rowOf(b)?.detail?.readAt
      expect(detailBefore).toBeDefined()
      clock += 15 * MIN
      f.touch(change.number, new Date(clock - MIN).toISOString(), { comments: 3 })
      clock += MIN
      await read(a)
      const fresh = f.items.get(change.number)!.updatedAt
      expect(rowOf(a)?.updatedAt).toBe(fresh)
      clock += 5 * MIN
      await read(b)
      expect(rowOf(b)?.updatedAt, ref).toBe(fresh)
      expect(Date.parse(rowOf(b)!.detail!.readAt)).toBeGreaterThan(Date.parse(detailBefore!))
    })
  })
}

describe('a detail an agent read, after its item changed', () => {
  for (const tracker of ['gitlab', 'github'] as const) {
    test(`${tracker}: the next scheduled read reads the row and its detail again`, async () => {
      let clock = START
      const f = fixtureTracker({ tracker, host: tracker === 'github' ? 'github.com' : 'gitlab.example.org', repo: 'acme/widgets', size: 60, now: START })
      const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date(clock) })
      const read = (root: string) => trackers.refresh(root, { project: true }, 'schedule')
      await read(a)
      const change = [...f.items.values()].find((it) => it.kind === 'change' && it.state === 'open')!
      const ref = tracker === 'github' ? `gh#${change.number}` : `!${change.number}`
      clock += MIN
      const one = await trackers.readOne(a, ref)
      expect(['read', 'held']).toContain(one.outcome)
      const rowOf = () => trackers.rowsHeld(a).find((r) => r.number === change.number && r.kind === 'change')
      const before = rowOf()?.detail?.readAt
      expect(before).toBeDefined()
      clock += 15 * MIN
      f.touch(change.number, new Date(clock - MIN).toISOString())
      clock += MIN
      await read(a)
      expect(rowOf()?.updatedAt).toBe(f.items.get(change.number)!.updatedAt)
      expect(Date.parse(rowOf()!.detail!.readAt)).toBeGreaterThan(Date.parse(before!))
    })
  }
})
