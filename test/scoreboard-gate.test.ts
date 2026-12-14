import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { gatesOf, judge, readings, table } from '../dev/scoreboard/gate.mjs'

const scoreboard = JSON.parse(readFileSync(join(import.meta.dir, '..', 'scoreboard.json'), 'utf8'))

const run = (over: Record<string, unknown> = {}) => ({
  engine: 'http',
  cold: { openKehikkoUp: 700 },
  timeline: { a: { started: 100, answered: 450 }, b: { started: 110, answered: 500 } },
  idle: { requestsPerMin: 3, allCpu: 0.4, allWakesPerMin: 900, allRssMb: 400 },
  ...over,
})
const results = (runs: unknown[], gzip = 552 * 1024) => ({ commit: 'x', runs, hostOnly: [{ healthy: 200 }, { healthy: 220 }, { healthy: 210 }], bundles: { page: { gzip } } })

describe('the scoreboard', () => {
  test('every quality says how it is measured, today, its target and who owns it', () => {
    for (const quality of scoreboard.qualities) {
      expect(quality.id).toBeString()
      expect(quality.measure.length).toBeGreaterThan(20)
      expect(Array.isArray(quality.today) && quality.today.length > 0).toBe(true)
      expect('target' in quality).toBe(true)
      expect(quality.ceiling).toBeString()
      expect(quality.owner ?? quality.proposedOwner).toBeString()
    }
  })

  test('a quality with no owner names a proposed space that lists it', () => {
    for (const quality of scoreboard.qualities.filter((one: { owner: string | null }) => !one.owner)) {
      const space = scoreboard.proposedSpaces.find((one: { name: string }) => one.name === quality.proposedOwner)
      expect(space?.owns).toContain(quality.id)
    }
  })

  test('every gate holds a reading the gate knows, with its noise', () => {
    const known = Object.keys(readings(results([run()])))
    for (const gate of gatesOf(scoreboard)) {
      expect(known).toContain(gate.reading)
      expect(gate.abs).toBeGreaterThanOrEqual(0)
      expect(gate.rel).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('readings', () => {
  test('medians over the http runs that did not fail', () => {
    const got = readings(results([run(), run({ cold: { openKehikkoUp: 900 } }), run({ cold: { openKehikkoUp: 800 } }), run({ failed: 'x', cold: { openKehikkoUp: 1 } })]), { hostShareP95: 0.7 })
    expect(got.openKehikkoUpMs).toBe(800)
    expect(got.moduleStartMs).toBe(370)
    expect(got.hostHealthyMs).toBe(210)
    expect(got.pageGzipKb).toBe(552)
    expect(got.doorHostShareP95Ms).toBe(0.7)
  })

  test('a number nobody measured is null, not zero', () => {
    const got = readings(results([run({ idle: undefined })]))
    expect(got.idleRequestsPerMin).toBeNull()
    expect(got.doorHostShareP95Ms).toBeNull()
  })
})

describe('judge', () => {
  const gates = [{ reading: 'openKehikkoUpMs', abs: 80, rel: 0.15, quality: 'Cold start', unit: 'ms' }]

  test('worse only beyond both the absolute and the relative noise', () => {
    expect(judge({ openKehikkoUpMs: 700 }, { openKehikkoUpMs: 805 }, gates).worse).toBe(0)
    expect(judge({ openKehikkoUpMs: 700 }, { openKehikkoUpMs: 806 }, gates).worse).toBe(1)
    expect(judge({ openKehikkoUpMs: 100 }, { openKehikkoUpMs: 180 }, gates).worse).toBe(0)
    expect(judge({ openKehikkoUpMs: 100 }, { openKehikkoUpMs: 181 }, gates).worse).toBe(1)
  })

  test('better and same are said, and do not fail', () => {
    expect(judge({ openKehikkoUpMs: 700 }, { openKehikkoUpMs: 500 }, gates).rows[0].verdict).toBe('better')
    expect(judge({ openKehikkoUpMs: 700 }, { openKehikkoUpMs: 720 }, gates).rows[0].verdict).toBe('same')
  })

  test('a number one side did not measure is not judged, and says so', () => {
    const verdict = judge({ openKehikkoUpMs: null }, { openKehikkoUpMs: 5000 }, gates)
    expect(verdict.worse).toBe(0)
    expect(verdict.rows[0].verdict).toBe('unjudged')
    expect(table(verdict)).toContain('not measured')
  })

  test('the real scoreboard fails a PR that makes the page heavier by 2 KB', () => {
    const base = readings(results([run()], 552 * 1024))
    const head = readings(results([run()], 554 * 1024))
    const verdict = judge(base, head, gatesOf(scoreboard))
    expect(verdict.rows.filter((row: { verdict: string }) => row.verdict === 'worse').map((row: { reading: string }) => row.reading)).toEqual(['pageGzipKb'])
  })
})
