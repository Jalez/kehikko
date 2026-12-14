import { describe, expect, test } from 'bun:test'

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
