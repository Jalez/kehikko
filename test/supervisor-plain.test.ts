import { afterEach, describe, expect, test } from 'bun:test'

import { Nursery, type Runnable, type Started } from '../server/modules/launch.ts'
import type { Registration } from '../server/modules/registrations.ts'
import { STARTED_OUTSIDE } from '../server/modules/restartModule.ts'
import { Processes, type ProcessDeps } from '../server/supervisor/processes.ts'
import { ModuleStates } from '../server/supervisor/state.ts'
import { Restarts, type RestartDeps } from '../server/supervisor/restarts.ts'

/*
 * A plain restart (`Restarts.restartPlain`): the installed version's process again, and nothing that
 * waits applied. Beside every case, what a person's Restart does with the same world, so a wait that
 * is here to be left alone is one that is really there. The processes are faked; the module's address
 * is a real server in this process.
 */

const ID = 'kehikot.a'
const servers: { stop(now?: boolean): unknown }[] = []
afterEach(() => {
  for (const one of servers.splice(0)) one.stop(true)
})

interface How {
  /** What answers at its address while it runs: itself, another program, or nothing. */
  answers?: 'itself' | 'another' | 'nothing'
  held?: boolean
  keep?: boolean
  waiting?: boolean
  build?: boolean
  move?: boolean
  /** Whether what is started answers. */
  comesUp?: boolean
}

function world(how: How = {}) {
  const { answers = 'itself', held = true, comesUp = true } = how
  const calls: string[] = []
  const serve = (port: number) => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port,
      fetch: () =>
        answers === 'another'
          ? new Response('something else')
          : Response.json({ kind: 'kehikot.module', protocol: 2, id: ID, name: 'A', version: '1.0.0', entry: '/app', modes: [{ id: 'main', label: 'Main' }], partless: 'A module for a test.', health: '/healthz' }),
    })
    servers.push(server)
    return server
  }
  let server: ReturnType<typeof serve> | null = serve(0)
  const port = server.port!
  const url = `http://127.0.0.1:${port}`
  if (answers === 'nothing') {
    server.stop(true)
    server = null
  }
  const child = { alive: held }
  const states = new ModuleStates()
  const nursery = new Nursery((pid, signal) => {
    calls.push(`${signal} ${pid}`)
    child.alive = false
    server?.stop(true)
  }, () => {})
  if (held) nursery.keep(ID, { child: { pid: 4242, alive: () => child.alive }, at: 1, url })
  const runnable = { id: ID, dir: '/m/a', script: '/m/a/run.sh', command: '/m/a/run.sh', url, port } as Runnable
  const registration = { id: ID, url, dir: '/m/a', file: '/r/a.json', ...(how.keep ? { keep: true } : {}) } as Registration
  const deps = {
    states,
    nursery,
    processes: {
      halt: (id: string) => nursery.stop(id),
      run: (_id: string, run: Runnable, more: { samePort?: boolean } = {}): Started => {
        calls.push(`run ${run.dir} ${run.port === port ? 'its port' : 'another port'}${more.samePort ? ', the same' : ''}`)
        if (comesUp) serve(run.port!)
        return { ok: true, command: 'run.sh', child: { pid: 1, alive: () => comesUp } } as Started
      },
    },
    registered: new Map([[ID, registration]]),
    manifests: { forget: () => {} },
    development: {
      owes: () => how.move === true,
      beforeStart: async () => {
        calls.push('move')
        return null
      },
    },
    releases: { waiting: () => (how.waiting ? 'v2' : null), apply: async () => void calls.push('apply'), pressed: async () => null },
    builds: { owes: () => how.build === true, stopped: async () => void calls.push('build') },
    bundles: { settle: () => void calls.push('settle'), rollback: () => void calls.push('rollback') },
    restartEnv: { note: (id: string, reason: string) => void calls.push(`note ${id} ${reason}`) },
    wakes: { registryChanged: () => {} },
    addresses: () => false,
    startable: () => ({ ok: true, run: runnable }),
    installedPlace: () => ({ id: ID, name: 'A', dir: '/m/a' }),
    spokenName: () => 'A',
    knownName: () => 'A',
    firstPort: () => null,
    tellRolledBack: () => {},
    sweepSince: async () => ({ presences: [] }),
    told: (view: { presences: [] }) => view,
  } as unknown as RestartDeps
  const restarts = new Restarts(deps)
  return {
    restarts,
    states,
    calls,
    plain: () => restarts.restartPlain(ID, registration, runnable, 1000),
    pressed: () => restarts.restart(ID, registration, runnable, 1000, undefined, true),
  }
}

const RAN = ['SIGTERM -4242', `note ${ID} module-restart`]

describe('a plain restart', () => {
  test('stops the process, starts the installed one at its own port, and says it answers', async () => {
    const w = world()
    expect(await w.plain()).toMatchObject({ ok: true, answered: true })
    expect(w.calls).toEqual([...RAN, 'run /m/a its port, the same'])
    expect(w.states.inHand.size).toBe(0)
    expect(w.states.working.size).toBe(0)
  })

  test('a waiting release, a build put off and an owed move all go on waiting; a person’s press takes them', async () => {
    const all = { waiting: true, build: true, move: true }
    const agent = world(all)
    expect(await agent.plain()).toMatchObject({ ok: true, answered: true })
    expect(agent.calls).toEqual([...RAN, 'run /m/a its port, the same'])

    const release = world(all)
    expect(await release.pressed()).toMatchObject({ ok: true, answered: true })
    expect(release.calls).toEqual([...RAN, 'apply', 'move', 'run /m/a its port'])
    const build = world({ build: true })
    await build.pressed()
    expect(build.calls).toEqual([...RAN, 'build', 'run /m/a its port'])
  })

  test('one that does not answer is left as it is: nothing is put back, started again or settled', async () => {
    const w = world({ comesUp: false, waiting: true })
    expect(await w.plain()).toMatchObject({ ok: false })
    expect(w.calls).toEqual([...RAN, 'run /m/a its port, the same'])
    expect(w.states.failures.has(ID)).toBe(true)
  })

  test('one that is not running is started, and told no reason', async () => {
    const w = world({ answers: 'nothing', held: false })
    expect(await w.plain()).toMatchObject({ ok: true, answered: true })
    expect(w.calls).toEqual(['run /m/a its port, the same'])
  })
})

describe('a plain restart refuses, and stops nothing', () => {
  test('a module set to keep running, answering or not', async () => {
    for (const answers of ['itself', 'nothing'] as const) {
      const w = world({ keep: true, answers })
      expect(await w.plain()).toMatchObject({ ok: false, refused: true, kept: true })
      expect(w.calls).toEqual([])
    }
  })

  test('a version put in place while it was not running, until the person has started it', async () => {
    const w = world({ answers: 'nothing', held: false })
    w.restarts.unsettled.set(ID, { to: 'v2', from: 'v1' } as never)
    const done = await w.plain()
    expect(done).toMatchObject({ ok: false, refused: true })
    expect((done as { why: string }).why).toContain('only the person starts it')
    expect(w.calls).toEqual([])
    expect(w.restarts.unsettled.has(ID)).toBe(true)
    /* A person's press starts it, and its first start settles it. */
    await w.pressed()
    expect(w.calls).toEqual(['run /m/a its port', 'settle'])
  })

  test('a program this host did not start', async () => {
    const w = world({ held: false })
    expect(await w.plain()).toEqual({ ok: false, refused: true, why: STARTED_OUTSIDE, external: true })
    expect(w.calls).toEqual([])
  })

  test('another program at its address: it is not moved off to a new port', async () => {
    const w = world({ answers: 'another' })
    const done = await w.plain()
    expect(done).toMatchObject({ ok: false, refused: true })
    expect((done as { why: string }).why).toContain('Another program answers at')
    expect(w.calls).toEqual([])
  })
})

test('a module that takes any port is handed its own again in a plain restart, and a new one otherwise', () => {
  const handed: (number | null)[] = []
  const processes = new Processes({
    states: new ModuleStates(),
    nursery: new Nursery(() => {}, () => {}),
    addresses: () => true,
    namedPorts: () => new Set([7001]),
    startup: { mark: () => {} },
    manifests: { forget: () => {} },
    staleness: { fresh: () => {} },
    onEnded: () => {},
    log: () => {},
    logFile: () => '/logs/a.log',
    openRun: () => {},
    takesAnyPort: () => true,
    start: (run) => {
      handed.push(run.port)
      return { ok: true, command: run.command, child: { pid: 1, alive: () => true }, token: 'f'.repeat(32) } as Started
    },
  } as ProcessDeps)
  const run = { id: ID, dir: '/m/a', script: '/m/a/run.sh', command: 'run.sh', url: 'http://127.0.0.1:7001', port: 7001 } as Runnable
  const plain = processes.run(ID, run, { samePort: true })
  /* Where it went is still its registration's to say. */
  expect(plain.anyPort).toBe(true)
  processes.run(ID, run)
  expect(handed[0]).toBe(7001)
  expect(handed[1]).not.toBe(7001)
})
