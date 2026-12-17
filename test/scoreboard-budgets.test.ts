import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { judge, loadBudgets, ratchet, withBoard } from '../dev/scoreboard/budgets.mjs'
// @ts-expect-error a plain .mjs script, no types
import { gatesOf } from '../dev/scoreboard/gate.mjs'
import { measure } from '../dev/scoreboard/static.ts'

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

