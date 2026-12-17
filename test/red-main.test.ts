import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { statusOf, Trees, unfit } from '../dev/ci/fits-main'
import { decide, firstRed, type Job, type Run } from '../dev/ci/red-main'

const run = (conclusion: string, sha = 'aaaaaaaa11', title = 'Merge pull request #603 from Jalez/x'): Run => ({
  id: 1,
  conclusion,
  sha,
  title,
  url: `https://github.com/Jalez/kehikko/actions/runs/${sha}`,
  created: '2026-12-14T10:00:00Z',
})

describe('main went red, or green again', () => {
  test('green, then red: an issue naming the merge, its pull request and the failed jobs', () => {
    const action = decide({ workflow: 'ci', run: run('failure'), before: run('success', 'bbbbbbbb22'), open: false, pr: 603, failedJobs: ['browser / browser tests (1/3)'] })
    expect(action.kind).toBe('open')
    if (action.kind !== 'open') return
    expect(action.title).toBe('Main is red: ci')
    expect(action.body).toStartWith('Main turned red at aaaaaaaa ("Merge pull request #603 from Jalez/x"), #603.')
    expect(action.body).toContain('- browser / browser tests (1/3)')
    expect(action.body).toContain('revert #603')
  })

  test('still red with an issue open: the newer run is added to it', () => {
    expect(decide({ workflow: 'ci', run: run('failure'), before: run('failure'), open: true, pr: 604, failedJobs: [] }).kind).toBe('comment')
  })

  test('red after red with no issue: one is opened, saying it was red before', () => {
    const action = decide({ workflow: 'ci', run: run('timed_out'), before: run('failure'), open: false, pr: null, failedJobs: [] })
    expect(action.kind).toBe('open')
    if (action.kind === 'open') expect(action.body).toContain('the run before was red too')
  })

  test('green with an issue open: closed, naming the merge that fixed it', () => {
    const action = decide({ workflow: 'ci', run: run('success', 'cccccccc33', 'fix: x (#852)'), before: run('failure'), open: true, pr: 852, failedJobs: [] })
    expect(action).toEqual({ kind: 'close', body: 'Main is green again at cccccccc ("fix: x (#852)"), #852: https://github.com/Jalez/kehikko/actions/runs/cccccccc33' })
  })

  test('green with nothing open, or cancelled: nothing', () => {
    expect(decide({ workflow: 'ci', run: run('success'), before: run('success'), open: false, pr: 1, failedJobs: [] }).kind).toBe('nothing')
    expect(decide({ workflow: 'ci', run: run('cancelled'), before: run('success'), open: false, pr: 1, failedJobs: [] }).kind).toBe('nothing')
  })
})

describe('watching a run on main as it goes', () => {
  const job = (name: string, status: string, conclusion: string | null): Job => ({ name, status, conclusion, html_url: `u/${name}` })
  const self = ['early', 'ci / result']

  test('the first failed job is red at once, while others still run', () => {
    expect(firstRed([job('early', 'in_progress', null), job('visual / header-nav-shots', 'completed', 'failure'), job('test / test (macos-latest)', 'queued', null)], self)).toEqual({ kind: 'red', failed: ['[visual / header-nav-shots](u/visual / header-nav-shots)'] })
  })

  test('nothing failed yet: wait; everything else passed: green', () => {
    expect(firstRed([job('early', 'in_progress', null), job('test / test (ubuntu-latest)', 'completed', 'success'), job('test / test (macos-latest)', 'queued', null)], self).kind).toBe('wait')
    expect(firstRed([job('early', 'in_progress', null), job('ci / result', 'queued', null), job('test / test (ubuntu-latest)', 'completed', 'success')], self).kind).toBe('green')
  })

  test('its own jobs are never counted', () => {
    expect(firstRed([job('early', 'completed', 'failure'), job('ci / result', 'completed', 'failure')], self).kind).toBe('wait')
  })
})

describe('an open pull request, merged with main as it is now', () => {
  const root = mkdtempSync(join(tmpdir(), 'fits-main-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const trees = new Trees(root)
  const write = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
  }
  /** A commit on top of `from` with these files written, and its hash. */
  const commit = (from: string | null, files: Record<string, string>): string => {
    if (from) trees.git(['checkout', '-q', '--detach', from])
    write(files)
    trees.git(['add', '-A'])
    trees.git(['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x'])
    return trees.git(['rev-parse', 'HEAD']).out.trim()
  }
  trees.git(['init', '-q'])
  const notes = (top: string, end: string) => `${top}\n${'a line of notes\n'.repeat(80)}${end}\n`
  const base = commit(null, {
    'dev/scoreboard/budgets.json': JSON.stringify({ fileLimitKb: 1, files: { 'NOTES.md': 1400 }, budgets: [{ id: 'ui', name: 'UI', unit: '', source: 'static', reading: 'uiAllowed', max: 1 }, { id: 'wakes', name: 'Wakes', unit: '', source: 'static', reading: 'wakesPerHour', max: 1 }] }),
    'test/ui/allowlist.json': JSON.stringify({ allowed: [1] }),
    'test/fixtures/mcp-tool-list.json': '[]',
    'test/test-files.json': JSON.stringify(['test/a.test.ts']),
    'test/a.test.ts': '',
    'NOTES.md': notes('top', 'end'),
  })
  const one = commit(base, { 'NOTES.md': notes('top'.repeat(20), 'end') })
  const other = commit(base, { 'NOTES.md': notes('top', 'end'.repeat(20)) })

  test('two that each fit the main they were made from, and not each other: the second is refused once the first is in', () => {
    expect(unfit(trees, base, one)).toEqual([])
    expect(unfit(trees, base, other)).toEqual([])
    const [said, ...more] = unfit(trees, one, other)
    expect(said).toMatch(/^over: file:NOTES\.md|^over: NOTES\.md \d+>1400 bytes/)
    expect(more).toEqual([])
  })

  test('a new test file, and a conflict, are each said', () => {
    expect(unfit(trees, base, commit(base, { 'test/b.test.ts': '' })).join()).toContain('test/b.test.ts is a new test file')
    expect(unfit(trees, one, commit(base, { 'NOTES.md': notes('another top', 'end') }))).toEqual(['conflicts with main: merge main into the branch.'])
  })

  test('the status says which main, in what GitHub takes', () => {
    expect(statusOf([], 'abcdef0123')).toEqual({ state: 'success', description: 'Fits main abcdef01.' })
    const { state, description } = statusOf(['x'.repeat(300)], 'abcdef0123')
    expect([state, description.length]).toEqual(['failure', 140])
  })
})
