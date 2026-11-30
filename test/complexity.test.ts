import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { type Allowed, baselineText, entryLine, judge, measure, type Measured } from './complexity.ts'
import { ROOT, sources } from './importGraph.ts'

/**
 * No function under `src/` and `server/` becomes harder to read than `LIMIT`, and none that already
 * was becomes harder still. `complexity-baseline.json` is the list of those that were, each with the
 * score it may not exceed; it only shrinks. The way past a failure is to split the function.
 */
const LIMIT = 60

const BASELINE = join(ROOT, 'test/complexity-baseline.json')

const scoresOf = (text: string, file = 'src/a.ts') => Object.fromEntries(measure(file, text).map((one) => [one.name, one.score]))

describe('the measure', () => {
  test('a branch costs one, and one more for every level it is nested', () => {
    expect(scoresOf('function a(x) { if (x) { for (const y of x) { if (y) return } } }')).toEqual({ a: 1 + 2 + 3 })
    expect(scoresOf('function a(x) { while (x) { try { x() } catch { x ? 1 : 2 } } }')).toEqual({ a: 1 + 2 + 3 })
    expect(scoresOf('function a(x) { switch (x) { case 1: case 2: return; default: if (x) return } }')).toEqual({ a: 1 + 2 })
  })

  test('an else and an else if cost one, however deep', () => {
    expect(scoresOf('function a(x) { if (x) { if (x) 1; else if (x) 2; else 3 } }')).toEqual({ a: 1 + 2 + 1 + 1 })
  })

  test('each run of one logical operator costs one', () => {
    expect(scoresOf('const a = (x) => x && x && x')).toEqual({ a: 1 })
    expect(scoresOf('const a = (x) => x && x || x ')).toEqual({ a: 2 })
    expect(scoresOf('const a = (x) => x ?? (x || x)')).toEqual({ a: 2 })
  })

  test('a nested function is counted for itself and, a level deeper, in what holds it', () => {
    expect(scoresOf('function a(x) { const b = () => { if (x) return }; return b }')).toEqual({ a: 2, 'a > b': 1 })
  })

  test('a function goes by the name it is declared under', () => {
    const text = `
      const arrow = () => {}
      const wrapped = useCallback((() => {}) as never, [])
      const table = { method() {}, property: () => {} }
      class Desk { #field = () => {}; get open() { return 1 } constructor() {} run() { return () => {} } }
      held.current = () => {}
      useEffect(() => {})
      rows.map(() => {})
      ask(rows.map(() => {})).then(() => {})
      ;(() => {})()
      export default () => {}
      const Page = () => <Menu onPick={() => {}}>{rows.map(() => <b />)}</Menu>`
    expect(measure('src/a.tsx', text).map((one) => one.name)).toEqual([
      'arrow', 'wrapped', 'method', 'property', 'Desk.#field', 'Desk.open', 'Desk.constructor', 'Desk.run', 'Desk.run > <anonymous>', 'held.current',
      'useEffect(…)', 'rows.map(…)', 'rows.map(…)', '.then(…)', '<anonymous>', '<anonymous>', 'Page', 'Page > onPick', 'Page > rows.map(…)',
    ])
  })

  test('where it is, how long it is and how deep', () => {
    expect(measure('src/a.ts', '\nfunction a() {\n  return () => {}\n}\n')).toEqual([
      { file: 'src/a.ts', name: 'a', line: 2, lines: 3, depth: 0, score: 0 },
      { file: 'src/a.ts', name: 'a > <anonymous>', line: 3, lines: 1, depth: 1, score: 0 },
    ])
  })
})

describe('the judgement', () => {
  const at = (score: number, name = 'f', file = 'src/a.ts'): Measured => ({ file, name, line: 7, lines: 40, depth: 0, score })
  const allowed = (score: number, name = 'f', file = 'src/a.ts'): Allowed => ({ file, name, score })
  const held = (now: Measured[], was: Allowed[]) => judge(now, was, 10)
  const fine = { failures: [], notes: [] }

  test('at the limit, and at its baseline score, a function passes', () => {
    expect(held([at(10), at(30, 'g')], [allowed(30, 'g')])).toEqual(fine)
  })

  test('a new one over the limit fails, and is told to split and not to raise anything', () => {
    const { failures } = held([at(11)], [])
    expect(failures).toHaveLength(1)
    for (const said of ['f (src/a.ts:7, 40 lines)', 'scores 11', 'the limit is 10', 'not on the baseline', 'Split it', 'deliberate edit']) expect(failures[0]).toContain(said)
    expect(failures[0]).not.toMatch(/raise the limit/i)
  })

  test('one that grew past its baseline fails, with both scores', () => {
    const { failures } = held([at(31)], [allowed(30)])
    expect(failures).toHaveLength(1)
    for (const said of ['f (src/a.ts:7, 40 lines)', 'scores 31', 'the limit is 10', 'to 30', 'Split it']) expect(failures[0]).toContain(said)
  })

  test('one that shrank passes, and the note has the line to lower it to', () => {
    const { failures, notes } = held([at(20)], [allowed(30)])
    expect(failures).toEqual([])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain(entryLine(allowed(20)))
  })

  test('an entry that is under the limit now, or gone, fails until it is deleted', () => {
    expect(held([at(10)], [allowed(30)]).failures).toEqual([expect.stringContaining('is not over the limit of 10 now. Delete its entry')])
    expect(held([], [allowed(30)]).failures).toEqual([expect.stringContaining('there is no such function in src/a.ts now. Delete its entry')])
  })

  test('a function that moved is the same one, and is held to the same score', () => {
    const moved = held([at(30, 'f', 'src/b.ts')], [allowed(30)])
    expect(moved.failures).toEqual([])
    expect(moved.notes).toEqual([expect.stringContaining('moved from src/a.ts to src/b.ts')])
    expect(held([at(31, 'f', 'src/b.ts')], [allowed(30)]).failures).toEqual([expect.stringContaining('holds this one to 30')])
  })

  test('it has not moved when it is still there, or when it could be either of two', () => {
    expect(held([at(5), at(30, 'f', 'src/b.ts')], [allowed(30)]).failures).toHaveLength(2)
    expect(held([at(30, 'f', 'src/b.ts'), at(30, 'f', 'src/c.ts')], [allowed(30)]).failures).toHaveLength(3)
    expect(held([at(30, 'f', 'src/c.ts')], [allowed(30), allowed(30, 'f', 'src/b.ts')]).failures).toHaveLength(3)
  })

  test('a renamed one fails, and is told to rename its entry', () => {
    const { failures } = held([at(30, 'g')], [allowed(30)])
    expect(failures).toHaveLength(2)
    expect(failures[0]).toContain('If it is f (src/a.ts, 30) renamed, rename that entry and leave its score')
  })

  test('two of one name in one file are told apart by rank', () => {
    expect(held([at(20), at(30)], [allowed(30), allowed(20)])).toEqual(fine)
    expect(held([at(21), at(30)], [allowed(30), allowed(20)]).failures).toHaveLength(1)
    expect(held([at(20), at(30)], [allowed(30)]).failures).toHaveLength(1)
  })
})

describe('the source', () => {
  const text = readFileSync(BASELINE, 'utf8')
  const baseline = JSON.parse(text) as Allowed[]

  test('the baseline is written one entry to a line, in order, so a raised score shows as one', () => {
    expect(text).toBe(baselineText(baseline))
  })

  test('no function is over the limit but those on the baseline, and none of those grew', () => {
    const files = [...sources('src'), ...sources('server')]
    const functions = files.flatMap((file) => measure(file, readFileSync(join(ROOT, file), 'utf8')))
    expect(functions.length).toBeGreaterThan(5000)
    const { failures, notes } = judge(functions, baseline, LIMIT)
    if (notes.length) console.log(['The complexity baseline can be tidied (test/complexity-baseline.json):', ...notes].join('\n  '))
    // Thrown, so the sentences are what is printed.
    if (failures.length) throw new Error(`${failures.length} over what they may score:\n\n${failures.join('\n\n')}`)
  }, 30_000)
})
