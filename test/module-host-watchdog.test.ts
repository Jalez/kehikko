import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

import { openModuleHost, type ModuleHost } from '../server/moduleHost/supervisor.ts'
import { ranSince, roundAsks, SAMPLER } from '../server/moduleHost/watchdog.ts'
import { moduleHostToken, sampledFrom, watchFrom, WATCH_DEFAULTS, workerStats, type Event, type StartModule, type WorkerSample } from '../server/moduleHost/wire.ts'
import { connectModuleHost, moduleHostOver, type ModuleHostClient } from '../server/moduleHost/client.ts'
import { Nursery, type Runnable } from '../server/modules/launch.ts'
import { MODULE_HOST_ID, SharedRuntime, spawnModuleHost } from '../server/supervisor/shared.ts'

/*
 * The module host's watchdog (hybrid B, H4) and the module host dying under the host (H3), with
 * real Workers and a real module host process. A hung Worker and a leaking one are ended while
 * another keeps answering; a module host killed outright counts every module it held as exited.
 * Every process started here is stopped by its own pid.
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'moduleHost')
const FAULTY = join(FIXTURES, 'faulty.ts')
const MAIN = join(import.meta.dirname, '..', 'server', 'moduleHost', 'main.ts')
const TOKEN = moduleHostToken('a-launch-secret-for-tests-only')

let scratch = ''
beforeAll(() => {
  scratch = realpathSync(mkdtempSync('/tmp/kmw-'))
  mkdirSync(join(scratch, 'logs'))
})
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const opened: ModuleHost[] = []
const clients: ModuleHostClient[] = []
const pids: number[] = []
afterEach(async () => {
  for (const client of clients.splice(0)) client.close()
  for (const host of opened.splice(0)) {
    await host.stopAll(200)
    await host.close()
  }
  for (const pid of pids.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* Already gone. */
    }
  }
})

async function freePort(): Promise<number> {
  return await new Promise((done) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

async function until<T>(what: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 10000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const got = await what()
    if (got) return got
    if (Date.now() > end) throw new Error('timed out')
    await Bun.sleep(25)
  }
}

async function get(port: number, path: string, ms = 1000): Promise<number> {
  try {
    return (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(ms) })).status
  } catch {
    return 0
  }
}

async function faulty(id: string): Promise<StartModule> {
  return { id, entry: FAULTY, dir: FIXTURES, port: await freePort(), log: join(scratch, 'logs', `${id}.log`), env: {} }
}

const exitOf = (events: Event[], id: string) =>
  events.find((event): event is Extract<Event, { event: 'exit' }> => event.event === 'exit' && event.id === id)

describe('the watchdog', () => {
  test('its ceilings come from the env, and default to 512 MB, a beat every 10 s and two missed beats', () => {
    expect(watchFrom({})).toEqual(WATCH_DEFAULTS)
    expect(WATCH_DEFAULTS).toEqual({ everyMs: 10_000, heapBytes: 512 * 1024 * 1024, hungMs: 20_000, restMs: 60_000 })
    /* The worst case: a loop that blocks just after it answered is asked one beat later and ended two after that. */
    expect(WATCH_DEFAULTS.everyMs + WATCH_DEFAULTS.hungMs).toBeLessThanOrEqual(30_000)
    expect(watchFrom({ KEHIKOT_WORKER_HEAP_MB: '256', KEHIKOT_WORKER_HUNG_S: '5', KEHIKOT_WORKER_SAMPLE_S: '2' })).toEqual({ everyMs: 2_000, heapBytes: 256 * 1024 * 1024, hungMs: 5_000, restMs: 60_000 })
    expect(watchFrom({ KEHIKOT_WORKER_HEAP_MB: 'lots', KEHIKOT_WORKER_HUNG_S: '-1' })).toEqual(WATCH_DEFAULTS)
  })

  test('a hung Worker and a leaking one are ended with why, while another keeps answering', async () => {
    const host = await openModuleHost({ socket: join(scratch, 'run', 'w.sock'), token: TOKEN, watch: { everyMs: 200, heapBytes: 48 * 1024 * 1024, hungMs: 400 } })
    opened.push(host)
    const client = await connectModuleHost(host.socket!, TOKEN)
    clients.push(client)
    const events: Event[] = []
    client.on((event) => events.push(event))
    const [hung, leaky, calm] = await Promise.all([faulty('kehikot.hung'), faulty('kehikot.leaky'), faulty('kehikot.calm')])
    for (const one of [hung, leaky, calm]) await client.start(one)
    for (const one of [hung, leaky, calm]) await until(async () => (await get(one.port, '/')) === 200)
    /* Sampled while well: the numbers the Worker stats space will show. */
    await until(() => host.workers().every((one) => one.sample !== null))

    /* Watched while the others go: an idle, healthy Worker is never even suspected. */
    let calmSuspected = false
    const watching = setInterval(() => {
      if (host.workers().find((one) => one.id === calm.id)?.suspect) calmSuspected = true
    }, 20)
    const blockedAt = Date.now()
    expect(await get(hung.port, '/block')).toBe(200)
    expect(await get(leaky.port, '/leak')).toBe(200)

    await until(() => host.workers().find((one) => one.id === hung.id)?.suspect)
    const hungExit = await until(() => exitOf(events, hung.id))
    /* Scaled: within one beat plus two missed beats, and terminate()'s own time. */
    expect(Date.now() - blockedAt).toBeLessThan(200 + 400 + 200 + 2_000)
    const leakyExit = await until(() => exitOf(events, leaky.id))
    expect(hungExit.code).not.toBe(0)
    expect(hungExit.killed).toMatch(/event loop did not answer for \d+ s/)
    expect(leakyExit.code).not.toBe(0)
    expect(leakyExit.killed).toMatch(/heap reached \d+ MB, past its 48 MB ceiling/)
    expect(readFileSync(leaky.log, 'utf8')).toContain('the watchdog stopped it: its heap reached')

    expect(await get(calm.port, '/')).toBe(200)
    await Bun.sleep(1_000)
    clearInterval(watching)
    expect(calmSuspected).toBe(false)
    expect(exitOf(events, calm.id)).toBeUndefined()
    const states = await client.status()
    expect(states.find((one) => one.id === calm.id)).toMatchObject({ alive: true, killed: null })
    expect(states.find((one) => one.id === calm.id)!.sample!.heapBytes).toBeGreaterThan(0)
    expect(states.find((one) => one.id === hung.id)).toMatchObject({ alive: false, killed: hungExit.killed })
  }, 30000)
})

describe('a quiet module host', () => {
  /* Asking every Worker every 10 s, each collecting its garbage first, was ~500 wake-ups a minute of a module host nobody used. */
  test('asks its Workers only when the process has run, somebody reads their stats, or a minute has passed', () => {
    const at = { now: 100_000, everyMs: 10_000, restMs: 60_000, spentMs: 0, sampled: true, beatAt: 95_000, readAt: -Infinity }
    expect(roundAsks(at)).toBe(false)
    /* One Worker in a loop, however short a while: the round after asks, so it is still ended within 30 s. */
    expect(roundAsks({ ...at, spentMs: 10 })).toBe(true)
    expect(roundAsks({ ...at, sampled: false })).toBe(true)
    expect(roundAsks({ ...at, readAt: 85_000 })).toBe(true)
    expect(roundAsks({ ...at, readAt: 60_000 })).toBe(false)
    expect(roundAsks({ ...at, beatAt: 40_000 })).toBe(true)
  })

  test('leaves idle Workers asleep, and looks again at once when their stats are read', async () => {
    let beats = 0
    /* A process that uses no CPU, as far as the watchdog can tell. */
    const host = await openModuleHost({
      socket: join(scratch, 'run', 'q.sock'),
      token: TOKEN,
      watch: { everyMs: 100 },
      cpuMs: () => 0,
      now: () => {
        beats += 1
        return new Date()
      },
    })
    opened.push(host)
    const client = await connectModuleHost(host.socket!, TOKEN)
    clients.push(client)
    const one = await faulty('kehikot.asleep')
    await client.start(one)
    const first = await until(() => host.workers().find((each) => each.id === one.id)?.sample)
    const before = beats
    await Bun.sleep(1_000)
    expect(beats).toBe(before)
    await client.status()
    await until(() => host.workers().find((each) => each.id === one.id)!.sample !== first)
  }, 20_000)

  test('a Worker collects its garbage only when its thread has run since it last did', () => {
    expect(ranSince(100, 98)).toBe(false)
    expect(ranSince(105, 98)).toBe(true)
    expect(ranSince(100, null)).toBe(true)
    /* A runtime that cannot say a thread's CPU: every beat, as before. */
    expect(ranSince(null, null)).toBe(true)
    expect(SAMPLER).toContain('if (ranSince(now.cpu, collected)) {')
  })
})

describe('a beat (H5)', () => {
  test('says the Worker’s own thread CPU, how busy its loop was since the last beat, and its uptime', async () => {
    /* Every beat, as it lands: the module host stamps each one with its clock, so the clock it is given here
       is told of each beat and keeps the sample it stamped. Nothing is sampled by polling, so no beat is missed. */
    let host: ModuleHost | null = null
    const beats = new Map<string, WorkerSample[]>()
    const stamp = () => {
      queueMicrotask(() => {
        for (const one of host?.workers() ?? []) {
          const seen = beats.get(one.id) ?? []
          if (one.sample && seen.at(-1) !== one.sample) seen.push(one.sample)
          beats.set(one.id, seen)
        }
      })
      return new Date()
    }
    /* `restMs` under a round: every round beats, however quiet, so the idle Worker's beats are there to compare. */
    host = await openModuleHost({ socket: join(scratch, 'run', 'b.sock'), token: TOKEN, watch: { everyMs: 150, restMs: 1 }, now: stamp })
    opened.push(host)
    const client = await connectModuleHost(host.socket!, TOKEN)
    clients.push(client)
    const [busy, idle] = await Promise.all([faulty('kehikot.busy'), faulty('kehikot.idle')])
    for (const one of [busy, idle]) await client.start(one)
    for (const one of [busy, idle]) await until(async () => (await get(one.port, '/')) === 200)
    const said = (id: string) => beats.get(id) ?? []
    const before = await until(() => said(busy.id).at(-1))
    expect(before.cpuMs).not.toBeNull()

    /* The burn spends 300 ms of the thread's CPU however long that takes on this machine; its answer is the event. */
    expect(await get(busy.port, '/burn', 60_000)).toBe(200)
    /* The beat that covers the burn: its thread's CPU grew by the burn since the beat before it. */
    const [prior, after] = await until(() => {
      const all = said(busy.id)
      const at = all.findIndex((one, i) => i > 0 && one.cpuMs !== null && all[i - 1]!.cpuMs !== null && one.cpuMs - all[i - 1]!.cpuMs! >= 250)
      return at > 0 ? [all[at - 1]!, all[at]!] as const : null
    })
    expect(['loop', 'cpu']).toContain(after.eluFrom!)
    expect(after.uptimeS).toBeGreaterThan(prior.uptimeS)
    /* How busy its loop was since the last beat accounts for that CPU over the beat's own span (its uptime said
       when): a busy loop for most of an unloaded beat, and as much of a loaded one as the machine let it run. */
    const spanMs = (after.uptimeS - prior.uptimeS) * 1000
    const burnt = after.cpuMs! - prior.cpuMs!
    expect(after.elu!).toBeGreaterThan(0)
    expect(after.elu! * spanMs).toBeGreaterThanOrEqual(burnt * 0.9)
    /* Its own thread, not the process: the idle one beside it used next to nothing meanwhile. */
    const quiet = await until(() => said(idle.id).find((one) => one.at >= after.at))
    expect(quiet.cpuMs!).toBeLessThan(after.cpuMs! - 200)
    expect(quiet.elu!).toBeLessThan(0.2)
    expect(quiet.elu!).toBeLessThan(after.elu!)

    const stats = workerStats(await client.status(), 4242)
    expect(stats.map((one) => one.id).sort()).toEqual([busy.id, idle.id])
    expect(stats.find((one) => one.id === busy.id)).toMatchObject({ pid: 4242, cpuMs: expect.any(Number), uptimeS: expect.any(Number) })
  }, 120_000)

  test('what a beat said is read strictly, and a Worker not yet sampled or ended is no stat', () => {
    expect(sampledFrom({ heapBytes: 10, cpuMs: 5, elu: 1.4, eluFrom: 'cpu', uptimeS: 3 })).toEqual({ heapBytes: 10, cpuMs: 5, elu: 1, eluFrom: 'cpu', uptimeS: 3 })
    /* A beat from an older preload says its heap only. */
    expect(sampledFrom({ heapBytes: 10 })).toEqual({ heapBytes: 10, cpuMs: null, elu: null, eluFrom: null, uptimeS: 0 })
    expect(sampledFrom({ heapBytes: 'lots' })).toBeNull()
    expect(sampledFrom({ heapBytes: 1, elu: 0.5, eluFrom: 'guess' })!.eluFrom).toBeNull()
    const base = { startedAt: '', entry: '', dir: '', port: 0, listening: null, exitCode: null, exitedAt: null, leaving: null, suspect: false, killed: null }
    const sample = { heapBytes: 1, cpuMs: 2, elu: 0.1, eluFrom: 'loop' as const, uptimeS: 4, at: 'then', answeredMs: 1 }
    expect(workerStats([
      { ...base, id: 'kehikot.on', alive: true, sample },
      { ...base, id: 'kehikot.new', alive: true, sample: null },
      { ...base, id: 'kehikot.gone', alive: false, sample },
    ], 7)).toEqual([{ id: 'kehikot.on', pid: 7, heapBytes: 1, cpuMs: 2, elu: 0.1, eluFrom: 'loop', uptimeS: 4, at: 'then' }])
  })
})

describe('the module host under the host', () => {
  test('started lazily for the first shared module, it dies: every module it held counts as exited, and the next waits a backoff', async () => {
    const nursery = new Nursery()
    const said: string[] = []
    const runtime = new SharedRuntime({
      nursery,
      log: (line) => void said.push(line),
      command: { script: process.execPath, args: [MAIN] },
      spawn: (run, exited) => {
        const ran = spawnModuleHost({ ...run, env: { ...run.env, KEHIKOT_WORKER_SAMPLE_S: '0.2' }, log: join(scratch, 'logs', 'module-host.log') }, exited)
        if (ran.ok) pids.push(ran.child.pid)
        return ran
      },
    })
    const ended: [string, number | null][] = []
    const runOf = async (id: string): Promise<Runnable & { id: string; dir: string; port: number; log: string }> => {
      const port = await freePort()
      return { id, dir: FIXTURES, script: FAULTY, command: id, url: `http://127.0.0.1:${port}`, port, log: join(scratch, 'logs', `${id}.log`) }
    }
    const a = await runOf('kehikot.a')
    const b = await runOf('kehikot.b')
    expect(nursery.holds(MODULE_HOST_ID)).toBe(false)
    const ranA = runtime.start(a.id, a, FAULTY, (code) => void ended.push([a.id, code]))
    const ranB = runtime.start(b.id, b, FAULTY, (code) => void ended.push([b.id, code]))
    nursery.keep(a.id, { child: ranA.child!, at: 1, url: a.url })
    nursery.keep(b.id, { child: ranB.child!, at: 1, url: b.url })
    await until(async () => (await get(a.port!, '/')) === 200 && (await get(b.port!, '/')) === 200)
    expect(nursery.holds(MODULE_HOST_ID)).toBe(true)
    const first = nursery.pidOf(MODULE_HOST_ID)!
    expect([nursery.pidOf(a.id), nursery.shares(a.id)]).toEqual([first, true])
    expect((await runtime.status()).map((one) => one.id).sort()).toEqual([a.id, b.id])
    /* Each under the module host's pid, from its beat (sampled every 0.2 s here). */
    const stats = await until(async () => ((await runtime.stats()).length === 2 ? runtime.stats() : null))
    expect(stats.map((one) => [one.id, one.pid]).sort()).toEqual([[a.id, first], [b.id, first]])
    /* Without waiting, for traffic.read: what was last read, read again in the background once it is old. */
    const now = await until(() => (runtime.latest().length === 2 ? runtime.latest() : null))
    expect(now.map((one) => one.id).sort()).toEqual([a.id, b.id])

    /* One module's own exit is its own. */
    expect(await get(a.port!, '/exit')).toBe(200)
    await until(() => ended.some(([id]) => id === a.id))
    expect(ended).toEqual([[a.id, 7]])
    expect(nursery.holds(a.id)).toBe(false)
    expect(nursery.holds(b.id)).toBe(true)

    /* The module host killed outright: b counts as exited, with a failure's code. */
    process.kill(first, 'SIGKILL')
    await until(() => ended.some(([id]) => id === b.id))
    expect(ended).toContainEqual([b.id, 1])
    expect(nursery.holds(b.id)).toBe(false)
    expect(nursery.holds(MODULE_HOST_ID)).toBe(false)
    expect(said.some((line) => /module host ended.*1 module\(s\).*next one starts in 500 ms/.test(line))).toBe(true)

    /* Started again: a new module host, after the backoff, and b answers from it. */
    const asked = Date.now()
    const again = runtime.start(b.id, b, FAULTY, (code) => void ended.push([b.id, code]))
    nursery.keep(b.id, { child: again.child!, at: 2, url: b.url })
    await until(async () => (await get(b.port!, '/')) === 200)
    expect(Date.now() - asked).toBeGreaterThanOrEqual(400)
    const second = nursery.pidOf(MODULE_HOST_ID)!
    expect(second).not.toBe(first)

    /* Stopped through the module host: no signal to the shared process, which keeps running. */
    expect(nursery.stop(b.id)).toBe('stopped')
    /* faulty never answers kehikot.stop: terminated after the grace (TERM_GRACE_MS). */
    expect(await nursery.ended(b.id, 8_000)).toBe(true)
    expect(nursery.holds(MODULE_HOST_ID)).toBe(true)
    expect(await get(b.port!, '/', 300)).toBe(0)
  }, 40000)
})

describe('stopping the module host', () => {
  /* With two or more Workers holding a PTY, Bun 1.4.4 stops delivering SIGTERM to the process (compat
     audit), so the host never relies on it: `quit` over its stdin, then SIGKILL to the group. */
  function runtimeAt(name: string) {
    const nursery = new Nursery()
    const signals: [number, string][] = []
    const exits: (number | null)[] = []
    const runtime = new SharedRuntime({
      nursery,
      log: () => {},
      command: { script: process.execPath, args: [MAIN] },
      signal: (pid, sig) => {
        signals.push([pid, sig])
        process.kill(pid, sig)
      },
      spawn: (run, exited) => {
        const ran = spawnModuleHost({ ...run, log: join(scratch, 'logs', `${name}.log`) }, (code) => {
          exits.push(code)
          exited(code)
        })
        if (ran.ok) pids.push(ran.child.pid)
        return ran
      },
    })
    return { nursery, runtime, signals, exits }
  }

  async function oneIn(w: ReturnType<typeof runtimeAt>, id: string): Promise<number> {
    const port = await freePort()
    const run = { id, dir: FIXTURES, script: FAULTY, command: id, url: `http://127.0.0.1:${port}`, port, log: join(scratch, 'logs', `${id}.log`) }
    const ran = w.runtime.start(id, run, FAULTY, () => {})
    w.nursery.keep(id, { child: ran.child!, at: 1, url: run.url })
    await until(async () => (await get(port, '/')) === 200)
    return port
  }

  test('quit stops every Worker and exits 0, with no signal sent', async () => {
    const w = runtimeAt('q')
    const port = await oneIn(w, 'kehikot.q')
    expect(w.nursery.stop(MODULE_HOST_ID)).toBe('stopped')
    expect(await w.nursery.ended(MODULE_HOST_ID, 6_000)).toBe(true)
    expect(w.exits).toEqual([0])
    expect(w.signals).toEqual([])
    expect(await get(port, '/', 300)).toBe(0)
  }, 20000)

  test('a module host whose stdin closes (the host gone) stops its Workers and exits 0 by itself', async () => {
    const run = { id: MODULE_HOST_ID, dir: FIXTURES, script: process.execPath, args: [MAIN], port: null, url: '', command: 'module host', log: join(scratch, 'logs', 'alone.log') } as Runnable
    const exits: (number | null)[] = []
    const ran = spawnModuleHost(run, (code) => void exits.push(code))
    if (!ran.ok) throw new Error(ran.why)
    pids.push(ran.child.pid)
    const client = await moduleHostOver(ran.input, ran.output)
    const one = await faulty('kehikot.alone')
    await client.start(one)
    await until(async () => (await get(one.port, '/')) === 200)
    ran.output.end()
    await until(() => exits.length > 0, 8_000)
    expect(exits).toEqual([0])
    expect(await get(one.port, '/', 300)).toBe(0)
  }, 20000)

  test('a module host that does not quit is SIGKILLed with its group at the deadline', async () => {
    const w = runtimeAt('k')
    await oneIn(w, 'kehikot.k')
    const pid = w.nursery.pidOf(MODULE_HOST_ID)!
    /* Stopped, it cannot answer quit: as one whose SIGTERM never arrives. */
    process.kill(pid, 'SIGSTOP')
    const asked = Date.now()
    expect(w.nursery.stop(MODULE_HOST_ID)).toBe('stopped')
    expect(await w.nursery.ended(MODULE_HOST_ID, 8_000)).toBe(true)
    expect(Date.now() - asked).toBeGreaterThanOrEqual(4_500)
    expect(w.signals).toEqual([[-pid, 'SIGKILL']])
  }, 20000)
})
