import { describe, expect, test } from 'bun:test'

import { behind, kindOf } from '../dev/ci/app-stale'

const pr = (number: number, kind: string, mergedAt: string) => ({ number, title: `pr ${number}`, mergedAt, body: `## What changes\n\nx\n\n## Release note\n\nKind: ${kind}\n\nA line.\n` })

describe('what waits for an app release', () => {
  test('the kind a release note says', () => {
    expect(kindOf(pr(1, 'fix', '').body)).toBe('fix')
    expect(kindOf(pr(1, 'Feature', '').body)).toBe('feature')
    expect(kindOf(pr(1, 'none', '').body)).toBeNull()
    expect(kindOf('no section at all, Kind: fix elsewhere')).toBeNull()
  })

  test('a fix merged two hours ago and not released: stale, oldest first', () => {
    const now = new Date('2026-12-14T14:00:00Z')
    const state = behind([pr(860, 'fix', '2026-12-14T13:30:00Z'), pr(603, 'feature', '2026-12-14T12:00:00Z'), pr(859, 'none', '2026-12-14T11:00:00Z')], now)
    expect(state.waiting.map((m) => m.number)).toEqual([603, 860])
    expect(state.since).toBe('2026-12-14T12:00:00Z')
    expect(state.stale).toBe(true)
  })

  test('with no token, anything waiting is said at once', () => {
    expect(behind([pr(860, 'fix', '2026-12-14T13:59:00Z')], new Date('2026-12-14T14:00:00Z'), 0).stale).toBe(true)
  })

  test('only none merged, or a fix merged minutes ago: not stale', () => {
    const now = new Date('2026-12-14T14:00:00Z')
    expect(behind([pr(859, 'none', '2026-12-14T09:00:00Z')], now)).toEqual({ waiting: [], since: null, stale: false })
    expect(behind([pr(860, 'fix', '2026-12-14T13:30:00Z')], now).stale).toBe(false)
  })
})
