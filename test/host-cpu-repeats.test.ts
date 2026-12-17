import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ContentMoved, movesHoldings } from '../src/host/contentMoved.ts'
import { whomFor } from '../server/messages/knockWhom.ts'

/**
 * #548, the 2026-12-08 table: the repeats that were the host's own. Each test fails if its repeat comes back.
 */

const at = (ms: number) => new Date(1_800_000_000_000 + ms).toISOString()

describe('content news reads the holdings again only when they may have moved', () => {
  test('whose turn a step is, a record, messages: no read; any other source: a read', () => {
    const moved = new ContentMoved()
    expect(movesHoldings(moved.heard(1, [{ source: 'kehikot.notes', epic: null, at: at(0) }]))).toBe(true)
    let reads = 0
    for (let n = 1; n <= 30; n += 1) {
      const list = [
        { source: 'kehikot.notes', epic: null, at: at(0) },
        { source: 'step-status', epic: null, at: at(n * 1000) },
        { source: 'step-record', epic: 'auth', at: at(n * 1000) },
        { source: 'messages', epic: null, at: at(n * 1000) },
      ]
      if (movesHoldings(moved.heard(1, list))) reads += 1
    }
    /* Before: one /host/epics per piece of news, 30. */
    expect(reads).toBe(0)
    expect(movesHoldings(moved.heard(1, [{ source: 'kehikot.notes', epic: null, at: at(60_000) }]))).toBe(true)
  })

  test('an entry that only dropped off the capped list is no move', () => {
    const moved = new ContentMoved()
    moved.heard(2, [
      { source: 'kehikot.a', epic: null, at: at(0) },
      { source: 'kehikot.b', epic: null, at: at(1) },
    ])
    expect(moved.heard(2, [{ source: 'kehikot.b', epic: null, at: at(1) }])).toEqual(new Set())
    expect(movesHoldings(new Set())).toBe(false)
  })

  test('each project is judged by its own list; the first news of a project reads', () => {
    const moved = new ContentMoved()
    moved.heard(1, [{ source: 'kehikot.a', epic: null, at: at(5) }])
    expect(moved.heard(3, [{ source: 'kehikot.a', epic: null, at: at(5) }])).toBeNull()
  })

  test('the page reads its holdings through the rule', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'src', 'app', 'useCanvases.ts'), 'utf8')
    const rewritten = source.slice(source.indexOf('rewritten: (project, changes) => {'))
    expect(rewritten.indexOf('movesHoldings(')).toBeGreaterThan(-1)
    expect(rewritten.indexOf('movesHoldings(')).toBeLessThan(rewritten.indexOf('readHeld('))
  })
})

describe('a knock goes only to modules whose sessions a message may wake', () => {
  test('to the whole project: nobody (it wakes no session; the person’s own knocks every module itself)', () => {
    expect(whomFor({ project: true } as never)).toEqual([])
    expect(whomFor(null)).toEqual([])
  })

  test('to a session, a module or a place: as before', () => {
    expect(whomFor({ session: { module: 'kehikot.a', session: 's1' } })).toEqual([{ module: 'kehikot.a', session: 's1' }])
    expect(whomFor({ module: 'kehikot.b' })).toEqual([{ module: 'kehikot.b' }])
    expect(whomFor({ place: { epic: 'auth' } })).toBeUndefined()
  })

  test('the host’s note to one session knocks only its module, and a module’s post goes through the rule', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'messages', 'messageRoutes.ts'), 'utf8')
    const body = (from: string, to: string) => source.slice(source.indexOf(from)).split(to)[0]!
    expect(body('const hostNote = (', '\n\n')).toContain('toldByHost(deps, wakeWhenDue, project, {}, body, ORCHESTRATION_FROM, to)')
    expect(body('function toldByHost(', '\n}\n')).toContain('deps.changed(project, session ? [session] : undefined)')
    expect(source).toContain('deps.changed(project, whomFor(asked.data.to))')
  })
})
