import { describe, expect, test } from 'bun:test'

import { armedClock } from '../server/base/armedClock.ts'

/* A hand-driven pair of timers: each `every` is a clock the test fires by hand, and `live` says which run. */
function handTimers() {
  const live = new Map<number, { ms: number; run: () => void }>()
  let next = 0
  return {
    live,
    timers: {
      every(ms: number, run: () => void) {
        const id = next++
        live.set(id, { ms, run })
        return id
      },
      clear(handle: unknown) {
        live.delete(handle as number)
      },
    },
    fire(ms: number) {
      for (const one of [...live.values()]) if (one.ms === ms) one.run()
    },
  }
}

describe('a clock armed on demand', () => {
  test('with nothing to do it keeps only its slow net', () => {
    const hand = handTimers()
    const clock = armedClock({ everyMs: 10, safetyMs: 1000, wanted: () => false, tick: () => {}, timers: hand.timers })
    clock.arm()
    expect(clock.running).toBe(false)
    expect([...hand.live.values()].map((one) => one.ms)).toEqual([1000])
  })

  test('armed with work it ticks, and stops itself at the first tick with none', () => {
    const hand = handTimers()
    let work = true
    let ticks = 0
    const clock = armedClock({ everyMs: 10, safetyMs: 1000, wanted: () => work, tick: () => (ticks += 1), timers: hand.timers })
    clock.arm()
    clock.arm()
    expect(clock.running).toBe(true)
    hand.fire(10)
    hand.fire(10)
    expect(ticks).toBe(2)
    work = false
    hand.fire(10)
    expect(ticks).toBe(2)
    expect(clock.running).toBe(false)
  })

  test('a missed event is caught by the slow net', () => {
    const hand = handTimers()
    let work = false
    const clock = armedClock({ everyMs: 10, safetyMs: 1000, wanted: () => work, tick: () => {}, timers: hand.timers })
    work = true
    expect(clock.running).toBe(false)
    hand.fire(1000)
    expect(clock.running).toBe(true)
  })

  test('the net runs its own work when given one, and close stops both', () => {
    const hand = handTimers()
    let nets = 0
    const clock = armedClock({ everyMs: 10, safetyMs: 1000, wanted: () => true, tick: () => {}, safety: () => (nets += 1), timers: hand.timers })
    hand.fire(1000)
    expect(nets).toBe(1)
    clock.arm()
    clock.close()
    expect(hand.live.size).toBe(0)
  })
})
