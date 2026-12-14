import { describe, expect, test } from 'bun:test'

import type { BundleInfo } from 'kehikot-module-protocol/bundle'

import { leaving } from '../server/modules/leaving.ts'
import { Nursery, type Child, type Held, type Runnable, type Started } from '../server/modules/launch.ts'
import { Processes } from '../server/supervisor/processes.ts'
import { sharedEntry, sharedRuntimeOn, type Placement } from '../server/supervisor/shared.ts'
import { ModuleStates } from '../server/supervisor/state.ts'

/*
 * Where a module runs (hybrid B, H3) and the Nursery holding Workers (H2), with nothing started:
 * the placement rule, condition by condition; a Worker child stopped and seen alive through the
 * module host, never by a signal; and the switch off leaving every start a spawn.
 */

const BUNDLE = { format: 'kehikot.bundle', formatVersion: 1, id: 'kehikot.map', entry: 'serve.ts', runs: 'worker' } as BundleInfo
const official = (id: string) => id === 'kehikot.map'
const placed = (over: Partial<Placement> = {}, bundle: Partial<BundleInfo> | null = {}) =>
  sharedEntry('kehikot.map', '/installed/kehikot.map', { on: true, official, bundle: () => (bundle === null ? null : { ...BUNDLE, ...bundle }), ...over })

describe('sharedEntry: a module goes to the module host only when every condition holds', () => {
  test('all hold: its bundle entry, inside its folder', () => {
    expect(placed()).toBe('/installed/kehikot.map/serve.ts')
  })

  test('the switch off', () => {
    expect(placed({ on: false })).toBeNull()
  })

  test('no installed bundle in its folder (a checkout, or no bundle.json)', () => {
    expect(placed({}, null)).toBeNull()
    expect(placed({}, { format: 'something.else' as BundleInfo['format'] })).toBeNull()
    expect(sharedEntry('kehikot.map', undefined, { on: true, official, bundle: () => BUNDLE })).toBeNull()
  })

  test('a bundle that says process, or says nothing (built before 2.177.0)', () => {
    expect(placed({}, { runs: 'process' })).toBeNull()
    expect(placed({}, { runs: undefined })).toBeNull()
  })

  test('an id not on the official list', () => {
    expect(placed({ official: () => false })).toBeNull()
  })

  test('an entry that climbs out of its folder', () => {
    expect(placed({}, { entry: '../elsewhere/serve.ts' })).toBeNull()
  })
})

describe('KEHIKOT_SHARED_RUNTIME', () => {
  test('on by default (H6), and off only when said: the rollback', () => {
    expect(sharedRuntimeOn({})).toBe(true)
    expect(sharedRuntimeOn({ KEHIKOT_SHARED_RUNTIME: '' })).toBe(true)
    for (const on of ['1', 'on', 'true', ' ON ']) expect(sharedRuntimeOn({ KEHIKOT_SHARED_RUNTIME: on })).toBe(true)
    for (const off of ['off', '0', 'false', 'no', ' OFF ']) expect(sharedRuntimeOn({ KEHIKOT_SHARED_RUNTIME: off })).toBe(false)
  })
})

/** A Worker child as `SharedRuntime` makes one: the module host's pid, alive until its exit is said. */
function workerChild(pid = 4242) {
  const stops: number[] = []
  let alive = true
  const child: Child = { pid, shared: true, alive: () => alive, stop: (graceMs) => void stops.push(graceMs) }
  return { child, stops, exit: () => (alive = false) }
}

describe('the Nursery holds Workers', () => {
  test('stop asks the module host, never a signal; it is ended once the module host says its exit', async () => {
    const signals: [number, string][] = []
    const later: (() => void)[] = []
    const nursery = new Nursery((pid, sig) => void signals.push([pid, String(sig)]), (_ms, run) => void later.push(run))
    const worker = workerChild()
    nursery.keep('kehikot.map', { child: worker.child, at: 1, url: 'http://127.0.0.1:7010' })
    expect(nursery.stop('kehikot.map')).toBe('stopped')
    expect(worker.stops).toHaveLength(1)
    for (const run of later) run()
    expect(signals).toEqual([])
    expect(await nursery.ended('kehikot.map', 60)).toBe(false)
    worker.exit()
    expect(await nursery.ended('kehikot.map', 200)).toBe(true)
  })

  test('alive comes from the exit, not a pid: the module host still runs, the Worker is gone', () => {
    const nursery = new Nursery(() => {
      throw new Error('no signal')
    })
    const worker = workerChild(process.pid)
    nursery.keep('kehikot.map', { child: worker.child, at: 1, url: '' })
    expect(nursery.holds('kehikot.map')).toBe(true)
    worker.exit()
    expect(nursery.holds('kehikot.map')).toBe(false)
    expect(nursery.stop('kehikot.map')).toBe('not-ours')
  })

  test('pidOf is the module host\'s, marked shared; a process child is not', () => {
    const nursery = new Nursery()
    nursery.keep('kehikot.map', { child: workerChild(4242).child, at: 1, url: '' })
    nursery.keep('kehikot.other', { child: { pid: 5151, alive: () => true }, at: 1, url: '' })
    expect([nursery.pidOf('kehikot.map'), nursery.shares('kehikot.map')]).toEqual([4242, true])
    expect([nursery.pidOf('kehikot.other'), nursery.shares('kehikot.other')]).toEqual([5151, false])
    /* Between module hosts (one ended, the next not yet started) there is no pid to give. */
    nursery.keep('kehikot.next', { child: workerChild(0).child, at: 1, url: '' })
    expect(nursery.pidOf('kehikot.next')).toBeNull()
  })

  test('leaving stops a Worker through the module host and signals only processes', async () => {
    const signals: [number, string][] = []
    const worker = workerChild(4242)
    let processAlive = true
    const held: Held[] = [
      { child: worker.child, at: 1, url: '' },
      { child: { pid: 5151, alive: () => processAlive }, at: 1, url: '' },
    ]
    const left = leaving(held, 2_000, (pid, sig) => {
      signals.push([pid, sig])
      processAlive = false
    })
    expect(worker.stops).toEqual([1_500])
    worker.exit()
    await left
    expect(signals).toEqual([[-5151, 'SIGTERM']])
  })
})

const RUNNABLE = { id: 'kehikot.map', dir: '/installed/kehikot.map', script: '/installed/kehikot.map/run.sh', command: 'run.sh', url: 'http://127.0.0.1:7010', port: 7010 } as Runnable

function processes(shared?: { entry: string | null }) {
  const spawned: Runnable[] = []
  const workers: { run: Runnable; entry: string; exited: (code: number | null) => void }[] = []
  const ended: [string, number | null][] = []
  const states = new ModuleStates()
  const nursery = new Nursery(() => {}, () => {})
  const run = new Processes({
    states,
    nursery,
    addresses: () => false,
    namedPorts: () => new Set(),
    startup: { mark: () => {} },
    manifests: { forget: () => {} },
    staleness: { fresh: () => {} },
    onEnded: (id, _at, code) => void ended.push([id, code]),
    log: () => {},
    logFile: (id) => `/logs/${id}.log`,
    openRun: () => {},
    takesAnyPort: () => false,
    start: (one) => {
      spawned.push(one)
      return { ok: true, command: one.command, child: { pid: 77, alive: () => true } } as Started
    },
    ...(shared
      ? {
        shared: {
          entry: () => shared.entry,
          start: (_id, one, entry, exited) => {
            workers.push({ run: one, entry, exited })
            return { ok: true, command: one.command, child: workerChild().child } as Started
          },
        },
      }
      : {}),
  })
  return { run, nursery, spawned, workers, ended }
}

describe('Processes.run places a module', () => {
  test('the switch off: no shared runtime, every start is a spawn as before', () => {
    const w = processes()
    expect(w.run.run('kehikot.map', RUNNABLE).ok).toBe(true)
    expect(w.spawned.map((one) => one.script)).toEqual(['/installed/kehikot.map/run.sh'])
    expect(w.nursery.shares('kehikot.map')).toBe(false)
  })

  test('on, but the module is not placed: spawned', () => {
    const w = processes({ entry: null })
    w.run.run('kehikot.map', RUNNABLE)
    expect([w.spawned.length, w.workers.length]).toEqual([1, 0])
  })

  test('placed: a Worker with its log, held as shared, and its exit is the same news as a process\'s', () => {
    const w = processes({ entry: '/installed/kehikot.map/serve.ts' })
    w.run.run('kehikot.map', RUNNABLE)
    expect(w.spawned).toEqual([])
    expect(w.workers[0]!.entry).toBe('/installed/kehikot.map/serve.ts')
    expect(w.workers[0]!.run.log).toBe('/logs/kehikot.map.log')
    expect(w.nursery.shares('kehikot.map')).toBe(true)
    w.workers[0]!.exited(1)
    expect(w.ended).toEqual([['kehikot.map', 1]])
  })
})
