import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// @ts-expect-error a plain .mjs script, no types
import { board, judge, loadBudgets, overLine, ratchet, SWAP_COVER, withBoard } from '../dev/scoreboard/budgets.mjs'
// @ts-expect-error a plain .mjs script, no types
import { gatesOf, judge as gateJudge, startTime, worseLine } from '../dev/scoreboard/gate.mjs'
// @ts-expect-error a plain .mjs script, no types
import { running, wall } from '../dev/scoreboard/ciWall.mjs'
// @ts-expect-error a plain .mjs script, no types
import { loopHolds } from '../dev/perf/stats.mjs'
// @ts-expect-error a plain .mjs script, no types
import { usage } from '../dev/perf/procs.mjs'
import { duplicateLines, largeFiles, measure, significant } from '../dev/scoreboard/static.ts'
import { graphqlCost } from '../dev/scoreboard/githubCost.ts'
import { listQuery, refsQuery } from '../server/trackers/github.ts'
import type { Source } from '../server/trackers/sources.ts'

/**
 * The scoreboard's budgets (`dev/scoreboard/budgets.json`, docs/scoreboard.md "Budgets: only down"): this checkout is
 * within every budget read from the checkout itself, the board says the list, and the rules that keep a budget only
 * going down. What a runner measures is judged in `scoreboard-gate.yml`; the list against its base in `test.yml`.
 */

const budget = (over: Record<string, unknown> = {}) => ({ id: 'x', name: 'X', unit: 'ms', source: 'static', reading: 'x', max: 10, history: [{ on: 'd', max: 10 }], owner: 'O', ...over })
const list = (budgets: unknown[], files: Record<string, number> = {}) => ({ fileLimitKb: 64, budgets, files })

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

describe('judge', () => {
  test('over its max fails, at it passes, and a budget nobody measured fails too', () => {
    const budgets = list([budget(), budget({ id: 'y', reading: 'y' }), budget({ id: 'z', reading: 'z' })])
    const { rows, over } = judge(budgets, 'static', { x: 10, y: 10.5 })
    expect(rows.map((row: { verdict: string }) => row.verdict)).toEqual(['within', 'over', 'unmeasured'])
    expect(over).toBe(2)
  })

  test('only its own source', () => {
    expect(judge(list([budget({ source: 'bench' })]), 'static', {}).rows).toEqual([])
  })

  test('a listed file is held at its ceiling; any other at the limit', () => {
    const budgets = list([], { 'big.ts': 70_000 })
    const files = (measured: Record<string, number>) => judge(budgets, 'static', { files: measured }).rows.map((row: { id: string }) => row.id)
    expect(files({ 'big.ts': 70_000 })).toEqual([])
    expect(files({ 'big.ts': 70_001 })).toEqual(['file:big.ts'])
    expect(files({ 'new.ts': 64 * 1024 + 1 })).toEqual(['file:new.ts'])
  })
})

describe('ratchet: a budget only goes down', () => {
  test('lowered with a line of history passes', () => {
    expect(ratchet(list([budget()]), list([budget({ max: 8, history: [{ max: 10 }, { max: 8 }] })]))).toEqual([])
  })

  test('raised, removed, re-pointed, or a max its history does not say: each refused', () => {
    expect(ratchet(list([budget()]), list([budget({ max: 11, history: [{ max: 10 }, { max: 11 }] })]))[0]).toContain('only goes down')
    expect(ratchet(list([budget()]), list([]))[0]).toContain('removed')
    expect(ratchet(list([budget()]), list([budget({ reading: 'other' })]))[0]).toContain('now measures')
    expect(ratchet(list([budget()]), list([budget({ max: 8 })]))[0]).toContain('history')
  })

  test('a file’s ceiling only goes down, and no file is added to the list', () => {
    expect(ratchet(list([], { a: 100 }), list([], { a: 90 }))).toEqual([])
    expect(ratchet(list([], { a: 100 }), list([], {}))).toEqual([])
    expect(ratchet(list([], { a: 100 }), list([], { a: 101 }))[0]).toContain('only goes down')
    expect(ratchet(list([], {}), list([], { b: 1 }))[0]).toContain('added')
    expect(ratchet({ ...list([]), fileLimitKb: 64 }, { ...list([]), fileLimitKb: 65 })[0]).toContain('fileLimitKb')
  })

  /* The lazy chunks' own budget stood in the way of taking 42 KB out of the first load: what moved had nowhere to go. */
  describe('a swap: one part’s budget gives way to a budget of both parts together', () => {
    const was = (id: string, max: number, over: Record<string, unknown> = {}) => budget({ id, reading: id, max, history: [{ max }], ...over })
    const base = list([was('first', 550), was('lazy', 2)])
    const sum = (max: number, over: Record<string, unknown> = {}) => was('both', max, { replaces: { removed: 'lazy', kept: 'first' }, ...over })
    const after = (first: number, both: unknown) => list([was('first', first, { history: [{ max: 550 }, { max: first }] }), both])

    test('passes when the part that is kept falls at least ten times what the sum rises', () => {
      expect(SWAP_COVER).toBe(10)
      expect(ratchet(base, after(510, sum(556)))).toEqual([])
      expect(ratchet(base, after(510, sum(540)))).toEqual([])
      expect(ratchet(base, after(510, sum(556.1)))[0]).toContain('rises 4.1 for a fall of 40')
    })

    test('refused without a fall, without saying what it replaces, for other things than these, or through an old budget', () => {
      expect(ratchet(base, after(550, sum(552)))[0]).toContain('does not fall')
      expect(ratchet(base, after(510, was('both', 540)))[0]).toContain('a budget is never removed')
      expect(ratchet(base, after(510, sum(540, { unit: 'KB' })))[0]).toContain('same source and unit')
      expect(ratchet(base, after(510, sum(540, { replaces: { removed: 'lazy', kept: 'gone' } })))[0]).toContain('keeps no other budget')
      expect(ratchet(base, after(510, sum(540, { replaces: { removed: 'lazy', kept: 'lazy' } })))[0]).toContain('keeps no other budget')
      expect(ratchet(list([...base.budgets, was('both', 540)]), after(510, sum(540)))[0]).toContain('was there before')
    })

    test('afterwards the sum only goes down, as any budget', () => {
      const now = after(510, sum(556))
      expect(ratchet(now, now)).toEqual([])
      expect(ratchet(now, after(510, sum(557, { history: [{ max: 556 }, { max: 557 }] })))[0]).toContain('only goes down')
      expect(ratchet(now, after(510, was('other', 1)))[0]).toContain('removed')
    })
  })

  test('a new budget may be added', () => {
    expect(ratchet(list([]), list([budget()]))).toEqual([])
  })
})

describe('the board', () => {
  test('each budget with its trend, oldest first', () => {
    const text = board(list([budget({ max: 8, history: [{ max: 10 }, { max: 8 }] })]))
    expect(text).toContain('| X | 8 ms | 10 → 8 |')
  })
})

describe('the static readings', () => {
  test('a copy: a run of eight significant lines found twice counts its lines in both places', () => {
    const block = Array.from({ length: 8 }, (_, n) => `const value${n} = compute(${n})`).join('\n')
    const files = new Map([
      ['a.ts', `${block}\nconst onlyHere = 1`],
      ['b.ts', `// a comment\n${block.split('\n').join('\n\n')}`],
      ['c.ts', block.split('\n').slice(0, 7).join('\n')],
    ])
    expect(duplicateLines(files)).toEqual({ lines: 16, byFile: { 'a.ts': 8, 'b.ts': 8 } })
  })

  test('comments, imports, blank lines and lone brackets are not compared', () => {
    expect(['', '  // x', ' * y', "import { a } from 'b'", '});', 'return a + b'].map(significant)).toEqual([null, null, null, null, null, 'return a + b'])
  })

  test('large files: over the limit, lock files and fixtures left out', () => {
    expect(largeFiles(['a.ts', 'bun.lock', 'test/fixtures/x.json', 'b.ts'], 100, (path) => (path === 'b.ts' ? 50 : 200))).toEqual({ 'a.ts': 200 })
  })
})

describe('the runner’s readings', () => {
  test('event-loop holds: each line, and the ones it held back', () => {
    const log = [
      'kehikko: the event loop was held for 240 ms at 5 ms — last doing: a (heap 2 → 1 MB) (and 3 more since the last line)',
      'other line',
      'kehikko: the event loop was held for 120 ms at 9 ms (main thread ran 100 ms of it) — last doing: b',
    ].join('\n')
    expect(loopHolds(log)).toEqual({ count: 5, worstMs: 240 })
    expect(loopHolds('')).toEqual({ count: 0, worstMs: 0 })
  })

  test('idle wakes: a process started again between the two readings counts its wakes, not nothing', () => {
    const group = (each: { pid: number; wakes: number; startedMs: number }[]) => ({ cpu: 0, rss: 0, wakes: each.reduce((sum, one) => sum + one.wakes, 0), pids: each.map((one) => one.pid), each })
    const reading = (at: number, bootMs: number, moduleHost: { pid: number; wakes: number; startedMs: number }[]) => ({
      at, bootMs, host: group([{ pid: 1, wakes: at, startedMs: 0 }]), modules: { 'kehikot.module-host': group(moduleHost) }, browser: group([]),
    })
    const before = reading(0, 10_000, [{ pid: 7, wakes: 5_000, startedMs: 1_000 }])
    const after = reading(60_000, 70_000, [{ pid: 8, wakes: 600, startedMs: 30_000 }])
    const used = usage(before, after)
    expect(used.modules['kehikot.module-host']).toMatchObject({ wakesPerMin: 600, startedBetween: 1 })
    expect(used.host).toMatchObject({ wakesPerMin: 60_000, startedBetween: 0 })
    const same = usage(before, reading(60_000, 70_000, [{ pid: 7, wakes: 5_650, startedMs: 1_000 }]))
    expect(same.modules['kehikot.module-host']).toMatchObject({ wakesPerMin: 650, startedBetween: 0 })
  })

  test('idle wakes: a thread that ended between the readings does not take the others’ wakes with it', () => {
    const row = (threads: Record<string, number>) => {
      const total = Object.values(threads).reduce((sum, one) => sum + one, 0)
      return { cpu: 0, rss: 0, wakes: total, pids: [7], each: [{ pid: 7, wakes: total, threads, startedMs: 0 }] }
    }
    const reading = (at: number, threads: Record<string, number>) => ({ at, bootMs: 1_000_000, host: row({ 1: 0 }), modules: { 'kehikot.module-host': row(threads) }, browser: { cpu: 0, rss: 0, wakes: 0, pids: [], each: [] } })
    /* Thread 9 (a Worker's, with 10,000 wakes) ended; 7 and 8 woke 600 times between, and a new thread 10 woke 50 times. */
    const used = usage(reading(0, { 7: 1_000, 8: 1_000, 9: 10_000 }), reading(60_000, { 7: 1_300, 8: 1_300, 10: 50 }))
    expect(used.modules['kehikot.module-host'].wakesPerMin).toBe(650)
  })

  test('CI wall time: the median of main’s successful ci runs, and each commit from its first workflow to its last', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 0, minute)).toISOString()
    const run = (sha: string, path: string, from: number, to: number, conclusion = 'success') => ({ head_sha: sha, path, run_started_at: at(from), updated_at: at(to), conclusion })
    const runs = [
      run('c', '.github/workflows/ci.yml', 0, 20),
      run('c', '.github/workflows/scoreboard-gate.yml', 0, 25),
      run('b', '.github/workflows/ci.yml', 0, 10),
      run('a', '.github/workflows/ci.yml', 0, 12),
      run('z', '.github/workflows/ci.yml', 0, 99, 'failure'),
    ]
    expect(wall(runs)).toMatchObject({ ciWallMin: 12, gatesWallMin: 12, runs: 3 })
  })

  test('CI wall time is the time a job ran: waiting for a runner, and the watcher, are left out', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 16, 0, minute)).toISOString()
    const job = (name: string, from: number, to: number) => ({ name, started_at: at(from), completed_at: at(to), conclusion: 'success' })
    /* Queued 20 minutes, then plan 1 min, test and browser side by side for 8, a gap, result 1: 10 minutes ran. */
    const jobs = [job('early', 0, 31), job('plan', 20, 21), job('test', 21, 29), job('browser', 22, 28), job('result', 30, 31)]
    expect(running(jobs)).toBe(10)
    const runs = [{ id: 1, head_sha: 'a', path: '.github/workflows/ci.yml', run_started_at: at(0), updated_at: at(31), conclusion: 'success' }]
    expect(wall(runs, () => jobs)).toMatchObject({ ciWallMin: 10, ciQueueMin: 21, ciWallWithQueueMin: 31 })
  })
})

describe('the one line a pull request shows', () => {
  test('over: each reading over its budget, with its base said as the same when it is within the gate’s noise', () => {
    const budgets = list([budget({ source: 'bench', reading: 'pageGzipKb', max: 555.67, unit: 'KB' }), budget({ id: 'w', source: 'bench', reading: 'idleWakesPerMin', max: 1452 })])
    const verdict = judge(budgets, 'bench', { pageGzipKb: 555.9052, idleWakesPerMin: 1600 })
    const gates = [{ reading: 'pageGzipKb', abs: 1, rel: 0.002 }, { reading: 'idleWakesPerMin', abs: 60, rel: 0.15 }]
    expect(overLine(verdict, { pageGzipKb: 555.93, idleWakesPerMin: 1200 }, gates)).toBe('over: pageGzipKb 555.91>555.67 (base same), idleWakesPerMin 1600>1452 (base 1200)')
    expect(overLine(verdict, null, gates)).toBe('over: pageGzipKb 555.91>555.67, idleWakesPerMin 1600>1452')
    expect(overLine(judge(budgets, 'bench', { pageGzipKb: 1, idleWakesPerMin: 1 }), null, gates)).toBe('')
  })

  /* #974, #925 and #966 added 0.09, 0.07 and 0.09 KB to the first load, each said "base same" inside the gate's 1 KB. */
  test('an exact reading over its budget is "base same" only when the change adds nothing: 0.01 is said', () => {
    const budgets = list([budget({ source: 'bench', reading: 'pageGzipKb', max: 555.25, unit: 'KB', exact: 0.01 })])
    const gates = [{ reading: 'pageGzipKb', abs: 1, rel: 0.002 }]
    const line = (base: number, head: number) => overLine(judge(budgets, 'bench', { pageGzipKb: head }), { pageGzipKb: base }, gates)
    expect(line(555.307, 555.375)).toBe('over: pageGzipKb 555.38>555.25 (base 555.31, adds 0.07)')
    expect(line(555.3, 555.31)).toBe('over: pageGzipKb 555.31>555.25 (base 555.3, adds 0.01)')
    /* The change that takes it over the budget is the first to say so. */
    expect(line(555.219, 555.307)).toBe('over: pageGzipKb 555.31>555.25 (base 555.22, adds 0.09)')
    /* A byte or two is index.html naming another chunk; and a change that makes it smaller adds nothing. */
    expect(line(555.375, 555.376)).toBe('over: pageGzipKb 555.38>555.25 (base same)')
    expect(line(555.46, 555.3)).toBe('over: pageGzipKb 555.3>555.25 (base 555.46)')
    expect(line(555.2, 555.24)).toBe('')
  })

  test('the sizes of the page are exact readings', () => {
    const exact = loadBudgets().budgets.filter((one: { exact?: number }) => one.exact).map((one: { reading: string; exact: number }) => [one.reading, one.exact])
    expect(exact).toEqual([['pageGzipKb', 0.01], ['pageTotalGzipKb', 0.01]])
  })

  test('a number under 1 is said with the decimals that tell it from its budget', () => {
    const budgets = list([budget({ source: 'bench', reading: 'statusRepeatMs', max: 0.012 })])
    expect(overLine(judge(budgets, 'bench', { statusRepeatMs: 0.0121 }), { statusRepeatMs: 0.0104 })).toBe('over: statusRepeatMs 0.0121>0.012 (base 0.0104)')
  })

  test('worse: each reading worse than its base beyond its noise', () => {
    const verdict = gateJudge({ openKehikkoUpMs: 649 }, { openKehikkoUpMs: 1042 }, [{ reading: 'openKehikkoUpMs', abs: 80, rel: 0.15, quality: 'q', unit: 'ms' }])
    expect(worseLine(verdict)).toBe('worse: openKehikkoUpMs 649→1042')
    expect(worseLine(gateJudge({ x: 1 }, { x: 1 }, [{ reading: 'x', abs: 0, rel: 0 }]))).toBe('')
  })
})

describe('a start’s time over the runs', () => {
  test('the fastest: a late look in two runs of three (#940: 1042, 648, 1061) does not move it; a slower start in every run does', () => {
    expect(startTime([1042, 648, 1061])).toBe(648)
    expect(startTime([900, 910, 905])).toBe(900)
    expect(startTime([null, 700])).toBe(700)
    expect(startTime([])).toBe(null)
  })
})

describe('what a GitHub query costs', () => {
  const source = { tracker: 'github', host: 'github.com', repo: 'a/b' } as Source
  const refs = (n: number) => graphqlCost(refsQuery(source, Array.from({ length: n }, (_, at) => at + 1)))

  test('is what GitHub said of the host’s own queries on 2026-12-17, never under it and at most an eighth over', () => {
    const since = graphqlCost(listQuery(source, { issues: null, pulls: null }, true, 10, true, { updatedFrom: '2026-12-17T10:00:00Z' }))
    for (const [ours, theirs] of [[since, 15], [refs(1), 1], [refs(6), 8], [refs(33), 43], [refs(50), 65]] as const) {
      expect(ours).toBeGreaterThanOrEqual(theirs)
      expect(ours).toBeLessThanOrEqual(Math.ceil(theirs * 1.125))
    }
  })
})
