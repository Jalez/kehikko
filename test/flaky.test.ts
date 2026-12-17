import { describe, expect, test } from 'bun:test'

import { checkQuarantine, judge, namePattern, parseFailures, passes, ranNothing, retryCommand, type Quarantine } from '../dev/ci/flaky'

// What `bun test` 1.4.4 prints, colour codes and all.
const OUTPUT = [
  'bun test v1.4.4 (38afee6c8)',
  'test/a.test.ts:',
  'error: expect(received).toBe(expected)',
  '\x1b[31m(fail)\x1b[0m a (x) group > one > two [y] [0.62ms]',
  'test/b.test.ts:',
  '(pass) b ok [0.01ms]',
  '(fail) b fails [5001.85ms]',
  '  ^ this test timed out after 5000ms.',
  './behaviour/spaces.behaviour.ts:',
  '(fail) Spaces at every depth > I can move a space under any space, or up to Root — Auth [578.52ms]',
  '(fail) Spaces at every depth > I can move a space under any space, or up to Root — Auth [578.52ms]',
  ' 2 pass',
  ' 3 fail',
].join('\n')

const EMPTY: Quarantine = { cap: 0, tests: [] }

describe('the failed tests of a run', () => {
  test('each under its file, its time cut off, once', () => {
    expect(parseFailures(OUTPUT)).toEqual([
      { file: 'test/a.test.ts', name: 'a (x) group > one > two [y]' },
      { file: 'test/b.test.ts', name: 'b fails' },
      { file: 'behaviour/spaces.behaviour.ts', name: 'Spaces at every depth > I can move a space under any space, or up to Root — Auth' },
    ])
  })

  test('on GitHub, where bun puts each file in a log group', () => {
    expect(parseFailures('##[group]test/connections-browser.test.ts:\n(fail) Providers & Consumers is drawn, says what is off, and fits [56241.83ms]\n##[endgroup]')).toEqual([
      { file: 'test/connections-browser.test.ts', name: 'Providers & Consumers is drawn, says what is off, and fits' },
    ])
  })

  test('and as bun itself writes that group, which is what the runner reads (the log page shows it as ##[group])', () => {
    expect(parseFailures('::group::test/focus-reveal-browser.test.ts:\n::error file=test/focus-reveal-browser.test.ts,line=28,col=24,title=error::x\n(fail) reveals on hover [86158.34ms]\n\n::endgroup::\n::group::./behaviour/spaces.behaviour.ts:\n(fail) moves [5.00ms]')).toEqual([
      { file: 'test/focus-reveal-browser.test.ts', name: 'reveals on hover' },
      { file: 'behaviour/spaces.behaviour.ts', name: 'moves' },
    ])
  })

  test('bun’s own list of the failures at the end names no file: nothing is put on the file it ran last', () => {
    const run = '::group::test/slow.test.ts:\n(fail) a page > is slow [283.74ms]\n::endgroup::\n::group::test/zod.test.ts:\n(pass) fine [0.10ms]\n::endgroup::\n\n\n1 tests failed:\n(fail) a page > is slow [283.74ms]\n\n 1 pass\n 1 fail'
    expect(parseFailures(run)).toEqual([{ file: 'test/slow.test.ts', name: 'a page > is slow' }])
  })

  test('a run that failed with no (fail) line names none', () => {
    expect(parseFailures('src/x.ts(3,1): error TS2304: Cannot find name')).toEqual([])
  })

  test('the -t pattern matches the name bun matches against, and nothing wider', () => {
    const pattern = new RegExp(namePattern('a (x) group > one > two [y]'))
    expect(pattern.test('a (x) group one > two [y]')).toBe(true)
    expect(pattern.test('a (x) group one two [y]')).toBe(true)
    expect(pattern.test('a (x) group one > two [y] and more')).toBe(false)
    expect(pattern.test('a x group one two y')).toBe(false)
  })
})

describe('a failed test, tried again', () => {
  test('a test is run again by its name, and a hook, which has none, with its whole file', () => {
    expect(retryCommand({ file: 'test/b.test.ts', name: 'b fails' })).toEqual(['bun', 'test', './test/b.test.ts', '-t', '^b fails$'])
    const [hook] = parseFailures('test/b.test.ts:\n(pass) b ok [0.01ms]\nkilled 2 dangling processes\n(fail) (unnamed) [5004.54ms]\n  ^ a beforeEach/afterEach hook timed out for this test.')
    expect(retryCommand(hook!)).toEqual(['bun', 'test', './test/b.test.ts'])
    expect(retryCommand({ file: null, name: 'b fails' })).toBeNull()
  })

  test('a retry that ran nothing is no evidence, however bun says it', () => {
    expect(ranNothing('error: regex "^x$" matched 0 tests. Searched 1 file (skipping 11 tests) [73.00ms]')).toBe(true)
    expect(ranNothing(' 0 pass\n 11 filtered out\n 0 fail')).toBe(true)
    expect(ranNothing(' 10 pass\n 0 fail')).toBe(false)
    expect(ranNothing(' 0 pass\n 1 fail')).toBe(false)
  })

  const failure = { file: 'test/b.test.ts', name: 'b fails' }
  const quarantined: Quarantine = { cap: 1, tests: [{ file: 'test/b.test.ts', name: 'b fails', owner: 'someone', issue: '#900', since: '2026-12-14' }] }

  test('fails every retry: a real failure, quarantined or not', () => {
    expect(judge(failure, [false, false, false], EMPTY).outcome).toBe('failed')
    expect(judge(failure, [false, false, false], quarantined).outcome).toBe('failed')
  })

  test('passes on a retry: flaky, and the run still fails', () => {
    const judged = judge(failure, [false, true, true], EMPTY)
    expect(judged.outcome).toBe('flaky')
    expect(passes([judged])).toBe(false)
  })

  test('passes on a retry and quarantined with an owner: the run passes', () => {
    const judged = judge(failure, [true, true, true], quarantined)
    expect(judged.outcome).toBe('flaky-quarantined')
    expect(passes([judged])).toBe(true)
  })

  test('one quarantined flake does not excuse another failure', () => {
    const other = judge({ file: 'test/a.test.ts', name: 'other' }, [true, true, true], quarantined)
    expect(passes([judge(failure, [true], quarantined), other])).toBe(false)
  })

  test('could not be re-run on its own: not evidence, the run fails', () => {
    const judged = judge({ file: null, name: 'x' }, null, EMPTY)
    expect(judged.outcome).toBe('unknown')
    expect(passes([judged])).toBe(false)
  })
})

describe('the quarantine only shrinks', () => {
  const entry = { file: 'test/b.test.ts', name: 'b fails', owner: 'someone', issue: '#900', since: '2026-12-14' }

  test('within its cap, every entry owned: fine', () => {
    expect(checkQuarantine({ cap: 1, tests: [entry] }, { cap: 1, tests: [entry] })).toEqual([])
    expect(checkQuarantine({ cap: 0, tests: [] }, { cap: 1, tests: [entry] })).toEqual([])
  })

  test('over the cap, or the cap raised: refused', () => {
    expect(checkQuarantine({ cap: 1, tests: [entry, { ...entry, name: 'c' }] }, null).join(' ')).toContain('cap is 1')
    expect(checkQuarantine({ cap: 2, tests: [entry] }, { cap: 1, tests: [entry] }).join(' ')).toContain('only shrinks')
  })

  test('an entry with no owner, issue or date: refused', () => {
    const said = checkQuarantine({ cap: 1, tests: [{ ...entry, owner: '', issue: 'later', since: '' }] }, null).join(' ')
    expect(said).toContain('no owner')
    expect(said).toContain('names no issue')
    expect(said).toContain('no date')
  })

  test('the list in the repository keeps its own rules', async () => {
    const { readQuarantine } = await import('../dev/ci/flaky')
    expect(checkQuarantine(readQuarantine(), null)).toEqual([])
  })
})
