import { describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { Nursery, type Runnable, type Started } from '../server/modules/launch.ts'
import { registryDir, type Registration } from '../server/modules/registrations.ts'
import { ModuleStates } from '../server/supervisor/state.ts'
import { Restarts, type RestartDeps } from '../server/supervisor/restarts.ts'

/*
 * The restarts (`server/supervisor/restarts.ts`) with the processes faked: nothing here creates or
 * signals one. What a running host does with real ones is in `supervisor.test.ts`, the hung module
 * that has to be killed among them; here is what that is hard to bring to.
 */

const ID = 'kehikot.a'

/** A port nothing listens on, so a look at it is refused at once. */
function freePort(): number {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port ?? 0
  probe.stop(true)
  return port
}

function world() {
  const url = `http://127.0.0.1:${freePort()}`
  const calls: string[] = []
  /** What the next SIGTERM does to the child that is held: ends it, after a wait, or nothing. */
  const child = { alive: true, pid: 4242 }
  const states = new ModuleStates()
  const nursery = new Nursery((pid, signal) => void calls.push(`${signal} ${pid}`), () => {})
  const runnable = { id: ID, dir: '/m/a', script: '/m/a/run.sh', command: '/m/a/run.sh', url, port: Number(new URL(url).port) } as unknown as Runnable
  const registration = { id: ID, url, dir: '/m/a', file: '/r/a.json' } as Registration
  const deps = {
    states,
    nursery,
    processes: {
      halt: (id: string) => nursery.stop(id),
      run: (): Started => {
        calls.push(child.alive ? 'run beside' : 'run alone')
        return { ok: true, command: 'run.sh', child: { pid: 1, alive: () => false } } as Started
      },
    },
    registered: new Map([[ID, registration]]),
    manifests: { forget: () => {} },
    development: { owes: () => false, beforeStart: async () => null },
    releases: { waiting: () => null, apply: async () => null, pressed: async () => null },
    builds: { owes: () => false, stopped: async () => null },
    bundles: { settle: () => {}, rollback: () => false },
    restartEnv: { note: (id: string, reason: string) => void calls.push(`note ${id} ${reason}`) },
    wakes: { registryChanged: () => {} },
    addresses: () => false,
    startable: () => ({ ok: true, run: runnable }),
    installedPlace: () => null,
    spokenName: () => 'A',
    knownName: () => 'A',
    firstPort: () => null,
    tellRolledBack: () => {},
    sweepSince: async () => ({ presences: [] }),
    told: (view: { presences: [] }) => view,
  } as unknown as RestartDeps
  const hold = () => nursery.keep(ID, { child: { pid: child.pid, alive: () => child.alive }, at: 1, url })
  return { restarts: new Restarts(deps), states, nursery, calls, child, runnable, registration, hold, deps }
}

describe('a module that does not answer, and whose process is there', () => {
  test('is waited for: nothing runs until it has exited, and the start is told why', async () => {
    const w = world()
    w.hold()
    setTimeout(() => (w.child.alive = false), 400)
    const done = w.restarts.restart(ID, w.registration, w.runnable, 100, undefined, true)
    await Bun.sleep(250)
    expect(w.calls).toEqual(['SIGTERM -4242'])
    await done
    expect(w.calls).toEqual(['SIGTERM -4242', `note ${ID} module-restart`, 'run alone'])
  })

  test('one whose process never ends is refused, not started beside: and nothing is left in hand', async () => {
    const w = world()
    w.hold()
    w.nursery.ended = async () => false
    const done = await w.restarts.restart(ID, w.registration, w.runnable, 100, undefined, true)
    expect(done).toMatchObject({ ok: false, refused: true })
    expect((done as { why: string }).why).toContain('A was told to stop and its process has not ended, so it was not started again.')
    expect(w.calls).toEqual(['SIGTERM -4242'])
    expect(w.states.inHand.size).toBe(0)
    expect(w.states.working.size).toBe(0)
  })

  test('one that has none is started, and is told no reason', async () => {
    const w = world()
    w.child.alive = false
    await w.restarts.restart(ID, w.registration, w.runnable, 100, undefined, true)
    expect(w.calls).toEqual(['run alone'])
  })

  test('one Stop is still ending is waited for too', async () => {
    const w = world()
    w.hold()
    w.nursery.stop(ID)
    setTimeout(() => (w.child.alive = false), 300)
    await w.restarts.startOnce(ID, w.registration, w.runnable, 100)
    expect(w.calls).toEqual(['SIGTERM -4242', 'run alone'])
  })
})

describe('a start that did not answer, and whose process is there', () => {
  /** Every start is a process that never answers, and ends `after` a SIGTERM; `calls` says what was still there at each. */
  function unanswering() {
    const w = world()
    const living = new Set<number>()
    let pid = 0
    let running = 0
    const nursery = new Nursery(
      (p) => void setTimeout(() => living.delete(-p), 150),
      () => {},
    )
    w.deps.nursery = nursery
    w.deps.processes = {
      halt: (id: string) => nursery.stop(id),
      run: (): Started => {
        const beside = [...living].join(',')
        w.calls.push(beside ? `run beside ${beside}` : 'run alone')
        const mine = ++pid
        living.add(mine)
        running += 1
        nursery.keep(ID, { child: { pid: mine, alive: () => living.has(mine) }, at: running, url: w.runnable.url })
        return { ok: true, command: 'run.sh', child: { pid: mine, alive: () => living.has(mine) } } as Started
      },
    }
    return { ...w, restarts: new Restarts(w.deps) }
  }

  test('a swapped version: the one before is put back once the new one has exited', async () => {
    const w = unanswering()
    w.deps.bundles.rollback = () => true
    w.restarts.unsettled.set(ID, { to: 'v2', from: 'v1' } as never)
    await w.restarts.bringUpSettled(ID, w.runnable, 100)
    expect(w.calls).toEqual(['run alone', 'run alone'])
  })

  test('a move at its next start: the old place starts once what ran from the new one has exited', async () => {
    const w = unanswering()
    w.deps.development.owes = () => true
    w.deps.development.beforeStart = async () => ({ finish: async () => null }) as never
    await w.restarts.bringUpSettled(ID, w.runnable, 100)
    expect(w.calls).toEqual(['run alone', 'run alone'])
  })
})

test('a module set to run from another folder goes back once what ran from there has exited', async () => {
  /* Read from disk: the registry is the scratch one (`test/setup.ts`). */
  const id = 'kehikot.restarts-move'
  mkdirSync(registryDir(), { recursive: true })
  const file = join(registryDir(), `${id}.json`)
  const url = `http://127.0.0.1:${freePort()}`
  writeFileSync(file, JSON.stringify({ id, url, dir: '/m/old' }))
  try {
    const living = new Set<number>()
    const nursery = new Nursery((p) => void setTimeout(() => living.delete(-p), 150), () => {})
    const order: string[] = []
    const w = world()
    w.deps.nursery = nursery
    w.deps.startable = () => ({ ok: true, run: { ...w.runnable, url } }) as never
    w.deps.processes = {
      halt: (one: string) => nursery.stop(one),
      run: (): Started => {
        living.add(7)
        nursery.keep(id, { child: { pid: 7, alive: () => living.has(7) }, at: 1, url })
        /* It ends by itself just before the host's wait for an answer is over: never answering. */
        return { ok: true, command: 'run.sh', child: { pid: 7, alive: () => false } } as Started
      },
    }
    w.deps.wakes.registryChanged = () => void order.push(living.size ? 'changed, still there' : 'changed, gone')
    const moved = await new Restarts(w.deps).moveModule(id, '/m/new')
    expect(moved).toMatchObject({ ok: false, restored: true })
    /* Pointed at the new folder (nothing runs yet), put back, and done. */
    expect(order).toEqual(['changed, gone', 'changed, gone', 'changed, gone'])
  } finally {
    rmSync(file, { force: true })
  }
})
