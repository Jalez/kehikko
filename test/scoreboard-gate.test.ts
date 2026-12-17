import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { BEST_OF, gatesOf, judge, measureAgain, pooled, readings, table } from '../dev/scoreboard/gate.mjs'

const scoreboard = JSON.parse(readFileSync(join(import.meta.dir, '..', 'scoreboard.json'), 'utf8'))

const run = (over: Record<string, unknown> = {}) => ({
  engine: 'http',
  cold: { openKehikkoUp: 700 },
  timeline: { a: { started: 100, answered: 450 }, b: { started: 110, answered: 500 } },
  idle: { requestsPerMin: 3, allCpu: 0.4, allWakesPerMin: 900, allRssMb: 400 },
  ...over,
})
const results = (runs: unknown[], gzip = 552 * 1024, lazy = 0) => ({
  commit: 'x',
  runs,
  hostOnly: [{ healthy: 200 }, { healthy: 220 }, { healthy: 210 }],
  bundles: { page: { gzip: gzip + lazy, firstLoad: { gzip }, lazy: { gzip: lazy } } },
})

describe('the scoreboard', () => {
  test('every quality says how it is measured, today, its target and who owns it', () => {
    for (const quality of scoreboard.qualities) {
      expect(quality.id).toBeString()
      expect(quality.measure.length).toBeGreaterThan(20)
      expect(Array.isArray(quality.today) && quality.today.length > 0).toBe(true)
      expect('target' in quality).toBe(true)
      expect(quality.ceiling).toBeString()
      expect(quality.owner).toBeString()
    }
  })

  test('a space made for the scoreboard owns what it lists', () => {
    for (const space of scoreboard.spaces) for (const id of space.owns) expect(scoreboard.qualities.find((one: { id: string }) => one.id === id)?.owner).toBe(space.id)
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
  test('over the http runs that did not fail: a start by its fastest run, wakes by the quietest, the rest by their median', () => {
    const got = readings(results([run(), run({ cold: { openKehikkoUp: 900 }, idle: { allRssMb: 500, allWakesPerMin: 1310 } }), run({ cold: { openKehikkoUp: 800 }, idle: { allRssMb: 450, allWakesPerMin: 850 } }), run({ failed: 'x', cold: { openKehikkoUp: 1 } })]), { hostShareP95: 0.7 })
    expect(got.openKehikkoUpMs).toBe(700)
    expect(got.idleRssMb).toBe(450)
    expect(got.idleWakesPerMin).toBe(850)
    expect(got.moduleStartMs).toBe(370)
    expect(got.hostHealthyMs).toBe(200)
    expect(got.pageGzipKb).toBe(552)
    expect(got.lazyGzipKb).toBe(0)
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

  test('a lazy chunk is not the first load: a page that loads only when opened leaves pageGzipKb as it was', () => {
    const base = readings(results([run()], 552 * 1024))
    const head = readings(results([run()], 552.5 * 1024, 2.25 * 1024))
    expect(head.lazyGzipKb).toBe(2.25)
    expect(judge(base, head, gatesOf(scoreboard)).worse).toBe(0)
  })

  test('a bench from before the split measured no first load, and says so rather than counting every chunk', () => {
    expect(readings({ runs: [], bundles: { page: { gzip: 600 * 1024 } } }).pageGzipKb).toBeNull()
  })

  test('the real scoreboard fails a PR that makes the page heavier by 2 KB', () => {
    const base = readings(results([run()], 552 * 1024))
    const head = readings(results([run()], 554 * 1024))
    const verdict = judge(base, head, gatesOf(scoreboard))
    expect(verdict.rows.filter((row: { verdict: string }) => row.verdict === 'worse').map((row: { reading: string }) => row.reading)).toEqual(['pageGzipKb'])
  })
})

describe('a red is measured again before it counts', () => {
  /** A start whose modules take `ms`, three times. */
  const starts = (ms: number, over: Record<string, unknown> = {}) => results([0, 1, 2].map(() => run({ timeline: { a: { started: 100, answered: 100 + ms } }, ...over })))
  const gates = gatesOf(scoreboard)

  test('only when all that is worse is the best of its runs: more runs never clear memory or the page', () => {
    const rows = (...worse: string[]) => ({ rows: [{ reading: 'idleCpu', verdict: 'same' }, ...worse.map((reading) => ({ reading, verdict: 'worse' }))] })
    expect(measureAgain(rows())).toBe(false)
    expect(measureAgain(rows('moduleStartMs'))).toBe(true)
    expect(measureAgain(rows('moduleStartMs', 'idleWakesPerMin', 'doorHostShareP95Ms'))).toBe(true)
    expect(measureAgain(rows('idleRssMb'))).toBe(false)
    expect(measureAgain(rows('moduleStartMs', 'pageGzipKb'))).toBe(false)
  })

  test('what is pooled is what is read as the best of its runs, and the rest keeps its first reading', () => {
    const first = readings(starts(400))
    const again = readings(starts(300, { idle: { requestsPerMin: 1, allCpu: 0.1, allWakesPerMin: 800, allRssMb: 300 } }))
    expect(pooled(first, again)).toEqual({ ...first, moduleStartMs: 300, firstFrameMs: 400, idleWakesPerMin: 800 })
    expect(pooled(first, null)).toEqual(first)
    expect(pooled({ ...first, moduleStartMs: null }, again).moduleStartMs).toBe(300)
    for (const reading of BEST_OF) expect(Object.keys(first)).toContain(reading)
  })

  /** The script as the workflow runs it, over the directories it would find. */
  const gate = (dirs: Record<string, unknown>, ...first: string[]) => {
    const root = mkdtempSync(join(tmpdir(), 'gate-'))
    try {
      for (const [name, measured] of Object.entries(dirs)) {
        mkdirSync(join(root, name))
        writeFileSync(join(root, name, 'results.json'), JSON.stringify(measured))
      }
      const output = join(root, 'output')
      writeFileSync(output, '')
      const env = { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: '', GITHUB_ACTIONS: '' }
      const ran = Bun.spawnSync(['node', join(import.meta.dir, '..', 'dev/scoreboard/gate.mjs'), ...first, join(root, 'base'), join(root, 'head')], { env })
      return { code: ran.exitCode, output: readFileSync(output, 'utf8').trim(), said: ran.stdout.toString() }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  test('a runner that slowed down between the two is cleared, and a change that is slow stays red', () => {
    const first = { base: starts(304), head: starts(367) }
    expect(judge(readings(first.base), readings(first.head), gates).worse).toBe(1)
    expect(gate(first, 'first')).toMatchObject({ code: 0, output: 'again=true' })
    expect(gate(first)).toMatchObject({ code: 1, output: 'line=worse: moduleStartMs 304→367' })
    const cleared = gate({ ...first, 'head-again': starts(310), 'base-again': starts(350) })
    expect(cleared).toMatchObject({ code: 0, output: 'line=' })
    expect(cleared.said).toContain('Measured again, the head first')
    expect(gate({ ...first, 'head-again': starts(372), 'base-again': starts(301) })).toMatchObject({ code: 1, output: 'line=worse: moduleStartMs 301→367' })
  })

  test('one side alone measured again changes nothing, and nothing worse asks for nothing', () => {
    const first = { base: starts(304), head: starts(367) }
    expect(gate({ ...first, 'head-again': starts(310) }).code).toBe(1)
    expect(gate({ ...first, 'head-again': starts(310), 'base-again': { failed: 'no host' } }).code).toBe(1)
    expect(gate({ base: starts(304), head: starts(306) }, 'first')).toMatchObject({ code: 0, output: 'again=false' })
  })
})
