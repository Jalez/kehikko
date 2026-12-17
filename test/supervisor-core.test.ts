import { describe, expect, test } from 'bun:test'

import type { Presence } from '../server/modules/discover.ts'
import { Nursery, type Runnable, type Started } from '../server/modules/launch.ts'
import {
  EXIT_BACKOFF_MS,
  EXIT_RESTARTS_MAX,
  ExitRestarts,
  GRACE_MS,
  STARTING_FOR_MS,
  THEIRS_TO_RESTART_MS,
  AWAY_ASKED_FOR_MS,
  AWAY_ASK_EVERY_MS,
  WATCH_EVERY_MS,
  WATCH_PUSHED_EVERY_MS,
} from '../server/modules/lifecycle.ts'
import { Idleness } from '../server/modules/idleness.ts'
import { HUNG_AFTER_MS, RECOVER_BACKOFF_MS, RECOVERY_INBOX_AFTER } from '../server/modules/recovery.ts'
import type { Waited } from '../server/modules/manifests.ts'
import type { Registration } from '../server/modules/registrations.ts'
import { Processes } from '../server/supervisor/processes.ts'
import { ModuleStates } from '../server/supervisor/state.ts'
import { whereItRuns } from '../server/supervisor/shared.ts'
import { Supervisor, type Seen, type SupervisorDeps } from '../server/supervisor/supervisor.ts'

/*
 * The module supervisor (`server/supervisor/supervisor.ts`) on an injected clock and timers: the
 * reaper, the starting window, the wait after an end and the window somebody else's module has to
 * come back. Nothing here creates a process, opens a connection or waits for real time; what the
 * whole host does with real modules is pinned from outside in `supervisor.test.ts`.
 */

const ID = 'kehikot.a'
const URL_A = 'http://127.0.0.1:7001'
const RUNNABLE = { id: ID, dir: '/m/a', script: '/m/a/run.sh', command: '/m/a/run.sh', url: URL_A, port: 7001 } as Runnable

function world(options: { keep?: boolean; overrides?: Partial<SupervisorDeps> } = {}) {
  let now = 1_000_000
  const timers: { at: number; fn: () => void }[] = []
  const said: string[] = []
  const wakes: unknown[] = []
  const waits: { within: number }[] = []
  const spawned: { exited: (code: number | null) => void; alive: boolean }[] = []
  /* What a sweep finds: the module answering or not. */
  let reached = false
  /* The connection taken and nothing answered in time: `reached`, `silent` and busy (`answersNow`). */
  let busy = false
  /* What the open pages want. */
  let needed = new Set<string>([ID])
  let back = false
  let seen: Promise<Seen> | null = null
  /* The modules a person's press of Start is in flight for (`Restarts.pressedStarts`). */
  const pressed = new Set<string>()

  const presence = (): Presence =>
    (busy ? { id: ID, name: 'A', at: URL_A, reached: true, condition: 'silent', busy: true } : { id: ID, name: 'A', at: URL_A, reached, condition: reached ? 'ready' : 'silent' }) as Presence
  const registration = { id: ID, url: URL_A, dir: '/m/a', ...(options.keep ? { keep: true } : {}) } as Registration
  const registered = new Map([[ID, registration]])
  const states = new ModuleStates(new ExitRestarts(() => now))
  /* A signal to a process of ours ends it, as a real stop does; its exit is not news (`halt`). */
  const nursery = new Nursery((pid) => {
    const one = spawned[Math.abs(pid) - 101]
    if (one) one.alive = false
  }, () => {})
  const after = (ms: number, fn: () => void) => void timers.push({ at: now + ms, fn })

  let supervisor: Supervisor
  const processes = new Processes({
    states,
    nursery,
    addresses: () => false,
    namedPorts: () => new Set(),
    startup: { mark: () => {} },
    manifests: { forget: () => {} },
    staleness: { fresh: () => {} },
    onEnded: (id, at, code) => void supervisor.ended(id, at, code),
    log: () => {},
    now: () => now,
    logFile: (id) => `/logs/${id}.log`,
    openRun: () => {},
    takesAnyPort: () => false,
    start: (run, exited) => {
      const one = { exited: exited!, alive: true }
      spawned.push(one)
      return { ok: true, command: run.command, child: { pid: 100 + spawned.length, alive: () => one.alive } } as Started
    },
  })
  const sweep = () => {
    seen = Promise.resolve({ presences: [presence()] })
    return seen
  }
  supervisor = new Supervisor({
    states,
    processes,
    nursery,
    registered,
    lastPresences: new Map(),
    manifests: {
      wait: (_registration: Registration, within: number) => {
        waits.push({ within })
        /* Gives up at `within`, as the real one does when nothing answers. */
        return new Promise<Waited>((resolve) => after(within, () => resolve({ up: false, presence: null, cancelled: false })))
      },
      forget: () => {},
      read: () => Promise.resolve(presence()),
      readAt: () => null,
      stampOf: () => null,
    } as unknown as SupervisorDeps['manifests'],
    idleness: new Idleness(),
    staleness: { forgetAllBut: () => {} },
    holds: {
      releases: { applying: () => false, forgetAllBut: () => {} },
      builds: { busy: () => false, forgetAllBut: () => {} },
      auto: { pending: () => false, moved: () => Promise.resolve(), forgetAllBut: () => {} },
    },
    boot: { holds: () => false, pump: () => {}, checkWhenUp: () => {}, runHeldChecks: () => {}, backfilled: () => true, backfill: () => {} },
    development: { owes: () => false },
    startup: { has: () => true, mark: () => {}, write: () => {} },
    wakes: { registryChanged: (view) => void wakes.push(view ?? null) },
    sweep,
    seen: () => seen,
    sweeping: () => null,
    pageView: () => Promise.resolve('page view'),
    going: () => false,
    wanted: () => ({ needed, warm: new Map() }),
    startable: () => ({ ok: true, run: RUNNABLE }),
    restarts: { pressedStarts: { has: (id: string) => pressed.has(id) }, startOnce: () => Promise.resolve(null) } as unknown as SupervisorDeps['restarts'],
    installedPlace: () => null,
    reconcileVersions: () => {},
    whileStopped: () => Promise.resolve(),
    spokenName: () => 'A',
    now: () => now,
    after,
    every: () => {},
    log: (line) => void said.push(line),
    logs: { file: (id) => `/logs/${id}.log`, tail: () => ['last line'], trim: () => {}, installing: () => false },
    answersAt: () => Promise.resolve(back),
    probe: () => Promise.resolve({ reached, stamp: null }),
    tethers: () => ({ sync: () => {} }),
    ...options.overrides,
  })

  /** Let every promise that can settle, settle. */
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise((wake) => setImmediate(wake))
  }
  /** Move the clock on by `ms`, running each timer that falls due, in order, and what it sets off. */
  const advance = async (ms: number) => {
    const until = now + ms
    for (;;) {
      timers.sort((a, b) => a.at - b.at)
      const next = timers[0]
      if (!next || next.at > until) break
      timers.shift()
      now = next.at
      next.fn()
      await settle()
    }
    now = until
    await settle()
  }
  /** The page reports what it sees: a sweep, and the decision from it. */
  const look = async () => {
    supervisor.govern((await sweep()).presences)
    await settle()
  }
  /** The process the host ran last ends. */
  const end = async (code: number | null = 0) => {
    const one = spawned.at(-1)!
    one.alive = false
    one.exited(code)
    await settle()
  }
  return {
    supervisor,
    states,
    nursery,
    spawned,
    said,
    wakes,
    waits,
    timers,
    advance,
    look,
    end,
    settle,
    now: () => now,
    setReached: (value: boolean) => void (reached = value),
    setBusy: (value: boolean) => void (busy = value),
    setNeeded: (ids: string[]) => void (needed = new Set(ids)),
    setBack: (value: boolean) => void (back = value),
    pressed,
  }
}

const STOPPED = `kehikko: stopped ${ID} — no open kehikko or project has had it for the grace period`

describe('the reaper', () => {
  test('stops a module of ours that nothing has needed for the grace period, and not before', async () => {
    const w = world()
    await w.look()
    expect(w.spawned).toHaveLength(1)
    w.setReached(true)
    await w.look()
    /* The kehikko closes: from now on nothing needs it. */
    w.setNeeded([])
    await w.advance(GRACE_MS - 1_000)
    await w.supervisor.tick()
    expect(w.said).not.toContain(STOPPED)
    expect(w.nursery.holds(ID)).toBe(true)
    await w.advance(1_000)
    await w.supervisor.tick()
    expect(w.said).toContain(STOPPED)
    expect(w.nursery.holds(ID)).toBe(false)
    expect(w.states.sleeping.get(ID)).toBe(w.now())
  })

  test('the grace period counts from when it was last needed, not from when it started', async () => {
    const w = world()
    await w.look()
    w.setReached(true)
    await w.look()
    /* Still on screen for a while after it started. */
    await w.advance(GRACE_MS)
    await w.supervisor.tick()
    w.setNeeded([])
    await w.advance(GRACE_MS / 2)
    await w.supervisor.tick()
    expect(w.said).not.toContain(STOPPED)
    await w.advance(GRACE_MS / 2)
    await w.supervisor.tick()
    expect(w.said).toContain(STOPPED)
  })

  test('never stops a module its registration keeps', async () => {
    const w = world({ keep: true })
    await w.look()
    w.setReached(true)
    await w.look()
    w.setNeeded([])
    await w.advance(GRACE_MS * 3)
    await w.supervisor.tick()
    expect(w.said).not.toContain(STOPPED)
    expect(w.nursery.holds(ID)).toBe(true)
  })

  /* #770: the standings are read a moment before the stop. A call that began in between keeps the module. */
  test('a call that arrived after the stop was decided keeps the module', async () => {
    const real = new Idleness()
    let calledSince = false
    const idleness = {
      noted: real.noted.bind(real),
      since: real.since.bind(real),
      forgetAllBut: real.forgetAllBut.bind(real),
      usedWithin: (id: string, grace: number, at?: number) => calledSince || real.usedWithin(id, grace, at),
    }
    const w = world({ overrides: { idleness: idleness as unknown as SupervisorDeps['idleness'] } })
    await w.look()
    w.setReached(true)
    await w.look()
    w.setNeeded([])
    await w.advance(GRACE_MS)
    calledSince = true
    await w.supervisor.tick()
    expect(w.said).not.toContain(STOPPED)
    expect(w.nursery.holds(ID)).toBe(true)
    calledSince = false
    await w.supervisor.tick()
    expect(w.said).toContain(STOPPED)
  })

  test('decides nothing before the first sweep', async () => {
    const w = world()
    await w.supervisor.tick()
    expect(w.spawned).toHaveLength(0)
    expect(w.said).toEqual([])
  })
})

describe("a person's press", () => {
  test('a module whose press of Start is in flight is not begun again by the loop', async () => {
    const w = world()
    w.pressed.add(ID)
    await w.look()
    await w.supervisor.tick()
    expect(w.spawned).toHaveLength(0)
    expect(w.said).toEqual([])
    /* The press is answered (and its start, here, came to nothing): the ordinary rule starts it. */
    w.pressed.delete(ID)
    await w.look()
    expect(w.spawned).toHaveLength(1)
  })
})

describe('the starting window', () => {
  test('a module the host started is starting until STARTING_FOR_MS, and the wait for it gives up then', async () => {
    const w = world()
    await w.look()
    expect(w.spawned).toHaveLength(1)
    expect(w.said[0]).toBe(`kehikko: started ${ID} at ${URL_A} — an open kehikko or project has it (pid 101)`)
    const starting = () => w.supervisor.standings([{ id: ID, reached: false, condition: 'silent' } as Presence], w.now())[0]!.starting
    expect(starting()).toBe(true)
    expect(w.waits).toEqual([{ within: STARTING_FOR_MS }])
    await w.advance(STARTING_FOR_MS - 1)
    expect(starting()).toBe(true)
    expect(w.wakes).toEqual([])
    await w.advance(1)
    expect(starting()).toBe(false)
    /* Given up on: decided again — it never answered, so it is hung and stopped to be started again
       (`recover`, the first wake) — and the pages told with the reading. */
    expect(w.wakes).toEqual([null, 'page view'])
    expect(w.states.failures.get(ID)?.line).toContain('never answered')
  })

  test('the wait says nothing for a run that was replaced meanwhile', async () => {
    const w = world()
    await w.look()
    w.states.runs.set(ID, -1)
    await w.advance(STARTING_FOR_MS)
    expect(w.wakes).toEqual([])
  })
})

describe('the wait after an end', () => {
  /** Started, answering, and running past `MIN_RUN_MS`. */
  async function running(w: ReturnType<typeof world>) {
    w.setReached(true)
    await w.look()
    await w.advance(60_000)
    w.setReached(false)
  }

  test('started again at once, then after the backoff, then calmer — never left for a press', async () => {
    const w = world()
    await w.look()
    await running(w)

    /* First end: started again at once. */
    await w.end()
    expect(w.said).toContain(`kehikko: ${ID} is no longer running — the process the host started ended`)
    expect(w.spawned).toHaveLength(2)

    /* Second end inside the window: held for the second wait. */
    await running(w)
    await w.end()
    expect(w.said).toContain(`kehikko: ${ID} is no longer running — started again in ${EXIT_BACKOFF_MS[1]! / 1000} s`)
    expect(w.spawned).toHaveLength(2)
    expect(w.states.heldAfterEnd(ID, w.now())).toBe(true)
    /* A look meanwhile does not start it either. */
    await w.look()
    expect(w.spawned).toHaveLength(2)
    await w.advance(EXIT_BACKOFF_MS[1]! - 1)
    expect(w.spawned).toHaveLength(2)
    const told = w.wakes.length
    await w.advance(1)
    /* The timer swept, decided and told the pages. */
    expect(w.spawned).toHaveLength(3)
    expect(w.wakes.length).toBeGreaterThan(told)

    /* Third end: the longest wait. */
    await running(w)
    await w.end()
    expect(w.spawned).toHaveLength(3)
    await w.advance(EXIT_BACKOFF_MS[2]!)
    expect(w.spawned).toHaveLength(4)

    /* One more than EXIT_RESTARTS_MAX: the container and the Inbox say so, and it is started again after the calmest wait. */
    await running(w)
    await w.end()
    const calm = EXIT_BACKOFF_MS.at(-1)!
    expect(w.said).toContain(`kehikko: ${ID} ended ${EXIT_RESTARTS_MAX + 1} times in a row — started again in ${calm / 1000} s`)
    expect(w.states.failures.get(ID)?.detail).toEqual(['last line'])
    expect(w.states.failures.get(ID)?.line).toContain('starts it again by itself at')
    expect(w.states.troubles.get(ID)?.times).toBe(EXIT_RESTARTS_MAX + 1)
    await w.look()
    expect(w.spawned).toHaveLength(4)
    await w.advance(calm - 1)
    expect(w.spawned).toHaveLength(4)
    await w.advance(100)
    expect(w.spawned).toHaveLength(5)
    /* It answers: the Inbox item goes. */
    w.setReached(true)
    await w.look()
    w.supervisor.told({ presences: [{ id: ID, name: 'A', at: URL_A, reached: true, condition: 'ready' } as Presence] })
    expect(w.states.troubles.has(ID)).toBe(false)
  })

  test('an end before it ever answered is a failed start: tried again later, calmer each time, never given up on', async () => {
    const w = world()
    await w.look()
    await w.end(1)
    expect(w.said).toContain(`kehikko: ${ID} stopped again (exit code 1) without answering — see /logs/${ID}.log; tried again in 1 s`)
    expect(w.states.failures.has(ID)).toBe(true)
    expect(w.states.starting.has(ID)).toBe(false)
    /* Not started by a look before its try is due. */
    await w.look()
    expect(w.spawned).toHaveLength(1)
    /* Each try later: 1 s, 5 s, 30 s, then every 5 minutes — and on. */
    for (const [i, wait] of RECOVER_BACKOFF_MS.concat(RECOVER_BACKOFF_MS.at(-1)!).entries()) {
      await w.advance(wait - 100)
      expect(w.spawned).toHaveLength(i + 1)
      await w.advance(200)
      expect(w.spawned).toHaveLength(i + 2)
      await w.end(1)
    }
    /* Said once in the Inbox from the third failure in a row. */
    expect(w.states.troubles.get(ID)?.times).toBeGreaterThanOrEqual(RECOVERY_INBOX_AFTER)
    /* The page sees when the next try is, over "start now". */
    const told = w.supervisor.told({ presences: [{ id: ID, name: 'A', at: URL_A, reached: false, condition: 'silent' } as Presence] })
    expect(told.presences[0]!.again).toBe(w.states.failures.get(ID)!.retryAt)
  })

  test('nothing is armed while nothing is down: the cost at rest is no timer', async () => {
    const w = world()
    await w.look()
    w.setReached(true)
    /* The start's own wait is the one timer in flight while it starts; once it answers, none is left. */
    await w.advance(STARTING_FOR_MS)
    await w.look()
    w.timers.length = 0
    await w.look()
    await w.supervisor.tick()
    expect(w.timers).toEqual([])
  })

  test('a failed module no kehikko needs is not tried, and nothing is armed after its try came due', async () => {
    const w = world()
    await w.look()
    await w.end(1)
    w.setNeeded([])
    await w.advance(60_000)
    expect(w.spawned).toHaveLength(1)
    expect(w.timers).toEqual([])
    /* Opened again: its try is due, so the next look starts it. */
    w.setNeeded([ID])
    await w.look()
    expect(w.spawned).toHaveLength(2)
  })
})

describe('a hung process of ours', () => {
  test('one that never answered is stopped once its start is over, and started again — no press', async () => {
    const w = world()
    await w.look()
    expect(w.spawned).toHaveLength(1)
    /* Alive, taking no answer: the start waits `STARTING_FOR_MS`, then the sweep finds it hung. */
    await w.advance(STARTING_FOR_MS + 50)
    expect(w.said.some((line) => line.startsWith(`kehikko: ${ID} was running but never answered — stopped it; started again in 1 s`))).toBe(true)
    expect(w.spawned[0]!.alive).toBe(false)
    expect(w.states.failures.get(ID)?.line).toContain('never answered')
    await w.advance(RECOVER_BACKOFF_MS[0]! + 100)
    expect(w.spawned).toHaveLength(2)
    /* It answers this time: back, and its tries begin again. */
    w.setReached(true)
    await w.look()
    w.supervisor.told({ presences: [{ id: ID, name: 'A', at: URL_A, reached: true, condition: 'ready' } as Presence] })
    expect(w.states.failures.has(ID)).toBe(false)
    expect(w.states.recovery.times(ID)).toBe(0)
  })

  test('one that answered and then went quiet (or busy) is looked at again after HUNG_AFTER_MS and restarted', async () => {
    const w = world()
    await w.look()
    w.setReached(true)
    await w.advance(STARTING_FOR_MS)
    await w.look()
    w.supervisor.told({ presences: [{ id: ID, name: 'A', at: URL_A, reached: true, condition: 'ready' } as Presence] })
    /* It hangs: the connection is taken and nothing answers (`busy`), as measured. */
    w.setBusy(true)
    await w.look()
    expect(w.spawned).toHaveLength(1)
    await w.advance(HUNG_AFTER_MS - 1_000)
    expect(w.spawned[0]!.alive).toBe(true)
    await w.advance(1_100)
    expect(w.spawned[0]!.alive).toBe(false)
    expect(w.said.some((line) => line.startsWith(`kehikko: ${ID} was running but stopped answering`))).toBe(true)
    w.setBusy(false)
    w.setReached(false)
    await w.advance(RECOVER_BACKOFF_MS[0]! + 100)
    expect(w.spawned).toHaveLength(2)
  })

  test('busy for less than HUNG_AFTER_MS is left alone', async () => {
    const w = world()
    await w.look()
    w.setReached(true)
    await w.advance(STARTING_FOR_MS)
    await w.look()
    w.setBusy(true)
    await w.look()
    await w.advance(HUNG_AFTER_MS / 2)
    w.setBusy(false)
    await w.advance(HUNG_AFTER_MS)
    expect(w.spawned).toHaveLength(1)
    expect(w.spawned[0]!.alive).toBe(true)
  })

  test('a module its owner keeps is never restarted for hanging', async () => {
    const kept = world({ keep: true })
    await kept.look()
    await kept.advance(STARTING_FOR_MS + HUNG_AFTER_MS + 5_000)
    expect(kept.spawned).toHaveLength(1)
    expect(kept.spawned[0]!.alive).toBe(true)
  })
})

describe("somebody else's module", () => {
  /** Answering, from a process this host did not start; then gone. */
  async function theirsWent(w: ReturnType<typeof world>) {
    w.setReached(true)
    await w.look()
    expect(w.states.answeredBy.get(ID)).toBe('theirs')
    w.setReached(false)
    await w.look()
  }

  test('is not started until THEIRS_TO_RESTART_MS has passed, then swept and started', async () => {
    const w = world()
    await theirsWent(w)
    expect(w.states.theirs.get(ID)).toBe(w.now())
    expect(w.spawned).toHaveLength(0)
    await w.advance(THEIRS_TO_RESTART_MS - 1_000)
    expect(w.states.theirs.has(ID)).toBe(true)
    expect(w.spawned).toHaveLength(0)
    await w.advance(1_000)
    expect(w.states.theirs.has(ID)).toBe(false)
    expect(w.spawned).toHaveLength(1)
    expect(w.wakes.length).toBeGreaterThan(0)
  })

  test('one the host may not start is found within AWAY_ASK_EVERY_MS of answering again, not at the next watch', async () => {
    const w = world({ overrides: { startable: () => ({ ok: false, why: 'no script' }) as never } })
    await theirsWent(w)
    await w.advance(THEIRS_TO_RESTART_MS + 5_000)
    expect(w.spawned).toHaveLength(0)
    const told = w.wakes.length
    await w.advance(AWAY_ASK_EVERY_MS * 3)
    /* Still away: nothing to tell. */
    expect(w.wakes).toHaveLength(told)
    w.setReached(true)
    await w.advance(AWAY_ASK_EVERY_MS)
    expect(w.said.at(-1)).toContain(`${ID} is answering again`)
    expect(w.wakes).toHaveLength(told + 1)
    /* Back: the asking ends at its next turn, with nothing more told. */
    await w.advance(AWAY_ASK_EVERY_MS)
    expect(w.wakes).toHaveLength(told + 1)
    expect(w.timers).toHaveLength(0)
  })

  test('one that stays away, or that nothing needs any more, is left to the watch', async () => {
    const away = world({ overrides: { startable: () => ({ ok: false, why: 'no script' }) as never } })
    await theirsWent(away)
    await away.advance(THEIRS_TO_RESTART_MS + AWAY_ASKED_FOR_MS + AWAY_ASK_EVERY_MS)
    expect(away.timers).toHaveLength(0)
    const left = world({ overrides: { startable: () => ({ ok: false, why: 'no script' }) as never } })
    await theirsWent(left)
    await left.advance(THEIRS_TO_RESTART_MS + 1_000)
    expect(left.timers).toHaveLength(1)
    left.setNeeded([])
    await left.advance(AWAY_ASK_EVERY_MS)
    expect(left.timers).toHaveLength(0)
  })

  test('a module of ours that was busy is told answering again when it answers, without a press', async () => {
    /* Last seen busy: it took the connection and did not answer its manifest in time. */
    const last = new Map<string, Presence>([[ID, { id: ID, name: 'A', at: URL_A, reached: true, condition: 'silent' } as Presence]])
    const w = world({ overrides: { lastPresences: last } })
    await w.look()
    w.setReached(true)
    await w.look()
    const told = w.wakes.length
    const standing = w.supervisor.standings([{ id: ID, name: 'A', at: URL_A, reached: true, condition: 'silent' } as Presence], w.now())
    await w.supervisor.watch(standing)
    expect(w.said).toContain(`kehikko: ${ID} is answering again — an open kehikko has it, so the host looked`)
    expect(w.wakes.length).toBeGreaterThan(told)
    expect(w.spawned).toHaveLength(1)
  })

  test('busy after answering: said as busy, never as a start that did not answer', async () => {
    const w = world()
    await w.look()
    w.setReached(true)
    await w.look()
    const busy = { id: ID, name: 'A', at: URL_A, reached: true, condition: 'silent', line: 'A is running but did not answer within 2.5 s. It is busy, not stopped.' } as Presence
    const said = w.supervisor.told({ presences: [busy] }).presences[0]!
    expect(said.line).toBe(busy.line)
    expect(said.line).not.toContain('has not answered')
  })

  test('back inside the window: let go, and not started', async () => {
    const w = world()
    await theirsWent(w)
    w.setBack(true)
    w.setReached(true)
    await w.advance(1_000)
    expect(w.states.theirs.has(ID)).toBe(false)
    expect(w.wakes).toEqual([null])
    await w.advance(THEIRS_TO_RESTART_MS)
    expect(w.spawned).toHaveLength(0)
  })
})

describe('the watch leaves a module be whose going is pushed', () => {
  /** A world whose module names a health door, counting every time that door is asked. */
  function counted(options: { live?: boolean; condition?: 'ready' | 'silent' } = {}) {
    const asked: string[] = []
    const last = new Map<string, Presence>([
      [ID, { id: ID, name: 'A', at: URL_A, reached: true, condition: options.condition ?? 'ready', module: { health: `${URL_A}/healthz` } } as unknown as Presence],
    ])
    const w = world({
      overrides: {
        lastPresences: last,
        probe: (url) => {
          asked.push(url)
          return Promise.resolve({ reached: true, stamp: null })
        },
        tethers: () => ({ sync: () => {}, live: () => options.live === true }),
      },
    })
    const round = async () => {
      const standing = w.supervisor.standings([{ id: ID, name: 'A', at: URL_A, reached: true, condition: 'ready' } as Presence], w.now())
      await w.supervisor.watch(standing)
    }
    return { w, asked, round }
  }

  test('a child of this host that answers: asked on the first round, then only every WATCH_PUSHED_EVERY_MS', async () => {
    const { w, asked, round } = counted()
    await w.look()
    w.setReached(true)
    await w.look()
    expect(w.nursery.holds(ID)).toBe(true)
    await round()
    expect(asked).toHaveLength(1)
    for (let at = WATCH_EVERY_MS; at < WATCH_PUSHED_EVERY_MS; at += WATCH_EVERY_MS) {
      await w.advance(WATCH_EVERY_MS)
      await round()
    }
    expect(asked).toHaveLength(1)
    await w.advance(WATCH_EVERY_MS)
    await round()
    expect(asked).toHaveLength(2)
  })

  test('somebody else’s module with a live tether is left be; without one it is asked every round', async () => {
    const tethered = counted({ live: true })
    await tethered.round()
    await tethered.w.advance(WATCH_EVERY_MS)
    await tethered.round()
    expect(tethered.w.nursery.holds(ID)).toBe(false)
    expect(tethered.asked).toHaveLength(1)

    const loose = counted({ live: false })
    await loose.round()
    await loose.w.advance(WATCH_EVERY_MS)
    await loose.round()
    expect(loose.asked).toHaveLength(2)
  })

  test('a module believed busy is asked every round, pushed or not', async () => {
    const { w, asked, round } = counted({ live: true, condition: 'silent' })
    await round()
    await w.advance(WATCH_EVERY_MS)
    await round()
    expect(asked).toHaveLength(2)
  })

  test('a tether’s drop asks at once, whatever the round', async () => {
    const { w, asked, round } = counted({ live: true })
    await round()
    const standing = w.supervisor.standings([{ id: ID, name: 'A', at: URL_A, reached: true, condition: 'ready' } as Presence], w.now())
    await w.supervisor.watch(standing, new Set([ID]))
    expect(asked).toHaveLength(2)
  })
})

describe('where a started module runs, as its start line says it', () => {
  test('a process by its own pid; a Worker by the module host’s, never "pid 0" before that host is up', () => {
    expect(whereItRuns({ pid: 101 })).toBe('pid 101')
    expect(whereItRuns({ pid: 5864, shared: true })).toBe('a Worker in the module host, pid 5864')
    /* The first Worker of a start: the module host has not booted, so its pid is not known yet. */
    expect(whereItRuns({ pid: 0, shared: true })).toBe('a Worker in the module host, which is starting')
  })
})
