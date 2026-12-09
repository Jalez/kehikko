import { describe, expect, test } from 'bun:test'

import { LoopStalls, doingSaid } from '../server/base/loopStalls.ts'
import { because, lastReason } from '../server/base/trafficContext.ts'
import { StartupTimeline } from '../server/base/startupTimeline.ts'

/* The event loop held past 100 ms is one line, with what was last running, rate-limited; kept in memory (`loopStalls.ts`). */
describe('a held event loop', () => {
  test('a late timer is a stall, said with what the host was doing; an on-time one is not', () => {
    let now = 0
    const lines: string[] = []
    const stalls = new LoopStalls({ everyMs: 50, overMs: 100, quietMs: 1_000, now: () => now, log: (line) => lines.push(line), doing: () => 'reading the registry' })
    stalls.start()
    stalls.stop()
    now = 60
    stalls.tick()
    expect(lines).toEqual([])
    now = 60 + 50 + 400
    stalls.tick()
    expect(stalls.list()).toEqual([{ at: 510, ms: 400, doing: 'reading the registry' }])
    expect(lines).toEqual(['kehikko: the event loop was held for 400 ms at 510 ms — last doing: reading the registry'])
    expect(stalls.worst).toBe(400)
  })

  test('one line per quiet period, and the next line says how many were held back', () => {
    let now = 0
    const lines: string[] = []
    const stalls = new LoopStalls({ everyMs: 50, overMs: 100, quietMs: 1_000, now: () => now, log: (line) => lines.push(line) })
    stalls.start()
    stalls.stop()
    for (const at of [300, 600, 900, 1_400]) {
      now = at
      stalls.tick()
    }
    expect(stalls.list().length).toBe(4)
    expect(lines.length).toBe(2)
    expect(lines[1]).toContain('(and 2 more since the last line)')
  })

  test('keeps only the last few', () => {
    let now = 0
    const stalls = new LoopStalls({ everyMs: 10, overMs: 1, quietMs: 0, keep: 3, now: () => now, log: () => {} })
    stalls.start()
    stalls.stop()
    for (let i = 1; i <= 10; i++) {
      now = i * 100
      stalls.tick()
    }
    expect(stalls.list().map((one) => one.at)).toEqual([800, 900, 1_000])
  })

  test('a real block of the loop is heard', async () => {
    const lines: string[] = []
    const stalls = new LoopStalls({ everyMs: 20, overMs: 100, log: (line) => lines.push(line) }).start()
    await Bun.sleep(40)
    const until = performance.now() + 250
    while (performance.now() < until) {
      /* Holding the loop on purpose. */
    }
    await Bun.sleep(40)
    stalls.stop()
    expect(stalls.worst).toBeGreaterThan(100)
    expect(lines.length).toBe(1)
  })

  test('says the last reason given and the last step of the start', () => {
    because('the official module list', () => null)
    const timeline = new StartupTimeline(() => 5, () => {})
    timeline.mark('listening')
    expect(doingSaid(lastReason(), timeline.last())).toBe('“the official module list”, after the start step “listening”')
    expect(doingSaid(null, null)).toBe('nothing named')
  })
})
