import { describe, expect, test } from 'bun:test'

import { behind, kindOf, pinOf } from '../dev/ci/app-stale'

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

describe('a protocol pin newer than the released app’s waits too, whatever its kind', () => {
  const now = new Date('2026-12-17T08:00:00Z')
  const at = (number: number, kind: string, mergedAt: string, pin: string | null) => ({ ...pr(number, kind, mergedAt), pin })

  test('the pin a package.json says, by tag; anything else is not read', () => {
    const pkg = (spec: string) => JSON.stringify({ dependencies: { 'kehikot-module-protocol': spec } })
    expect(pinOf(pkg('git+ssh://git@github.com/Jalez/kehikko-protocol.git#v2.190.0'))).toBe('2.190.0')
    expect(pinOf(pkg('git+ssh://git@github.com/Jalez/kehikko-protocol.git#main'))).toBeNull()
    expect(pinOf('{}')).toBeNull()
    expect(pinOf('not json')).toBeNull()
  })

  test('only the pin merged, hours ago: stale, and only the merge that raised it waits', () => {
    const state = behind([at(990, 'none', '2026-12-17T03:00:00Z', '2.189.0'), at(991, 'none', '2026-12-17T04:00:00Z', '2.190.0'), at(992, 'none', '2026-12-17T05:00:00Z', '2.190.0')], now, 1, '2.189.0')
    expect(state.waiting.map((m) => [m.number, m.why])).toEqual([[991, 'protocol pin 2.190.0']])
    expect(state).toMatchObject({ since: '2026-12-17T04:00:00Z', stale: true })
  })

  test('versions compare as numbers, not text', () => {
    expect(behind([at(1, 'none', '2026-12-17T04:00:00Z', '2.100.0')], now, 1, '2.99.0').waiting).toHaveLength(1)
  })

  test('a pin put back, an older one, or one that cannot be read: nothing waits for it', () => {
    expect(behind([at(1, 'none', '2026-12-17T04:00:00Z', '2.190.0'), at(2, 'none', '2026-12-17T05:00:00Z', '2.189.0')], now, 1, '2.189.0').waiting).toEqual([])
    expect(behind([at(1, 'none', '2026-12-17T04:00:00Z', null)], now, 1, '2.189.0').waiting).toEqual([])
    expect(behind([at(1, 'none', '2026-12-17T04:00:00Z', '2.190.0')], now, 1, null).waiting).toEqual([])
  })

  test('a fix that also raised the pin waits once, as a fix', () => {
    expect(behind([at(1, 'fix', '2026-12-17T04:00:00Z', '2.190.0')], now, 1, '2.189.0').waiting.map((m) => m.why)).toEqual(['fix'])
  })
})
