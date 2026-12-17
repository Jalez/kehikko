import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { JobSteps, SLOTS } from '../server/base/jobSteps.ts'
import { logFile } from '../server/base/moduleLog.ts'
import type { Presence } from '../server/modules/discover.ts'
import type { Runnable } from '../server/modules/launch.ts'
import type { Registration } from '../server/modules/registrations.ts'
import type { Checkout, Place, PlaceBundles, Swapped } from '../server/modules/updatePlaces.ts'
import type { UpdateStep } from '../server/modules/updateRoutes.ts'
import { moduleUpdates, type ModuleUpdateDeps } from '../server/supervisor/moduleUpdate.ts'
import type { Came, Halted } from '../server/supervisor/restarts.ts'
import { ModuleStates } from '../server/supervisor/state.ts'

/**
 * A module's update (`server/supervisor/moduleUpdate.ts`), in the cases a running host is hard to
 * bring to: a version swapped in as a ready-built bundle, a wait that ran out, what throws, and what
 * is done while a module is stopped. Real checkouts, and everything else handed in. From a press to
 * its last line on a running host: `module-update-host.test.ts`.
 */

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-module-update-unit-')))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

const ID = 'kehikot.a'
const said: string[] = []
const logged = spyOn(console, 'log').mockImplementation((line: string) => void said.push(line))
afterAll(() => logged.mockRestore())
afterEach(() => void said.splice(0))

const git = (cwd: string, ...args: string[]) => {
  const run = Bun.spawnSync(['git', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' },
  })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

/** A port nothing listens on: nothing here answers, and nothing has to. */
const closed = (() => {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
  const port = probe.port
  probe.stop(true)
  return `http://127.0.0.1:${port}`
})()

/** A checkout one commit behind its branch: the commit it has not is of what its server runs, `run.sh`. */
const TEMPLATE = join(ROOT, 'template')
{
  const origin = join(ROOT, 'origin')
  mkdirSync(origin)
  git(origin, 'init', '-q', '-b', 'main')
  writeFileSync(join(origin, 'run.sh'), 'one\n')
  git(origin, 'add', '-A')
  git(origin, 'commit', '-q', '-m', 'one')
  git(ROOT, 'clone', '-q', origin, TEMPLATE)
  writeFileSync(join(origin, 'run.sh'), 'two\n')
  git(origin, 'commit', '-q', '-am', 'two')
  git(TEMPLATE, 'fetch', '-q')
}

let made = 0
/** Such a checkout, and everything the update is handed. */
function world(over: Partial<ModuleUpdateDeps> = {}) {
  const root = join(ROOT, String((made += 1)))
  mkdirSync(root)
  const dir = join(root, 'copy')
  cpSync(TEMPLATE, dir, { recursive: true })
  const older = git(dir, 'rev-parse', 'HEAD')

  /** Everything done, in order. */
  const did: string[] = []
  const states = new ModuleStates()
  const registration: Registration = { id: ID, url: closed, dir, file: join(root, 'a.json') }
  const registered = new Map([[ID, registration]])
  const runnable: Runnable = { id: ID, dir, script: join(dir, 'run.sh'), command: 'run.sh', url: closed, port: 1 }
  const place: Place = { id: ID, name: 'A', dir }
  const progress = new Map<string, UpdateStep>()
  const unsettled: ModuleUpdateDeps['restarts']['unsettled'] = new Map()
  const judged: [string, string | null | undefined][] = []
  const control = {
    holds: true,
    halted: { ok: true, was: 'running' } as Halted,
    came: { ok: true, answered: true, detail: [], presence: null, waited: 1000, installing: false } as Came,
    during: (_onInstalling?: () => void, _onStarted?: () => void): void | Promise<void> => {},
    waiting: null as string | null,
    owes: false,
    pending: false,
    mayRestart: true,
    applying: false,
    installed: true,
    stop: (): Promise<void> => Promise.resolve(),
    seen: null as Promise<{ presences: Presence[] }> | null,
    reads: {} as Presence,
  }
  const rolled: unknown[][] = []
  const jobSteps = new JobSteps()
  const updates = moduleUpdates({
    states,
    nursery: { holds: () => control.holds },
    registered,
    manifests: {
      read: async (one, options) => {
        did.push(`read ${one.id} ${JSON.stringify(options)}`)
        return control.reads
      },
    } as ModuleUpdateDeps['manifests'],
    staleness: { judged: (id, verdict) => void judged.push([id, verdict]), leftBehind: (id, why) => void did.push(`left ${id}: ${why}`) },
    restarts: {
      haltForRestart: async () => {
        did.push(`halt working=${states.working.get(ID) ?? '-'} inHand=${states.inHand.has(ID)}`)
        return control.halted
      },
      bringUpSettled: async (id, _run, _within, onInstalling, onStarted) => {
        did.push(`start ${id}`)
        await control.during(onInstalling, onStarted)
        return control.came
      },
      rollBack: async (...args) => {
        rolled.push(args)
        did.push('roll back')
        return { ran: 'failed', why: 'put back', detail: ['said'] }
      },
      settleSwap: (id) => void did.push(`settle ${id}`),
      unsettled,
    },
    restartEnv: { note: (id, reason) => void did.push(`note ${id} ${reason}`) },
    jobSteps,
    progress,
    sweeper: {
      get seen() {
        return control.seen
      },
    },
    wakes: { registryChanged: () => void did.push('wake'), updatesChanged: () => void did.push('updates') },
    auto: { pending: () => control.pending, landed: (id, name, from, to) => void did.push(`landed ${id} ${name} ${from} ${to}`), mayRestart: async () => control.mayRestart },
    releases: {
      waiting: () => control.waiting,
      applying: () => control.applying,
      hold: (_id: string, _target: string) => void did.push("hold"),
      apply: async (one) => {
        did.push(`apply ${one.id}`)
        return true
      },
    },
    builds: {
      owes: () => control.owes,
      stopped: async (copy) => {
        did.push(`build ${JSON.stringify(copy)}`)
        await control.stop()
        return { kind: 'current', commit: 'x' }
      },
    } as ModuleUpdateDeps['builds'],
    sweep: async () => {
      did.push('sweep')
      return { presences: [] }
    },
    govern: () => void did.push('govern'),
    neededNow: () => new Set<string>(),
    registrationOf: async () => registration,
    startable: () => ({ ok: true, run: runnable }),
    installedPlace: () => (control.installed ? place : null),
    readyBuilt: () => false,
    ...over,
  })

  const phases: string[] = []
  const press = async () => (await updates.updateModule(place, new AbortController().signal, (now) => void phases.push(now))) as any
  const job = () => {
    const one = jobSteps.said()[ID]!
    return { step: one.step, steps: one.steps.map((each) => each.step), failed: one.failed }
  }

  /** Make the copy one that runs releases, at `v1.0.0` with `v1.1.0` to move to as a ready-built bundle. */
  function bundled(release: Partial<NonNullable<Checkout['release']>> = {}): Swapped {
    const swapped: Swapped = { id: ID, to: 'v1.1.0', previous: { dir: join(root, 'previous'), bundle: 'v1.0.0' } }
    place.releases = {
      overlay: async (_place, checkout) => ({
        ...checkout,
        blocked: null,
        release: { follows: 'release', installed: 'v1.0.0', newest: 'v1.1.0', target: 'v1.1.0', notes: [], needsNewer: null, repo: null, error: null, ...release },
      }),
      settle: async () => ({ ok: true, tag: null }),
    }
    place.bundles = {
      sourceOf: () => ({ id: ID, repo: 'x/y' }),
      stage: async () => {
        did.push('stage')
        return { ok: true, dir: join(root, 'staged'), bytes: 7 }
      },
      swap: () => {
        did.push('swap')
        return swapped
      },
      sweepIncoming: () => {},
      quietUntil: () => null,
    } as unknown as PlaceBundles
    return swapped
  }
  return { updates, dir, older, did, states, registration, registered, runnable, place, progress, unsettled, judged, control, rolled, jobSteps, phases, press, job, bundled }
}

/** The last thing an update does, after it answered: look, decide, tell the pages. */
const told = async (did: string[]) => {
  for (let i = 0; i < 100 && did.at(-1) !== 'wake'; i += 1) await Bun.sleep(2)
  return did.slice(-3)
}

const FAILED: Came = { ok: false, why: 'it ended', detail: ['a line'] }
const SILENT: Came = { ok: true, answered: false, detail: ['a line'], presence: null, waited: 125_400, installing: false }

describe('a version swapped in', () => {
  test('that answers is settled: downloaded first, then stopped, swapped and started', async () => {
    const w = world()
    w.bundled()
    const { done } = await w.press()
    expect(done.module).toEqual({ ran: 'restarted' })
    expect(w.did.filter((one) => one !== 'wake').slice(0, 6)).toEqual(['stage', 'halt working=updating inHand=true', 'swap', `note ${ID} module-update`, `start ${ID}`, `settle ${ID}`])
    expect(w.unsettled.size).toBe(0)
    expect(w.rolled).toEqual([])
    expect(w.job().step).toBe('done')
  })

  test('and one that was started rather than restarted is settled too', async () => {
    const w = world()
    w.bundled()
    w.control.halted = { ok: true, was: 'not-running' }
    expect((await w.press()).done.module).toEqual({ ran: 'started' })
    expect(w.did).toContain(`settle ${ID}`)
  })

  for (const [how, came, failed] of [
    ['ends', FAILED, { ran: 'failed', why: 'it ended', detail: ['a line'] }],
    ['does not answer', SILENT, { ran: 'failed', why: `${ID} was started again after the update but has not answered after 125 seconds. It is still running; everything it printed is in ${logFile(ID)}.`, detail: ['a line'] }],
  ] as const) {
    test(`that ${how} is rolled back, and what that came to is the answer`, async () => {
      const w = world()
      const swapped = w.bundled()
      w.control.came = came
      const { done } = await w.press()
      expect(w.rolled).toEqual([[ID, w.registration, w.runnable, { ...swapped, from: 'v1.0.0', bytes: 7 }, failed]])
      expect(done.module).toEqual({ ran: 'failed', why: 'put back', detail: ['said'] })
      expect(w.job().failed).toEqual({ step: 'starting', why: 'put back' })
      expect(w.did).not.toContain(`settle ${ID}`)
      expect(w.unsettled.size).toBe(0)
    })
  }

  test('that nothing started yet waits for its first start', async () => {
    const w = world()
    const swapped = w.bundled()
    w.control.holds = false
    expect((await w.press()).done.module).toEqual({ ran: 'idle' })
    expect([...w.unsettled]).toEqual([[ID, { ...swapped, from: 'v1.0.0', bytes: 7 }]] as any)
    expect(w.did).not.toContain(`start ${ID}`)
    expect(w.did).not.toContain(`settle ${ID}`)
    expect(w.rolled).toEqual([])
  })

  test('one whose old code could not be stopped is not swapped under it: its release waits for its restart', async () => {
    const answering = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('hello') })
    try {
      const w = world()
      w.bundled()
      w.registration.url = `http://127.0.0.1:${answering.port}`
      w.control.halted = { ok: false, why: 'it is kept', kept: true }
      expect((await w.press()).done.module).toEqual({ ran: 'stale', why: 'it is kept', kept: true })
      expect(w.unsettled.has(ID)).toBe(false)
      expect(w.did).toContain('hold')
      /* It runs what its folder holds, so nothing is left behind as stale. */
      expect(w.did).not.toContain(`left ${ID}: it is kept`)
      expect(w.did).not.toContain(`settle ${ID}`)
    } finally {
      answering.stop(true)
    }
  }, 15_000)

  test('a change that was no swap settles and rolls back nothing', async () => {
    const w = world()
    expect((await w.press()).done.module).toEqual({ ran: 'restarted' })
    w.control.came = FAILED
    const failing = world()
    failing.control.came = FAILED
    expect((await failing.press()).done.module).toEqual({ ran: 'failed', why: 'it ended', detail: ['a line'] })
    for (const one of [w, failing]) {
      expect(one.did).not.toContain(`settle ${ID}`)
      expect(one.rolled).toEqual([])
      expect(one.unsettled.size).toBe(0)
    }
  })
})

describe('the start that follows', () => {
  test('still installing when the wait ran out: said so, in minutes', async () => {
    const w = world()
    w.control.came = { ok: true, answered: false, detail: ['installing…'], presence: null, waited: 1_210_000, installing: true }
    const { done } = await w.press()
    expect(done.module).toEqual({
      ran: 'failed',
      why: `${ID} was started again after the update and was still installing what it needs after 20 minutes, without answering. It is still running; everything it printed is in ${logFile(ID)}.`,
      detail: ['installing…'],
    })
    expect(w.job().failed?.why).toBe(done.module.why)
  })

  test('an install as it starts is the row’s step, until it answers', async () => {
    const w = world()
    let detail: unknown = null
    w.control.during = (onInstalling, onStarted) => {
      onStarted!()
      expect(w.job().step).toBe('waiting')
      onInstalling!()
      detail = w.jobSteps.said()[ID]!.detail
    }
    await w.press()
    expect(w.phases).toEqual(['applying', 'restarting', 'installing'])
    expect(w.job().steps).toEqual(['queued', 'checkout', 'starting', 'waiting', 'installing'])
    expect(detail).toBe('as it starts')
  })

  test('nothing of it is in hand afterwards, and the pages hear what is true', async () => {
    const w = world()
    w.control.during = () => expect([w.states.working.get(ID), w.states.inHand.has(ID)]).toEqual(['updating', true])
    await w.press()
    expect([w.states.working.has(ID), w.states.inHand.has(ID)]).toEqual([false, false])
    expect(await told(w.did)).toEqual(['sweep', 'govern', 'wake'])
  })
})

describe('what throws', () => {
  test('goes to the caller; the job says it, the turn is given back, and nothing is left in hand', async () => {
    const w = world()
    w.control.during = () => Promise.reject(new Error('the disk is full'))
    await expect(w.press()).rejects.toThrow('the disk is full')
    expect(w.job().failed).toEqual({ step: 'starting', why: 'the disk is full' })
    expect([w.states.working.has(ID), w.states.inHand.has(ID)]).toEqual([false, false])
    expect(await told(w.did)).toEqual(['sweep', 'govern', 'wake'])

    /* More throws than there are turns: the next press still gets one. */
    for (let i = 0; i < SLOTS; i += 1) {
      git(w.dir, 'reset', '-q', '--hard', w.older)
      await expect(w.press()).rejects.toThrow('the disk is full')
    }
    git(w.dir, 'reset', '-q', '--hard', w.older)
    w.control.during = () => {}
    expect((await w.press()).done.module).toEqual({ ran: 'restarted' })
  })

  test('before anything was begun: the job says it, and nothing was touched', async () => {
    const w = world({ registrationOf: () => Promise.reject(new Error('the registry cannot be read')) })
    await expect(w.press()).rejects.toThrow('the registry cannot be read')
    expect(w.job().failed).toEqual({ step: 'checkout', why: 'the registry cannot be read' })
    expect(w.did).toEqual([])
    expect(git(w.dir, 'rev-parse', 'HEAD')).toBe(w.older)
  })
})

describe('while a module is stopped', () => {
  test('a build put off while it ran happens, and then the host decides again', async () => {
    const w = world()
    w.control.holds = false
    w.control.owes = true
    await w.updates.whileStopped(ID, closed)
    await Bun.sleep(5)
    expect(w.did).toEqual([`build ${JSON.stringify({ id: ID, name: 'A', dir: w.dir })}`, 'sweep', 'govern'])
  })

  test('a waiting release goes in instead: it is built as it goes in', async () => {
    const w = world()
    Object.assign(w.control, { holds: false, owes: true, waiting: 'v1.1.0' })
    await w.updates.whileStopped(ID, closed)
    await Bun.sleep(5)
    expect(w.did).toEqual([`apply ${ID}`, 'sweep', 'govern'])
    const unbuilt = world()
    Object.assign(unbuilt.control, { holds: false, waiting: 'v1.1.0' })
    await unbuilt.updates.whileStopped(ID, closed)
    await Bun.sleep(5)
    expect(unbuilt.did).toEqual([`apply ${ID}`, 'sweep', 'govern'])
  })

  test('with neither, or for one that is not an installed copy, nothing is done', async () => {
    const w = world()
    w.control.holds = false
    await w.updates.whileStopped(ID, closed)
    Object.assign(w.control, { owes: true, installed: false })
    await w.updates.whileStopped(ID, closed)
    await Bun.sleep(5)
    expect(w.did).toEqual([])
  })

  test('not one started again meanwhile, or in an update’s hand: the host only decides again', async () => {
    for (const set of [
      (w: ReturnType<typeof world>) => void (w.control.holds = true),
      (w: ReturnType<typeof world>) => void (w.control.pending = true),
      (w: ReturnType<typeof world>) => void w.progress.set(ID, 'updating'),
    ]) {
      const w = world()
      Object.assign(w.control, { holds: false, owes: true, waiting: 'v1.1.0' })
      set(w)
      await w.updates.whileStopped(ID, closed)
      await Bun.sleep(5)
      expect(w.did).toEqual(['sweep', 'govern'])
    }
  })

  test('a build that throws does not keep the host from deciding again', async () => {
    const w = world()
    Object.assign(w.control, { holds: false, owes: true })
    w.control.stop = () => Promise.reject(new Error('no'))
    await expect(w.updates.whileStopped(ID, closed)).rejects.toThrow('no')
    await Bun.sleep(5)
    expect(w.did.slice(-2)).toEqual(['sweep', 'govern'])
  })
})

describe('a waiting release put in place', () => {
  test('is said, and one swapped in waits for its first start', async () => {
    const w = world()
    const swapped = w.bundled()
    await w.updates.level(w.place)
    expect([...w.unsettled]).toEqual([[ID, { ...swapped, from: 'v1.0.0', bytes: 7 }]] as any)
    expect(said).toEqual([`kehikko: brought ${ID} to v1.1.0 while it was stopped (3 files changed)`])
    expect(w.did).toEqual(['stage', 'swap', `landed ${ID} A v1.0.0 v1.1.0`])
  })

  test('one still waiting for its bundle is not said as brought anywhere', async () => {
    const w = world()
    w.bundled()
    w.place.bundles!.stage = async () => ({ ok: false, none: true, why: 'no bundle' })
    w.place.bundles!.waitsForBundle = () => true
    w.place.bundles!.quietUntil = () => null
    await w.updates.level(w.place)
    expect(said.filter((one) => one.includes('brought'))).toEqual([])
    expect(w.did.filter((one) => one.startsWith('landed'))).toEqual([])
  })

  test('a step back is told; along its branch there is none', async () => {
    const back = world()
    back.bundled({ installed: 'v1.2.0', target: 'v1.1.0', back: { to: 'v1.1.0', ask: null } })
    await back.updates.level(back.place)
    expect(back.did).toContain(`landed ${ID} A v1.2.0 v1.1.0`)

    const along = world()
    await along.updates.level(along.place)
    expect(along.did).toEqual([])
    expect(along.unsettled.size).toBe(0)
    expect(said.at(-1)).toBe(`kehikko: brought ${ID} to origin/main while it was stopped (1 files changed)`)
  })

  test('not when there is none, it is held, or it cannot be read', async () => {
    const level = world()
    git(level.dir, 'merge', '-q', '--ff-only', '@{u}')
    await level.updates.level(level.place)
    const held = world()
    writeFileSync(join(held.dir, 'run.sh'), 'edited\n')
    await held.updates.level(held.place)
    /* On its newest release, and nothing in the way of an update. */
    const newest = world()
    newest.bundled({ target: null })
    await newest.updates.level(newest.place)
    expect(said).toEqual([])
    expect(newest.did).toEqual([])
    expect(git(held.dir, 'rev-parse', 'HEAD')).toBe(held.older)

    const gone = world()
    await gone.updates.level({ ...gone.place, dir: join(ROOT, 'nowhere') })
    expect(said).toHaveLength(1)
    expect(said[0]).toStartWith(`kehikko: could not read ${join(ROOT, 'nowhere')} before updating ${ID}: `)
  })

  test('one that fails says why', async () => {
    const w = world()
    w.bundled()
    w.place.bundles!.stage = async () => ({ ok: false, why: 'the download broke' })
    await w.updates.level(w.place)
    expect(said).toEqual(['kehikko: A was not updated: the download broke'])
    expect(w.unsettled.size).toBe(0)
  })
})

describe('an automatic update', () => {
  test('that waits for its bundle, or for its module to stop, is a wait and not an update', async () => {
    const w = world()
    w.bundled()
    w.place.bundles!.stage = async () => ({ ok: false, none: true, why: 'no bundle' })
    w.place.bundles!.waitsForBundle = () => true
    w.place.bundles!.quietUntil = () => 42
    expect(await w.updates.applyAutomatically(ID)).toEqual({ ok: 'waits', until: 'bundle', again: 42 })
    expect(w.did.filter((one) => one.startsWith('halt') || one === 'swap')).toEqual([])

    const kept = world()
    kept.bundled()
    kept.control.halted = { ok: false, why: 'it is kept' } as typeof kept.control.halted
    expect(await kept.updates.applyAutomatically(ID)).toEqual({ ok: 'waits', until: 'stopped' })
    expect(kept.did).toContain('hold')
    expect(kept.did).not.toContain('swap')
  })

  test('whose module came into use while its version was fetched touches nothing', async () => {
    const w = world()
    w.bundled()
    w.control.mayRestart = false
    expect(await w.updates.applyAutomatically(ID)).toEqual({ ok: 'waits', until: 'use' })
    expect(w.did.filter((one) => one.startsWith('halt') || one === 'swap' || one === 'hold')).toEqual([])
  })

  test('is a press’s, with its step kept for a page that was not there', async () => {
    const w = world()
    const steps: (UpdateStep | undefined)[] = []
    w.control.during = () => void steps.push(w.progress.get(ID))
    expect(await w.updates.applyAutomatically(ID)).toMatchObject({ ok: true, checkout: { id: ID, behind: 0 } })
    expect(steps).toEqual(['restarting'])
    expect(w.did[0]).toBe('updates')
    expect(w.progress.size).toBe(0)
  })

  test('is skipped when another has it, or there is nothing left to do', async () => {
    const has = world()
    has.progress.set(ID, 'installing')
    expect(await has.updates.applyAutomatically(ID)).toEqual({ ok: 'skipped' })
    expect([...has.progress]).toEqual([[ID, 'installing']])
    const applying = world()
    applying.control.applying = true
    expect(await applying.updates.applyAutomatically(ID)).toEqual({ ok: 'skipped' })
    const level = world()
    git(level.dir, 'merge', '-q', '--ff-only', '@{u}')
    expect(await level.updates.applyAutomatically(ID)).toEqual({ ok: 'skipped' })
    for (const one of [has, applying, level]) expect(one.did).toEqual([])
  })

  test('refused, with why: not installed any more, held, unreadable, or not back on its new code', async () => {
    const gone = world()
    gone.control.installed = false
    expect(await gone.updates.applyAutomatically(ID)).toEqual({ ok: false, why: `${ID} is not an installed module any more` })
    const held = world()
    writeFileSync(join(held.dir, 'run.sh'), 'edited\n')
    expect(await held.updates.applyAutomatically(ID)).toEqual({ ok: false, why: 'there are uncommitted changes; commit or stash them first' })
    const unread = world()
    unread.place.dir = join(ROOT, 'nowhere')
    expect(await unread.updates.applyAutomatically(ID)).toMatchObject({ ok: false, why: expect.stringContaining('nowhere') })
    for (const one of [gone, held, unread]) expect(one.did).toEqual([])
    const failing = world()
    failing.control.came = FAILED
    expect(await failing.updates.applyAutomatically(ID)).toEqual({ ok: false, why: 'it ended' })
    expect(failing.progress.size).toBe(0)
    const throwing = world()
    throwing.control.during = () => Promise.reject(new Error('no'))
    await expect(throwing.updates.applyAutomatically(ID)).rejects.toThrow('no')
    expect(throwing.progress.size).toBe(0)
  })
})

describe('whether a module runs older code than its checkout', () => {
  const presence = (commit: string | null, id = ID) =>
    ({ id, module: { name: 'A', ...(commit === null ? {} : { build: { version: '1', commit, started: '' } }) } }) as unknown as Presence

  test('one that would be called behind is asked again first, afresh on a press', async () => {
    const w = world()
    git(w.dir, 'merge', '-q', '--ff-only', '@{u}')
    const head = git(w.dir, 'rev-parse', 'HEAD')
    w.control.seen = Promise.resolve({ presences: [presence(w.older)] })
    w.control.reads = presence(w.older)
    await w.updates.judgeStaleness()
    expect(w.judged).toEqual([[ID, expect.stringContaining('A is running older code than its checkout')]])
    expect(w.did).toEqual([`read ${ID} {"fresh":false}`])

    /* Restarted since the sweep: it is not. */
    w.control.reads = presence(head)
    await w.updates.judgeStaleness(true)
    expect(w.judged.at(-1)).toEqual([ID, null])
    expect(w.did.at(-1)).toBe(`read ${ID} {"fresh":true}`)

    /* Gone since: nothing is known. */
    w.control.reads = {} as Presence
    await w.updates.judgeStaleness()
    expect(w.judged.at(-1)).toEqual([ID, undefined])
  })

  test('one on its checkout is not asked; one that states no build, has no folder or is in hand is not judged', async () => {
    const w = world()
    w.control.seen = Promise.resolve({ presences: [presence(w.older)] })
    await w.updates.judgeStaleness()
    expect(w.judged).toEqual([[ID, null]])
    w.states.inHand.add(ID)
    await w.updates.judgeStaleness()
    expect(w.judged.at(-1)).toEqual([ID, undefined])
    w.states.inHand.clear()
    w.control.seen = Promise.resolve({ presences: [presence(null), presence(w.older, 'kehikot.other')] })
    await w.updates.judgeStaleness()
    expect(w.judged.slice(-2)).toEqual([[ID, undefined], ['kehikot.other', undefined]])
    expect(w.did).toEqual([])
  })

  test('with no sweep, or one that failed, nothing is judged and nothing previewed', async () => {
    const w = world()
    const checkout = { id: ID, name: 'A', dir: w.dir, branch: 'main', commit: 'x', dirty: false, upstream: 'origin/main', behind: 1, ahead: 0, incoming: [], fetchFailed: null, blocked: null } satisfies Checkout
    for (const seen of [null, Promise.reject(new Error('no'))]) {
      seen?.catch(() => {})
      w.control.seen = seen
      await w.updates.judgeStaleness()
      expect(await w.updates.updatePreviews([checkout])).toEqual({})
    }
    expect(w.judged).toEqual([])
    w.control.seen = Promise.resolve({ presences: [{ id: ID, reached: true } as Presence, { id: 'host', reached: true } as Presence] })
    expect(await w.updates.updatePreviews([checkout])).toEqual({ [ID]: 'restart' })
    /* The host itself, one that is held, one with nothing to do, and one that could not be read. */
    expect(await w.updates.updatePreviews([{ ...checkout, id: 'host' }, { ...checkout, blocked: 'held' }, { ...checkout, behind: 0 }, { id: ID, name: 'A', dir: w.dir, error: 'no' }])).toEqual({})
  })
})
