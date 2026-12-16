import { describe, expect, test } from 'bun:test'

import { FactsCache, KEEP_MS, type FactsAsk } from '../server/agents/factsCache.ts'
import { FactsPushes } from '../server/notices/factsPushes.ts'
import { RESTING_MS } from '../server/notices/sessions.ts'

/** A module that answers each token as the conversation `s-<token>`, working, and counts the asks. */
function module() {
  const asks: string[] = []
  const ask: FactsAsk = async (one) => {
    asks.push(one.token)
    return { said: { running: true, working: true }, session: `s-${one.token}` }
  }
  return { asks, ask }
}

const one = (token: string) => ({ module: 'kehikot.claude', token, project: '/p' })
const item = (session: string, state: 'working' | 'done' | 'attention', extra: Record<string, unknown> = {}) => ({ id: `i-${session}`, state, label: 'L', session, ...extra })

describe('FactsCache', () => {
  test('reads on news that moved nothing ask no module again (#548)', async () => {
    let now = 0
    const { asks, ask } = module()
    const cache = new FactsCache(ask, () => now)
    cache.reported('kehikot.claude', [item('s-a', 'working'), item('s-b', 'working')])
    await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
    /* Twenty rereads over a minute, a report said again (its latest words moved, nothing else) between each. */
    for (let i = 0; i < 20; i++) {
      now += 2_500
      cache.reported('kehikot.claude', [item('s-a', 'working', { message: `step ${i}`, since: `${i}` }), item('s-b', 'working')])
      await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
    }
    expect(asks).toEqual(['a', 'b'])
  })

  test('a conversation whose items moved is asked again, and only it', async () => {
    const { asks, ask } = module()
    const cache = new FactsCache(ask, () => 0)
    cache.reported('kehikot.claude', [item('s-a', 'working'), item('s-b', 'working')])
    await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
    cache.reported('kehikot.claude', [item('s-a', 'done'), item('s-b', 'working')])
    await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
    expect(asks).toEqual(['a', 'b', 'a'])
  })

  test('a changed item that names no conversation asks all of that module again, and no other module', async () => {
    const { asks, ask } = module()
    const cache = new FactsCache(ask, () => 0)
    cache.reported('kehikot.claude', [{ id: 'x', state: 'working', label: 'one' }])
    const other = { module: 'kehikot.codex', token: 'c', project: '/p' }
    await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500), cache.facts(other, 1500)])
    cache.reported('kehikot.claude', [{ id: 'x', state: 'working', label: 'two' }])
    await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500), cache.facts(other, 1500)])
    expect(asks.sort()).toEqual(['a', 'a', 'b', 'b', 'c'])
  })

  test('one ask however many readers wait, and an answer that did not come is not kept', async () => {
    let answer: ((value: { said: null; session: null }) => void) | undefined
    let count = 0
    const cache = new FactsCache(() => {
      count += 1
      return new Promise((done) => (answer = done))
    }, () => 0)
    const reads = [cache.facts(one('a'), 1500), cache.facts(one('a'), 1500), cache.facts(one('a'), 1500)]
    answer!({ said: null, session: null })
    expect(await Promise.all(reads)).toEqual([null, null, null])
    expect(count).toBe(1)
    void cache.facts(one('a'), 1500)
    expect(count).toBe(2)
  })

  test('the backstop: an answer no report moved stands for KEEP_MS, checked at a read', async () => {
    let now = 0
    const { asks, ask } = module()
    const cache = new FactsCache(ask, () => now)
    await cache.facts(one('a'), 1500)
    now = KEEP_MS - 1
    await cache.facts(one('a'), 1500)
    now = KEEP_MS
    await cache.facts(one('a'), 1500)
    expect(asks).toEqual(['a', 'a'])
  })

  test('an answer asked before a move is handed to who waited, not kept: the next read asks again', async () => {
    const answers: Array<(value: { said: { running: boolean; working: boolean }; session: string }) => void> = []
    let count = 0
    const cache = new FactsCache(() => {
      count += 1
      return new Promise((done) => answers.push(done))
    }, () => 0)
    cache.reported('kehikot.claude', [item('s-a', 'working')])
    const before = cache.facts(one('a'), 1500)
    /* The conversation's turn ends while the ask is out. */
    cache.reported('kehikot.claude', [item('s-a', 'done')])
    /* A read after the move does not join the ask from before it. */
    const after = cache.facts(one('a'), 1500)
    expect(count).toBe(2)
    answers[0]!({ said: { running: true, working: true }, session: 's-a' })
    expect(await before).toEqual({ running: true, working: true })
    answers[1]!({ said: { running: true, working: false }, session: 's-a' })
    expect(await after).toEqual({ running: true, working: false })
    /* What is kept is the answer from after the move. */
    expect(await cache.facts(one('a'), 1500)).toEqual({ running: true, working: false })
    expect(count).toBe(2)
  })

  test('the stale answer landing last does not overwrite the fresh one', async () => {
    const answers: Array<(value: { said: { running: boolean; working: boolean }; session: string }) => void> = []
    let count = 0
    const cache = new FactsCache(() => {
      count += 1
      return new Promise((done) => answers.push(done))
    }, () => 0)
    cache.reported('kehikot.claude', [item('s-a', 'working')])
    const before = cache.facts(one('a'), 1500)
    cache.reported('kehikot.claude', [item('s-a', 'done')])
    const after = cache.facts(one('a'), 1500)
    answers[1]!({ said: { running: true, working: false }, session: 's-a' })
    await after
    answers[0]!({ said: { running: true, working: true }, session: 's-a' })
    await before
    expect(await cache.facts(one('a'), 1500)).toEqual({ running: true, working: false })
    expect(count).toBe(2)
  })

  describe('a module that pushes its moves (protocol 2.179.0)', () => {
    /** A cache whose `kehikot.claude` pushes; `kehikot.codex` does not. */
    function pushing(now: () => number = () => 0) {
      const { asks, ask } = module()
      const pushes = new FactsPushes(() => undefined)
      pushes.told('kehikot.claude', 'warm-up')
      return { asks, cache: new FactsCache(ask, now, KEEP_MS, { pushes: (m) => pushes.pushes(m), keepMs: RESTING_MS }) }
    }

    test('its Inbox reports drop nothing, even an item that names no conversation', async () => {
      const { asks, cache } = pushing()
      cache.reported('kehikot.claude', [item('s-a', 'working'), { id: 'x', state: 'working', label: 'one' }])
      await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
      for (let i = 0; i < 10; i++) {
        cache.reported('kehikot.claude', [item('s-a', i % 2 ? 'done' : 'working'), { id: 'x', state: 'working', label: `n${i}` }])
        await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
      }
      expect(asks).toEqual(['a', 'b'])
    })

    test('a push asks that one conversation again, and no other', async () => {
      const { asks, cache } = pushing()
      await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
      cache.told('kehikot.claude', 'a')
      await Promise.all([cache.facts(one('a'), 1500), cache.facts(one('b'), 1500)])
      /* Another module's push of the same token drops nothing of this one. */
      cache.told('kehikot.codex', 'b')
      await cache.facts(one('b'), 1500)
      expect(asks).toEqual(['a', 'b', 'a'])
    })

    test('an ask out when a push comes is handed on, not kept', async () => {
      const answers: Array<(value: { said: { running: boolean; working: boolean }; session: string }) => void> = []
      const pushes = new FactsPushes(() => undefined)
      pushes.told('kehikot.claude', 'warm-up')
      let count = 0
      const cache = new FactsCache(() => {
        count += 1
        return new Promise((done) => answers.push(done))
      }, () => 0, KEEP_MS, { pushes: (m) => pushes.pushes(m), keepMs: RESTING_MS })
      const before = cache.facts(one('a'), 1500)
      cache.told('kehikot.claude', 'a')
      const after = cache.facts(one('a'), 1500)
      expect(count).toBe(2)
      answers[1]!({ said: { running: true, working: false }, session: 's-a' })
      await after
      answers[0]!({ said: { running: true, working: true }, session: 's-a' })
      expect(await before).toEqual({ running: true, working: true })
      expect(await cache.facts(one('a'), 1500)).toEqual({ running: true, working: false })
      expect(count).toBe(2)
    })

    test('the safety net: an answer no push moved stands for RESTING_MS, not KEEP_MS', async () => {
      let now = 0
      const { asks, cache } = pushing(() => now)
      await cache.facts(one('a'), 1500)
      now = KEEP_MS
      await cache.facts(one('a'), 1500)
      now = RESTING_MS
      await cache.facts(one('a'), 1500)
      expect(asks).toEqual(['a', 'a'])
    })

    test('a module that does not push is read from its reports, as before', async () => {
      const { asks, cache } = pushing()
      const codex = (token: string) => ({ module: 'kehikot.codex', token, project: '/p' })
      cache.reported('kehikot.codex', [item('s-c', 'working')])
      await cache.facts(codex('c'), 1500)
      cache.reported('kehikot.codex', [item('s-c', 'done')])
      await cache.facts(codex('c'), 1500)
      expect(asks).toEqual(['c', 'c'])
    })
  })
})
