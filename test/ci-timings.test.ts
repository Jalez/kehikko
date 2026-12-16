import { describe, expect, test } from 'bun:test'
import { merge, timingsFromLog } from '../dev/ci/timings.ts'

const log = [
  '2026-12-16T01:37:10.4925877Z verify: unit …',
  '2026-12-16T01:37:10.6000000Z bun test v1.4.4 (38afee6c8)',
  '2026-12-16T01:37:10.7000000Z ',
  '2026-12-16T01:37:10.8000000Z ##[group]test/a.test.ts:',
  '2026-12-16T01:37:10.9000000Z (pass) a > one [0.10ms]',
  '2026-12-16T01:37:12.8000000Z ##[group]test/b.test.tsx:',
  '2026-12-16T01:37:13.0000000Z (pass) b > two [0.10ms]',
  '2026-12-16T01:37:13.3000000Z ##[group]./behaviour/screens.behaviour.ts:',
  '2026-12-16T01:37:20.3000000Z Ran 3 tests across 3 files. [9.50s]',
  '2026-12-16T01:37:20.4000000Z ##[group]test/after.test.ts:',
].join('\n')

describe('timingsFromLog', () => {
  test('each file runs from its header to the next one, or to the end of the run', () => {
    expect(timingsFromLog(log)).toEqual({ 'test/a.test.ts': 2000, 'test/b.test.tsx': 500, 'behaviour/screens.behaviour.ts': 7000 })
  })

  test('a file with no end in the log is left out, not guessed', () => {
    expect(timingsFromLog(log)['test/after.test.ts']).toBeUndefined()
  })

  test('unstamped lines and other output are ignored', () => {
    expect(timingsFromLog('test/a.test.ts:\nRan 1 test across 1 file.')).toEqual({})
  })
})

describe('merge', () => {
  test('a file timed in two jobs keeps its longest, and the files are sorted', () => {
    expect(Object.entries(merge({ 'test/z.test.ts': 5, 'test/a.test.ts': 9 }, { 'test/a.test.ts': 12 }))).toEqual([
      ['test/a.test.ts', 12],
      ['test/z.test.ts', 5],
    ])
  })
})
