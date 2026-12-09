import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { CpuBooks, LOG_SHARE, UNNAMED, WINDOW_MS, cpuLine } from '../server/base/cpuAccounting.ts'
import { doingSaid } from '../server/base/loopStalls.ts'

/** A fake process: CPU moves only when a test spends it. */
function fake() {
  const clock = { cpu: 0, now: 1_000_000 }
  const lines: string[] = []
  const books = new CpuBooks({ cpu: () => clock.cpu, now: () => clock.now, log: (line) => lines.push(line) })
  const spend = (us: number) => void (clock.cpu += us)
  return { clock, lines, books, spend }
}

describe('the CPU books (#548)', () => {
  test('the synchronous part is booked under its reason, and an inner reason is taken out of the outer', () => {
    const { books, spend } = fake()
    books.run('outer', () => {
      spend(3000)
      books.run('inner', () => spend(5000))
      spend(2000)
    })
    const top = books.reading().now.top
    expect(top.find((one) => one.reason === 'inner')?.ms).toBe(5)
    expect(top.find((one) => one.reason === 'outer')?.ms).toBe(5)
  })

  test('what the slices did not account for is shared among the work in flight, else filed as unnamed', async () => {
    const { books, spend } = fake()
    let finish: () => void = () => {}
    const flying = books.run('a module asks steps.status', () => new Promise<void>((done) => (finish = done)))
    spend(10_000)
    books.sample()
    expect(books.reading().now.top[0]).toEqual({ reason: 'a module asks steps.status', ms: 10, share: 1 })
    expect(books.inFlight().map((one) => one.reason)).toEqual(['a module asks steps.status'])
    finish()
    await flying
    books.sample()
    spend(4000)
    books.sample()
    expect(books.reading().now.top.find((one) => one.reason === UNNAMED)?.ms).toBe(4)
    expect(books.inFlight()).toEqual([])
  })

  test('a window over a fifth of a core is said once in the log with its top reasons; a quiet one is not', () => {
    const { books, spend, clock, lines } = fake()
    for (let s = 0; s < WINDOW_MS / 1000; s += 1) {
      books.run('spaces: the tree', () => spend(300_000))
      clock.now += 1000
      books.sample()
    }
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('30% of a core')
    expect(lines[0]).toContain('spaces: the tree 100%')
    expect(books.reading().previous?.core).toBeGreaterThan(LOG_SHARE)
    for (let s = 0; s < WINDOW_MS / 1000; s += 1) {
      books.run('quiet', () => spend(1000))
      clock.now += 1000
      books.sample()
    }
    expect(lines).toHaveLength(1)
  })

  test('the line names the reasons, never anything else', () => {
    expect(cpuLine({ from: 0, ms: WINDOW_MS, cpuMs: 300_000, core: 0.5, top: [{ reason: 'a module asks messages.read', ms: 200_000, share: 0.667 }] })).toBe(
      'kehikko: used 50% of a core over 10 min (300.0 CPU s) — most for: a module asks messages.read 67% (200.0 s)',
    )
  })

  test('a stall line names the work in flight, with its age', () => {
    expect(doingSaid('a module asks', null, [{ reason: 'a module asks spaces.tree', ms: 12_000 }])).toBe('“a module asks”, in flight: “a module asks spaces.tree” 12000 ms')
    expect(doingSaid(null, null)).toBe('nothing named')
  })

  test('every reason given is booked, /host/call by its method, and the reading answers only the page', () => {
    const context = readFileSync(join(import.meta.dir, '..', 'server', 'base', 'trafficContext.ts'), 'utf8')
    expect(context).toContain('cpuBooks.run(said, run)')
    const call = readFileSync(join(import.meta.dir, '..', 'server', 'answers', 'callRoutes.ts'), 'utf8')
    expect(call).toContain('because(`a module asks ${body.method}`')
    const logs = readFileSync(join(import.meta.dir, '..', 'server', 'page', 'logRoutes.ts'), 'utf8')
    const route = logs.slice(logs.indexOf('    cpu: (request) => {'))
    expect(route.slice(0, 300)).toContain('fromThePage(request, deps.origins)')
  })
})
