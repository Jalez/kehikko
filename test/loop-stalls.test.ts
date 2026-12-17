import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { LoopStalls, doingSaid } from '../server/base/loopStalls.ts'
import { mainThreadCpuMs } from '../server/base/mainThreadCpu.ts'
import { because, inFlight, lastReason, whenWorkStarts } from '../server/base/trafficContext.ts'
import { StartupTimeline } from '../server/base/startupTimeline.ts'

/* The event loop held past 100 ms is one line, with what was last running, rate-limited; kept in memory (`loopStalls.ts`). */
describe('a held event loop', () => {
  test('a late timer is a stall, said with what the host was doing; an on-time one is not', () => {
    let now = 0
    const lines: string[] = []
    const stalls = new LoopStalls({ everyMs: 50, overMs: 100, quietMs: 1_000, now: () => now, log: (line) => lines.push(line), doing: () => 'reading the registry', heap: null, cpu: null })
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

  /* A late timer is wall time; the main thread's own time says how much of it was this host's code (the rest: a synchronous wait, or the machine). */
  test('a stall says how long the main thread itself ran in it', () => {
    let now = 0
    let cpu = 1_000
    const lines: string[] = []
    const stalls = new LoopStalls({ everyMs: 50, overMs: 100, quietMs: 0, now: () => now, log: (line) => lines.push(line), doing: () => 'x', heap: null, cpu: () => cpu })
    stalls.start()
    stalls.stop()
    now = 50
    cpu = 1_002
    stalls.tick()
    now = 50 + 50 + 300
    cpu = 1_002 + 340.4
    stalls.tick()
    expect(stalls.list().at(-1)!.ranMs).toBe(340)
    expect(lines.at(-1)).toBe('kehikko: the event loop was held for 300 ms at 400 ms (main thread ran 340 ms of it) — last doing: x')
    /* The process was not run, or waited: the loop was late and the main thread hardly ran. */
    now += 50 + 300
    cpu += 3
    stalls.tick()
    expect(lines.at(-1)).toBe('kehikko: the event loop was held for 300 ms at 750 ms (main thread ran 3 ms of it) — last doing: x')
  })

  test('the heap before and after a stall is in the line, and a heap that shrank is said as likely garbage collection', () => {
    let now = 0
    let heap = 250 * 1024 * 1024
    const lines: string[] = []
    const stalls = new LoopStalls({ everyMs: 50, overMs: 100, quietMs: 0, now: () => now, log: (line) => lines.push(line), doing: () => 'x', heap: () => heap })
    stalls.start()
    stalls.stop()
    now = 50
    stalls.tick()
    heap = 180 * 1024 * 1024
    now = 50 + 50 + 300
    stalls.tick()
    expect(stalls.list().at(-1)!.heapMb).toEqual({ before: 250, after: 180 })
    expect(lines.at(-1)).toEndWith('— last doing: x — heap 250 → 180 MB, shrank: likely garbage collection')
    heap = 200 * 1024 * 1024
    now += 50 + 300
    stalls.tick()
    expect(lines.at(-1)).toEndWith('— heap 180 → 200 MB')
  })

  test('between stalls the heap is read once a second, not at every tick; a stall reads it at once', () => {
    let now = 0
    let reads = 0
    let heap = 100 * 1024 * 1024
    const stalls = new LoopStalls({ everyMs: 50, overMs: 100, quietMs: 0, now: () => now, log: () => {}, heap: () => (reads++, heap), cpu: null })
    stalls.start()
    stalls.stop()
    expect(reads).toBe(1)
    /* Two seconds of quiet ticks: two readings, not forty. */
    for (let i = 0; i < 40; i++) {
      now += 50
      stalls.tick()
    }
    expect(reads).toBe(3)
    heap = 90 * 1024 * 1024
    now += 50 + 300
    stalls.tick()
    expect(reads).toBe(4)
    expect(stalls.list().at(-1)!.heapMb).toEqual({ before: 100, after: 90 })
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
    /* Held for 250 ms of this thread's own CPU, the clock `ranMs` reads, not of the wall: on a loaded machine
       250 ms of wall time can be far less CPU. The wall time it takes is at least as long. */
    const from = mainThreadCpuMs()
    while (mainThreadCpuMs() - from < 250) {
      /* Holding the loop on purpose. */
    }
    await Bun.sleep(40)
    stalls.stop()
    expect(stalls.worst).toBeGreaterThan(100)
    expect(lines.length).toBe(1)
    /* The block was this thread running: its own clock says so. */
    expect(stalls.list()[0]!.ranMs!).toBeGreaterThan(100)
  })

  /* An idle host wakes for nothing: a 50 ms timer that never stopped was most of an idle host's CPU (#548). */
  test('it listens only while work runs: it sleeps armedMs after the last work began, and work wakes it', () => {
    let now = 0
    const stalls = new LoopStalls({ everyMs: 50, armedMs: 1_000, now: () => now, log: () => {} }).start()
    try {
      expect(stalls.listening).toBe(true)
      now = 600
      stalls.wake()
      now = 1_500
      stalls.tick()
      expect(stalls.listening).toBe(true)
      now = 1_600
      stalls.tick()
      expect(stalls.listening).toBe(false)
      const heard = stalls.list().length
      now = 5_000
      stalls.wake()
      expect(stalls.listening).toBe(true)
      /* Woken after a sleep, the time asleep is not a stall. */
      now = 5_050
      stalls.tick()
      expect(stalls.list().length).toBe(heard)
    } finally {
      stalls.stop()
    }
    expect(stalls.listening).toBe(false)
    stalls.wake()
    expect(stalls.listening).toBe(false)
  })

  /* One quick request a minute was 100 ticks a minute: the timer ran 5 s after each began, whenever it was answered. */
  test('a request is listened for until it is answered and a second more; one never answered, until armedMs', () => {
    let now = 0
    const stalls = new LoopStalls({ everyMs: 50, armedMs: 5_000, now: () => now, log: () => {}, heap: null, cpu: null }).start()
    const asleepAt = (from: number): number => {
      for (now = from; stalls.listening; now += 50) stalls.tick()
      return now - 50
    }
    try {
      asleepAt(0)
      now = 10_000
      const quick = stalls.answering()
      now = 10_010
      quick()
      quick()
      expect(asleepAt(10_050)).toBe(11_050)
      /* A slow one: a stall while it waits is heard. */
      now = 20_000
      const slow = stalls.answering()
      now = 22_050
      stalls.tick()
      expect(stalls.list().at(-1)!.ms).toBe(2_000)
      now = 23_000
      stalls.tick()
      expect(stalls.listening).toBe(true)
      slow()
      expect(asleepAt(23_050)).toBe(24_000)
      now = 30_000
      stalls.answering()
      expect(asleepAt(30_050)).toBe(35_000)
    } finally {
      stalls.stop()
    }
  })

  /*
   * The watcher is put to sleep by moving its clock past `armedMs` and ticking it, not by waiting: `whenWorkStarts` is
   * the one hook for the whole process, and in a full run work left over from earlier files (a host still closing, a
   * timer of its own) is given reasons too and wakes it, so "asleep after a real wait" was a race the test lost on CI.
   * The block itself is real and measured on the real clock; the timer firing on its own is 'a real block of the loop is heard'.
   */
  test('work given a reason wakes the watcher it is wired to, which hears a block that work makes', () => {
    const lines: string[] = []
    let ahead = 0
    const stalls = new LoopStalls({ everyMs: 20, overMs: 100, armedMs: 60, now: () => performance.now() + ahead, doing: () => lastReason() ?? 'nothing', log: (line) => lines.push(line) }).start()
    whenWorkStarts(() => stalls.wake())
    try {
      /* Past `armedMs` (60), and short of a stall: late by 70 − 20 = 50 ms, under `overMs` (100). */
      ahead = 70
      stalls.tick()
      expect(lines).toEqual([])
      expect(stalls.listening).toBe(false)
      because('holding the loop on purpose', () => {
        const until = performance.now() + 250
        while (performance.now() < until) {
          /* Holding the loop on purpose. */
        }
      })
      expect(stalls.listening).toBe(true)
      /* The tick the woken timer would fire next, taken at once: a timer of other leftover work, run first, could give a reason of its own. */
      stalls.tick()
      expect(stalls.worst).toBeGreaterThan(100)
      expect(lines.length).toBe(1)
      expect(lines[0]).toContain('holding the loop on purpose')
    } finally {
      whenWorkStarts(null)
      stalls.stop()
    }
  })

  test('the server wakes the watcher for whoever waits, never for its own clocks', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    const fetchAt = source.indexOf('  async fetch(request: Request, srv')
    expect(fetchAt).toBeGreaterThan(-1)
    expect(source.slice(fetchAt, source.indexOf('\n    const at = Date.now()', fetchAt))).toContain('stalls.answering()')
    expect(source.slice(source.indexOf('  websocket: {'), source.indexOf('  async fetch(request: Request, srv'))).toContain('stalls.answering()')
    /* Not every reason: the host's own clocks give reasons too, and woke it most of every idle minute. */
    expect(source).not.toContain('whenWorkStarts(')
  })

  test('says the last reason given and the last step of the start', () => {
    because('the official module list', () => null)
    const timeline = new StartupTimeline(() => 5, () => {})
    timeline.mark('listening')
    expect(doingSaid(lastReason(), timeline.last())).toBe('“the official module list”, after the start step “listening”')
    expect(doingSaid(null, null)).toBe('nothing named')
  })

  test('a stall line names the work in flight, with its age, and work leaves the list when it settles', async () => {
    let finish: () => void = () => {}
    const flying = because('a module asks spaces.tree', () => new Promise<void>((done) => (finish = done)))
    expect(inFlight().map((one) => one.reason)).toContain('a module asks spaces.tree')
    finish()
    await flying
    expect(inFlight().map((one) => one.reason)).not.toContain('a module asks spaces.tree')
    expect(doingSaid('a module asks', null, [{ reason: 'a module asks spaces.tree', ms: 12_000 }])).toBe('“a module asks”, in flight: “a module asks spaces.tree” 12000 ms')
  })

  /* #548's per-reason CPU books read the process's CPU twice per piece of work and every second; the recorder's profile answers that on demand. */
  test('no always-on CPU books: work given a reason is not timed, and nothing reads the CPU on a timer', () => {
    const context = readFileSync(join(import.meta.dir, '..', 'server', 'base', 'trafficContext.ts'), 'utf8')
    expect(context).not.toContain('cpuUsage')
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(source).not.toMatch(/setInterval\([^)]*cpuUsage|cpuBooks/)
  })
})
