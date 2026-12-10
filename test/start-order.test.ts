import { describe, expect, test } from 'bun:test'

import { bootReadsNow, DEFER_FOR_MS, deferredMayRun } from '../server/modules/startOrder.ts'
import { NEXT_SAID, pageStep, StartupTimeline } from '../server/base/startupTimeline.ts'

const wanted = (needed: string[], warm: [string, number][] = []) => ({ needed: new Set(needed), warm: new Map(warm) })

describe('bootReadsNow: the open kehikko’s copies are read first, together', () => {
  test('every copy on the open kehikko is read at once, and nothing else meanwhile', () => {
    const held = ['a', 'b', 'c', 'd', 'e', 'f']
    expect(bootReadsNow(held, new Set(), wanted(['e', 'b', 'f']))).toEqual(['b', 'e', 'f'])
  })

  test('nothing else starts while one of the open kehikko’s copies is still being read', () => {
    expect(bootReadsNow(['a', 'b', 'c'], new Set(['b']), wanted(['b']))).toEqual([])
  })

  test('with none of them left, the rest go a few at a time: warm in its order first, then by id', () => {
    const held = ['z', 'y', 'w2', 'w1', 'x']
    expect(bootReadsNow(held, new Set(), wanted([], [['w1', 0], ['w2', 1]]), 3)).toEqual(['w1', 'w2', 'x'])
  })

  test('the few at a time counts the ones already being read', () => {
    const held = ['a', 'b', 'c', 'd', 'e']
    expect(bootReadsNow(held, new Set(['a', 'b']), wanted([]), 3)).toEqual(['c'])
    expect(bootReadsNow(held, new Set(['a', 'b', 'c']), wanted([]), 3)).toEqual([])
  })

  test('a kehikko opened while others are being read: its copies start at once, beside them', () => {
    expect(bootReadsNow(['a', 'b', 'c', 'd'], new Set(['a', 'b', 'c']), wanted(['d']), 3)).toEqual(['d'])
  })

  test('nothing held, nothing read', () => {
    expect(bootReadsNow([], new Set(), wanted(['a']))).toEqual([])
  })
})

describe('deferredMayRun: work that does not show the open kehikko waits for it', () => {
  test('not before the open kehikko is up', () => {
    expect(deferredMayRun(1_000, 0, null)).toBe(false)
  })
  test('once it is up', () => {
    expect(deferredMayRun(1_000, 0, 900)).toBe(true)
  })
  test('and at the latest after the deferral, with no kehikko up at all', () => {
    expect(deferredMayRun(DEFER_FOR_MS - 1, 0, null)).toBe(false)
    expect(deferredMayRun(DEFER_FOR_MS, 0, null)).toBe(true)
  })
})

describe('StartupTimeline', () => {
  test('a step is kept the first time it happens, and listed in order', () => {
    let now = 0
    let cpu = 0
    const lines: string[] = []
    const t = new StartupTimeline(() => now, (line) => lines.push(line), () => cpu)
    now = 50
    cpu = 31.6
    t.mark('listening')
    now = 10
    cpu = 8
    t.mark('server code loaded')
    now = 900
    t.mark('listening')
    expect(t.list()).toEqual([
      { step: 'server code loaded', at: 10, cpu: 8 },
      { step: 'listening', at: 50, cpu: 32 },
    ])
    /* A page's own step ran in the page: it carries no main-thread time of this host. */
    t.mark('page first paint', 400.4)
    expect(t.at('page first paint')).toBe(400)
    expect(t.list().at(-1)).toEqual({ step: 'page first paint', at: 400 })
  })

  test('the log says the main thread’s time at each step the host marked', () => {
    const lines: string[] = []
    const t = new StartupTimeline(() => 120, (line) => lines.push(line), () => 90)
    t.mark('listening')
    t.write('settled')
    expect(lines[0]).toContain('cpu    90 ms  listening')
  })

  test('written to the log once', () => {
    const lines: string[] = []
    const t = new StartupTimeline(() => 5, (line) => lines.push(line))
    t.mark('listening')
    t.write('settled')
    t.write('again')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('startup timeline (settled)')
    expect(lines[0]).toContain('listening')
  })

  test('what the start does next is said once per step, in order, until it listens', () => {
    const said: string[] = []
    const t = new StartupTimeline(() => 1, () => {}, () => 0, (line) => said.push(line))
    for (const step of ['server code loaded', 'database open', 'database open', 'git asked about the projects', 'projects adopted', 'projects moved to the tree', 'trees of spaces read', 'listening']) t.mark(step)
    expect(said).toEqual([
      'kehikot step: Opening the database.',
      'kehikot step: Asking git about each project.',
      'kehikot step: Bringing each project up to date.',
      'kehikot step: Reading the spaces of each project.',
      'kehikot step: Getting ready to answer.',
    ])
  })

  test('every step that says what comes next is marked by the server, in that order, before it listens', async () => {
    const server = await Bun.file(new URL('../server/server.ts', import.meta.url)).text()
    const at = (step: string) => server.indexOf(`startup.mark('${step}')`)
    const steps = [...Object.keys(NEXT_SAID), 'listening']
    for (const step of steps) expect(at(step)).toBeGreaterThan(-1)
    expect(steps.map(at)).toEqual(steps.map(at).toSorted((a, b) => a - b))
    for (const sentence of Object.values(NEXT_SAID)) expect(sentence).toMatch(/^[A-Z][^\n]{0,198}\.$/)
  })

  test('a page reports only its own steps', () => {
    expect(pageStep('page first paint')).toBe('page first paint')
    expect(pageStep('greeted kehikot.paper')).toBe('greeted kehikot.paper')
    expect(pageStep('listening')).toBeNull()
    expect(pageStep('greeted <b>')).toBeNull()
    expect(pageStep(3)).toBeNull()
  })
})
