import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Trackers } from '../server/trackers/reading.ts'
import { fixtureTracker } from './trackerFixture.ts'

/**
 * The schedule reads a project only while somebody looks: its own read is not a look, so half an hour after the
 * last one it stops (it used to go on for as long as the host ran).
 */

let folder: string
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-tracker-looking-')))
  mkdirSync(join(folder, '.git'))
  writeFileSync(join(folder, '.git', 'config'), '[remote "origin"]\n')
})
afterEach(() => {
  setSystemTime()
  rmSync(folder, { recursive: true, force: true })
})

const settle = () => new Promise((done) => setTimeout(done, 60))

test("the schedule's own read is not somebody looking: half an hour after the last look, it stops", async () => {
  const T0 = Date.parse('2026-10-05T12:00:00.000Z')
  const MIN = 60_000
  setSystemTime(new Date(T0))
  const f = fixtureTracker({ tracker: 'github', host: 'github.com', repo: 'acme/widgets', size: 20, now: T0 })
  const trackers = new Trackers({ run: (argv, o) => f.run(argv, o), now: () => new Date() })
  await trackers.refresh(folder, { space: [] }, 'press')
  /* 20 minutes after the look: due (every 15), and looked at within the half hour. */
  f.reset()
  setSystemTime(new Date(T0 + 20 * MIN))
  trackers.tick()
  await settle()
  expect(f.asked.length).toBeGreaterThan(0)
  /* 40 minutes after the look, 20 after the schedule's read: due again, but nobody has looked for 40 minutes. */
  f.reset()
  setSystemTime(new Date(T0 + 40 * MIN))
  trackers.tick()
  await settle()
  expect(f.asked).toHaveLength(0)
  /* Somebody looks again: the schedule takes it up at its next tick. */
  trackers.signal(folder)
  setSystemTime(new Date(T0 + 41 * MIN))
  trackers.tick()
  await settle()
  trackers.forget(folder)
  expect(f.asked.length).toBeGreaterThan(0)
})
