import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { judge, loadBudgets, ratchet, withBoard } from '../dev/scoreboard/budgets.mjs'
// @ts-expect-error a plain .mjs script, no types
import { gatesOf, readings } from '../dev/scoreboard/gate.mjs'
import { graphqlCost } from '../dev/scoreboard/githubCost.ts'
import { measure } from '../dev/scoreboard/static.ts'
import { listQuery, refsQuery } from '../server/trackers/github.ts'
import type { Source } from '../server/trackers/sources.ts'

/**
 * The scoreboard's budgets (`dev/scoreboard/budgets.json`, docs/scoreboard.md "Budgets: only down"): this checkout is
 * within every budget read from the checkout itself, and the board says the list. The rule that keeps a budget only
 * going down is `node dev/scoreboard/budgets.mjs ratchet`. What a runner measures is judged in `scoreboard-gate.yml`; the list against its base in `test.yml`.
 */

describe('this checkout', () => {
  test('is within every budget it holds itself: file sizes, copies, UI violations allowed, tokens to agents, GitHub points', async () => {
    const verdict = judge(loadBudgets(), 'static', await measure())
    expect(verdict.rows.filter((row: { verdict: string }) => row.verdict !== 'within').map((row: { id: string; value: number; max: number }) => `${row.id}: ${row.value} > ${row.max}`)).toEqual([])
    expect(verdict.rows.length).toBeGreaterThanOrEqual(5)
  })

  test('the board in docs/scoreboard.md is budgets.json (node dev/scoreboard/budgets.mjs board)', () => {
    const text = readFileSync(join(import.meta.dir, '..', 'docs', 'scoreboard.md'), 'utf8')
    expect(withBoard(text, loadBudgets())).toBe(text)
  })

  test('every budget is its own history’s last line, and every number Root named has one', () => {
    const budgets = loadBudgets()
    expect(ratchet(budgets, budgets)).toEqual([])
    const readings = new Set(budgets.budgets.map((one: { reading: string }) => one.reading))
    for (const reading of ['idleRssMb', 'processRssMaxMb', 'workerHeapMaxMb', 'idleWakesPerMin', 'firstFrameMs', 'loopHolds', 'loopHoldWorstMs', 'largeFiles', 'duplicateLines', 'uiAllowed', 'doorTokens', 'wakeTokensPerHour', 'wakeLoadTokensPerHour', 'redundantReportWakes', 'githubPointsPerHour', 'ciWallMin']) expect([reading, readings.has(reading)]).toEqual([reading, true])
  })
})

/* A door call went from 1 ms to 16 and stayed there for three days: the gate compares a change with its own base only. */
test('every number the gate compares with its base has a budget too, so a slow drift fails', () => {
  const budgeted = new Set(loadBudgets().budgets.map((one: { reading: string }) => one.reading))
  const gated = gatesOf(JSON.parse(readFileSync(join(import.meta.dir, '..', 'scoreboard.json'), 'utf8'))).map((one: { reading: string }) => one.reading)
  expect(gated.length).toBeGreaterThanOrEqual(9)
  expect(gated.filter((reading: string) => !budgeted.has(reading))).toEqual([])
})


/* The gate (`scoreboard-gate.yml`, `dev/scoreboard/gate.mjs`) compares a change with its base on what `scoreboard.json`
   says: a quality without its measure or owner, or a gate on a reading the gate never reads, holds nothing and says
   nothing. Restored from `scoreboard-gate.test.ts`, deleted with the unit tests (#1092). */
describe('the scoreboard the gate reads', () => {
  const scoreboard = JSON.parse(readFileSync(join(import.meta.dir, '..', 'scoreboard.json'), 'utf8')) as {
    qualities: { id: unknown; measure: string; today: unknown; target?: unknown; ceiling: unknown; owner: unknown }[]
    spaces: { id: string; owns: string[] }[]
  }

  test('every quality says how it is measured, today, its target and who owns it', () => {
    for (const quality of scoreboard.qualities) {
      expect({ id: quality.id, said: typeof quality.id === 'string' && quality.measure.length > 20 && Array.isArray(quality.today) && quality.today.length > 0 && 'target' in quality && typeof quality.ceiling === 'string' && typeof quality.owner === 'string' }).toEqual({ id: quality.id, said: true })
    }
  })

  test('a space made for the scoreboard owns what it lists', () => {
    for (const space of scoreboard.spaces) for (const id of space.owns) expect([id, scoreboard.qualities.find((one) => one.id === id)?.owner]).toEqual([id, space.id])
  })

  test('every gate holds a reading the gate knows, with its noise', () => {
    const run = { engine: 'http', cold: { openKehikkoUp: 700 }, timeline: { a: { started: 100, answered: 450 } }, idle: { requestsPerMin: 3, allCpu: 0.4, allWakesPerMin: 900, allRssMb: 400 } }
    const known = Object.keys(readings({ commit: 'x', runs: [run], hostOnly: [{ healthy: 200 }], bundles: { page: { gzip: 1, firstLoad: { gzip: 1 }, lazy: { gzip: 0 } } } }))
    for (const gate of gatesOf(scoreboard) as { reading: string; abs: number; rel: number }[]) {
      expect([gate.reading, known.includes(gate.reading), gate.abs >= 0, gate.rel >= 0]).toEqual([gate.reading, true, true, true])
    }
  })
})

/* `githubPointsPerHour` is worked out from the queries' text (`dev/scoreboard/githubCost.ts`); GitHub said what the host's
   own queries cost on 2026-12-17. Never under that, at most an eighth over, so the budget cannot pass while the person
   pays more. Restored from this file, where #1092 took it out. */
describe('what a GitHub query costs', () => {
  const source = { tracker: 'github', host: 'github.com', repo: 'a/b' } as Source
  const refs = (n: number) => graphqlCost(refsQuery(source, Array.from({ length: n }, (_, at) => at + 1)))

  test('is what GitHub said of the host’s own queries on 2026-12-17, never under it and at most an eighth over', () => {
    const since = graphqlCost(listQuery(source, { issues: null, pulls: null }, true, 10, true, { updatedFrom: '2026-12-17T10:00:00Z' }))
    for (const [ours, theirs] of [[since, 15], [refs(1), 1], [refs(6), 8], [refs(33), 43], [refs(50), 65]] as const) {
      expect([theirs, ours >= theirs, ours <= Math.ceil(theirs * 1.125)]).toEqual([theirs, true, true])
    }
  })
})
