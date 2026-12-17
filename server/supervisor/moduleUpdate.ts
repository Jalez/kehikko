import { WELL_KNOWN } from 'kehikot-module-protocol'
import type { Job, JobSteps } from '../base/jobSteps.ts'
import { logFile } from '../base/moduleLog.ts'
import type { Applied, AutoUpdates } from '../modules/autoUpdates.ts'
import { look, type Presence } from '../modules/discover.ts'
import { gone, type Nursery, type Startable } from '../modules/launch.ts'
import type { ManifestCache } from '../modules/manifests.ts'
import type { ModuleBuilds } from '../modules/moduleBuilds.ts'
import type { Registration } from '../modules/registrations.ts'
import type { ReleaseWaits } from '../modules/releaseWait.ts'
import { answersAs, judge } from '../modules/portTaken.ts'
import { previewUpdate, restartDecision, serverGraph, type UpdatePreview } from '../modules/restart.ts'
import type { RestartEnv } from '../modules/restartHold.ts'
import { behindCheckout, type Staleness } from '../modules/stale.ts'
import { proveListener, systemProcesses } from '../modules/takeover.ts'
import type { Checkout, Place, Reading } from '../modules/updatePlaces.ts'
import type { Phase, UpdateStep } from '../modules/updateRoutes.ts'
import { hasUpdate, incomingFiles, LOCAL_AT_ONCE, readCheckout, update, type Updated } from '../modules/updates.ts'
import { mapAtOnce } from '../base/atOnce.ts'
import { ANSWERS_WITHIN_UPDATE_MS, type Restarts, type Viewed } from './restarts.ts'
import type { ModuleStates } from './state.ts'

/** What an update says of a module whose stop was refused. */
function staleFrom(halted: { why: string; kept?: boolean; external?: true }): ModuleOutcome {
  return { ran: 'stale', why: halted.why, ...(halted.kept ? { kept: true } : {}), ...(halted.external ? { external: true } : {}) }
}

/**
 * A module's update on a running host: a press of Update, an automatic one, and the release put in
 * place while a module is down; and, for the Updates panel, what each would do and which modules run
 * older code than their checkout. What an update does to the checkout itself is `modules/updates.ts`;
 * stopping and starting the module is `restarts.ts`.
 */

/** How long a module the host may not stop is given to end by itself after its server files changed. */
const ENDS_ITSELF_WITHIN_MS = 4_000

/**
 * What an update came to for the module itself, after its checkout moved.
 *
 *  - `page`: only its page changed, which reloads itself. Nothing was restarted.
 *  - `restarted`: the host stopped it and it answers again, on the new code.
 *  - `started`: it was not running but a kehikko has it, so the host started it.
 *  - `idle`: it is not running and nothing open has it. It starts on the new version when next opened.
 *  - `stale`: it is still running the old code, and `why` says what stops this host restarting it.
 *  - `failed`: the host stopped it and it did not come back; `why` and `detail` say what it printed.
 */
export type ModuleOutcome =
  | { ran: 'page' | 'restarted' | 'started' | 'idle' }
  | { ran: 'stale'; why: string; kept?: boolean; external?: boolean }
  | { ran: 'failed'; why: string; detail: string[] }

/**
 * Everything this reads or asks of the rest of the host. `auto`, `releases` and `builds` are made
 * further down than this is, so the host hands them over as getters, read when they are used.
 */
export interface ModuleUpdateDeps {
  states: Pick<ModuleStates, 'working' | 'inHand'>
  nursery: Pick<Nursery, 'holds'>
  /** The registry as last read, by id. */
  registered: ReadonlyMap<string, Registration>
  manifests: Pick<ManifestCache, 'read'>
  staleness: Pick<Staleness, 'judged' | 'leftBehind'>
  restarts: Pick<Restarts, 'haltForRestart' | 'bringUpSettled' | 'rollBack' | 'settleSwap' | 'unsettled'>
  /** Why the module's next process started, for the module (`restartHold.ts`). */
  restartEnv: Pick<RestartEnv, 'note'>
  jobSteps: Pick<JobSteps, 'begin' | 'forget' | 'slots'>
  /** What an update has reached, per checkout, for a page that was not there when it began. */
  progress: Map<string, UpdateStep>
  /** The last sweep, or null when nothing was swept yet. */
  sweeper: { readonly seen: Promise<Viewed> | null }
  wakes: { registryChanged(): void; updatesChanged(): void }
  readonly auto: Pick<AutoUpdates, 'pending' | 'landed' | 'mayRestart'>
  readonly releases: Pick<ReleaseWaits, 'waiting' | 'applying' | 'apply' | 'hold'>
  readonly builds: Pick<ModuleBuilds, 'owes' | 'stopped'>
  sweep(): Promise<Viewed>
  /** Decide and act, from a sweep already in hand (`Supervisor.govern`). */
  govern(presences: readonly Presence[]): void
  /** The modules an open kehikko or a container's scope needs now. */
  neededNow(): ReadonlySet<string>
  registrationOf(id: string): Promise<Registration | null>
  startable(registration: Registration | null): Startable
  /** An installed module's place; null for anything else. */
  installedPlace(id: string): Place | null
  /** Whether a module's page is served ready-built once it is updated. */
  readyBuilt(dir: string): boolean
}

/**
 * Whether a module runs, by what was found at its address: something answers there, and it is not
 * another program's (`judge` in `portTaken.ts`), which is neither the module running nor the host's to
 * restart it over. A module off, its port taken, was said to be restarted by its update, and was
 * started, on another port, with nothing having it.
 */
async function isRunning(deps: Pick<ModuleUpdateDeps, 'nursery' | 'startable'>, registration: Registration | null, presence: Presence | null): Promise<boolean> {
  if (!presence?.reached) return false
  if (!registration || deps.nursery.holds(registration.id) || presence.condition !== 'silent') return true
  const can = deps.startable(registration)
  if (!can.ok) return true
  const { kind } = judge(registration.id, await proveListener(can.run, systemProcesses), await answersAs(registration.url))
  return kind === 'ours' || kind === 'held'
}

/** What an automatic update came to, from what the update itself says. */
function appliedFrom(done: { checkout: Reading; module: ModuleOutcome; waits?: Updated['waits'] }): Applied {
  /* Nothing moved: a wait, never an update made. */
  if (done.waits) return done.waits.for === 'bundle' ? { ok: 'waits', until: 'bundle', again: done.waits.again } : { ok: 'waits', until: done.waits.for === 'use' ? 'use' : 'stopped' }
  /* Moved, but it did not come back on the new code: said on its container; the next check finds nothing to retry. */
  if (done.module.ran === 'failed') return { ok: false, why: done.module.why }
  return { ok: true, checkout: done.checkout }
}

/** Whether nothing answers at a module's address any more, asked for a few seconds. */
async function wentAway(registration: Registration): Promise<boolean> {
  const until = Date.now() + ENDS_ITSELF_WITHIN_MS
  while (Date.now() < until) {
    if (!(await look(registration)).reached) return true
    await new Promise((wake) => setTimeout(wake, 300))
  }
  return false
}

/** How an update's job ends, from what it came to. */
function endJob(job: Job, jobSteps: Pick<JobSteps, 'forget'>, place: Place, said: unknown): void {
  const { error, done } = said as { error?: string; done?: { installFailed?: string | null; module?: ModuleOutcome; waits?: Updated['waits'] } }
  if (error !== undefined) job.fail(error)
  else if (done?.installFailed) job.fail(`${place.name} was updated, but its dependencies could not be installed: ${done.installFailed}`, 'installing')
  else if (done?.module?.ran === 'failed') job.fail(done.module.why)
  else job.done()
  /* Nothing was put in place: "Done" would say it was. */
  if (done?.waits) jobSteps.forget(place.id)
}

export function moduleUpdates(deps: ModuleUpdateDeps) {
  const { states, nursery, registered, manifests, staleness, restarts, restartEnv, jobSteps, progress, sweeper, wakes } = deps
  const { sweep, govern, neededNow, registrationOf, startable, installedPlace, readyBuilt } = deps
  const { working, inHand } = states

  /**
   * Update one module and leave it running what was pulled, with no second press.
   *
   * `restartDecision` says whether the change needs a restart at all (see
   * `restart.ts` for the rule and why it errs towards restarting). When it does,
   * the module is stopped BEFORE its dependencies are installed, so the old
   * process is never running over a half-replaced `node_modules`, and started
   * again after. From the stop until it answers, nothing else may start it
   * (`inHand`) and its container says what is happening (`working`).
   *
   * The module may have ended by itself in the meantime — a Vite config reload
   * exits the process — and that changes nothing: it is not answering, so it is
   * started, and what starts now runs the checkout as it is now.
   */
  async function updateModule(place: Place, signal: AbortSignal, phase: Phase, pressed = true): Promise<unknown> {
    const job = jobSteps.begin(place.id, place.name, 'update')
    /* Its turn first: a few updates and installs run at once, the rest say how many are ahead. */
    let release: () => void
    try {
      release = await jobSteps.slots.take(job)
    } catch {
      job.fail(`Updating ${place.name} was cancelled before it started. Nothing was changed.`)
      return { error: `Cancelled — ${place.name} was not changed.` }
    }
    try {
      /* Reading the checkout as it is now comes first, and is part of moving it. */
      job.say('checkout')
      const said = await updateModuleNow(place, AbortSignal.any([signal, job.signal]), phase, job, pressed)
      endJob(job, jobSteps, place, said)
      return said
    } catch (error) {
      job.fail((error as Error).message)
      throw error
    } finally {
      release()
    }
  }

  async function updateModuleNow(place: Place, signal: AbortSignal, phase: Phase, job: Job, pressed: boolean): Promise<unknown> {
    const id = place.id
    const registration = await registrationOf(id)
    const can = startable(registration)
    inHand.add(id)
    let outcome: ModuleOutcome = { ran: 'page' }
    /* Whether the host has taken the module down and owes it a start. */
    let owed = false
    /* Its new version was not put in place: nothing changed under it, and nothing ends by itself. */
    let held = false
    try {
      const done = await update(place, signal, {
        async merged(changed, how) {
          phase('applying')
          /* A copy served ready-built is built again, and a build is never run
             under its module: any change stops it first. */
          const decision = restartDecision(changed, serverGraph(place.dir), readyBuilt(place.dir))
          if (!decision.restart) return
          const running = await isRunning(deps, registration, registration && (await look(registration)))
          if (!running && !nursery.holds(id) && !neededNow().has(id)) {
            outcome = { ran: 'idle' }
            return
          }
          if (!can.ok) {
            outcome = running ? { ran: 'stale', why: can.why } : { ran: 'idle' }
            return
          }
          /* Its download can take a minute, and the person may have begun a turn or typed in its page since. */
          if (!pressed && how?.swap && !(await deps.auto.mayRestart(id))) return 'later'
          /* Said BEFORE the module is stopped, so the cover is up when its page
             loses its server and not a moment after. A registration that says
             `keep` is refused without anything being stopped, so it is not said. */
          if (registration?.keep !== true) {
            working.set(id, 'updating')
            wakes.registryChanged()
          }
          const halted = await restarts.haltForRestart(id, registration, can.run)
          if (!halted.ok) {
            working.delete(id)
            wakes.registryChanged()
            outcome = staleFrom(halted)
            /* A swap is not made under it: the release waits for its next restart (`updateBySwap`). */
            const holding = holdRelease(id, how)
            held = holding === 'hold'
            return holding
          }
          owed = true
          outcome = { ran: halted.was === 'running' ? 'restarted' : 'started' }
          console.log(`kehikko: updating ${id} needs a restart (${decision.because.join(', ')})`)
        },
        installing: () => phase('installing'),
        preparing: () => phase('preparing'),
        job,
        pressed,
      })
      if (!done.ok) return { error: done.why }

      /* Refused, but look at what is true: a module whose server files changed
         usually ends by itself (a Vite config reload exits the process), and one
         that has is not running old code — it is not running, and is started. */
      if (await endedByItself(outcome as ModuleOutcome, held, can, registration)) {
        owed = true
        outcome = { ran: 'restarted' }
        working.set(id, 'updating')
        wakes.registryChanged()
      }

      if (owed && can.ok) {
        /* The container goes on saying it is being updated; only the row needs
           to know which step this is. */
        phase('restarting')
        job.say('starting')
        restartEnv.note(id, 'module-update')
        /* The row says it is installing while that is what the wait is for. */
        const came = await restarts.bringUpSettled(
          id,
          can.run,
          ANSWERS_WITHIN_UPDATE_MS,
          () => {
            phase('installing')
            job.say('installing', 'as it starts')
          },
          () => job.say('waiting'),
        )
        if (!came.ok) outcome = { ran: 'failed', why: came.why, detail: came.detail ?? [] }
        else if (!came.answered) {
          const waited = Math.round(came.waited / 60_000)
          outcome = {
            ran: 'failed',
            why: came.installing
              ? `${id} was started again after the update and was still installing what it needs after ${waited} minutes, without answering. It is still running; everything it printed is in ${logFile(id)}.`
              : `${id} was started again after the update but has not answered after ${Math.round(came.waited / 1000)} seconds. It is still running; everything it printed is in ${logFile(id)}.`,
            detail: came.detail,
          }
        }
      }
      /* A version swapped in (`moduleBundles.ts`): one that did not answer is
         rolled back to the version before, and said; one that answers is
         settled; one nothing started yet is settled or rolled back at its start. */
      if (done.swapped) {
        const now = outcome as ModuleOutcome
        if (now.ran === 'failed' && can.ok) outcome = await restarts.rollBack(id, registration, can.run, done.swapped, now)
        else if (now.ran === 'restarted' || now.ran === 'started') restarts.settleSwap(id)
        else restarts.unsettled.set(id, done.swapped)
      }
      /* Assigned inside the hook, which the compiler does not follow. */
      const came = outcome as ModuleOutcome
      leftOn(id, came, held)
      return { done: { ...done, restart: null, module: came } }
    } finally {
      working.delete(id)
      inHand.delete(id)
      /* Whatever happened, the pages hear what is true now. */
      void sweep()
        .then((view) => govern(view.presences))
        .catch(() => null)
        .finally(() => wakes.registryChanged())
    }
  }

  /** A refused stop of a module that went away by itself after all, its folder changed under it. */
  async function endedByItself(outcome: ModuleOutcome, held: boolean, can: { ok: boolean }, registration: Registration | null): Promise<boolean> {
    return !held && outcome.ran === 'stale' && can.ok && registration !== null && (await wentAway(registration))
  }

  /** A module whose stop was refused runs old code, said as stale; held, it runs what its folder holds, and its update waits (the row says so). */
  function leftOn(id: string, came: ModuleOutcome, held: boolean): void {
    if (came.ran === 'stale' && !held) staleness.leftBehind(id, came.why)
  }

  /** The release an update could not put in place waits for the module's next restart. */
  function holdRelease(id: string, how: { swap: boolean } | undefined): 'hold' | undefined {
    if (!how?.swap) return undefined
    deps.releases.hold(id, 'the update that was pressed')
    return 'hold'
  }

  /**
   * Put a waiting release in place, on a module that is not running. Local: the
   * check already fetched its tags, so this is a checkout (and a `bun install`
   * when the lockfile moved), nothing asked of the network.
   */
  async function level(place: Place): Promise<void> {
    const reading = await readCheckout(place, false)
    if ('error' in reading) {
      console.log(`kehikko: could not read ${place.dir} before updating ${place.id}: ${reading.error}`)
      return
    }
    if (!hasUpdate(reading) || reading.blocked) return
    const done = await update(place)
    /* Its bundle is not up yet: nothing moved, and it is said where it was found. */
    if (done.ok && done.waits) return
    /* Swapped in while stopped: settled or rolled back at the start that follows. */
    if (done.ok && done.swapped) restarts.unsettled.set(place.id, done.swapped)
    /* A release that went in on its own: the person is told, once (`landed`). */
    if (done.ok && reading.release?.target) deps.auto.landed(place.id, place.name, reading.release.installed, reading.release.target)
    console.log(
      done.ok
        ? `kehikko: brought ${place.id} to ${reading.release?.target ?? reading.upstream} while it was stopped (${done.changed.length} files changed)`
        : `kehikko: ${done.why}`,
    )
  }

  /**
   * The reaper stopped a module that had a release waiting, or a build put off
   * while it ran (`moduleBuilds.ts`): once its process has let go of its port,
   * put the release in place (which builds it) or build it, then decide again —
   * a page that opened its kehikko meanwhile was told "starting" and gets it now.
   */
  async function whileStopped(id: string, url: string): Promise<void> {
    const place = installedPlace(id)
    if (!place || (deps.releases.waiting(id) === null && !deps.builds.owes(id))) return
    try {
      await gone(url, WELL_KNOWN)
      if (nursery.holds(id)) return
      /* The automatic update has it in hand (`autoUpdates.ts`), and builds it as it goes. */
      if (deps.auto.pending(id) || progress.has(id)) return
      /* A waiting release builds the copy as it is put in place (`update`);
         a build put off while it ran happens now. */
      if (deps.releases.waiting(id) !== null) await deps.releases.apply(place)
      else await deps.builds.stopped({ id, name: place.name, dir: place.dir })
    } finally {
      void sweep()
        .then((view) => govern(view.presences))
        .catch(() => null)
    }
  }

  /**
   * One automatic update: re-read from the disk first — a press, or the release
   * put in place when the module stopped, may already have taken it — then the
   * press's own path, with its steps said as a press's are (`progress`), so the
   * Updates menu and What's new show "Preparing…" while it runs.
   */
  async function applyAutomatically(id: string): Promise<Applied> {
    const place = installedPlace(id)
    if (!place) return { ok: false, why: `${id} is not an installed module any more` }
    if (progress.has(id) || deps.releases.applying(id)) return { ok: 'skipped' }
    const before = await readCheckout(place, false)
    if ('error' in before) return { ok: false, why: before.error }
    if (!hasUpdate(before)) return { ok: 'skipped' }
    if (before.blocked) return { ok: false, why: before.blocked }
    progress.set(id, 'updating')
    wakes.updatesChanged()
    try {
      const said = (await updateModule(place, new AbortController().signal, (now) => progress.set(id, now), false)) as
        | { error: string }
        | { done: { checkout: Reading; module: ModuleOutcome; waits?: Updated['waits'] } }
      if ('error' in said) return { ok: false, why: said.error }
      return appliedFrom(said.done)
    } finally {
      progress.delete(id)
    }
  }

  /**
   * Ask each running module's build identity whether it is behind its checkout,
   * for the Updates panel. From the last sweep; a module that would be called
   * stale on it is asked again first, so a restart since that sweep is not
   * reported as old code. A module that states no build is left to the fallback.
   */
  async function judgeStaleness(press = false): Promise<void> {
    const presences = sweeper.seen ? ((await sweeper.seen.catch(() => null))?.presences ?? []) : []
    await Promise.all(
      presences.map(async (presence) => {
        const registration = registered.get(presence.id)
        /* An update or a restart in hand is about to replace what is running. */
        if (!registration?.dir || !presence.module?.build || inHand.has(presence.id)) {
          staleness.judged(presence.id, undefined)
          return
        }
        let verdict = await behindCheckout(presence.module.name, presence.module.build, registration.dir)
        if (typeof verdict === 'string') {
          /* Through the kept manifests: a restart this host made or saw (`run`, `ended`, `watch`) has
             already forgotten what the sweep read, so a kept one IS the process running. Every
             automatic check used to ask each module that was behind again — every module, between
             an update landing and the restart. Check now asks afresh. */
          const now = await manifests.read(registration, { fresh: press })
          verdict = now.module?.build ? await behindCheckout(now.module.name, now.module.build, registration.dir) : undefined
        }
        staleness.judged(presence.id, verdict)
      }),
    )
  }

  /** For each module checkout that is behind and running: what its update would do. See `previewUpdate`. */
  async function updatePreviews(checkouts: readonly Reading[]): Promise<Record<string, UpdatePreview>> {
    const presences = sweeper.seen ? (await sweeper.seen.catch(() => null))?.presences ?? [] : []
    const said: Record<string, UpdatePreview> = {}
    const behind = checkouts.filter((one): one is Checkout => !('error' in one) && one.id !== 'host' && hasUpdate(one) && one.blocked === null)
    /* A few at once: each is a look at its port and a git of its own, and the whole answer waits for the last. */
    await mapAtOnce(behind, LOCAL_AT_ONCE, async (one) => {
      const running = await isRunning(deps, registered.get(one.id) ?? null, presences.find((presence) => presence.id === one.id) ?? null)
      if (!running) return
      const to = one.release && one.release.follows !== 'main' && one.release.target ? `refs/tags/${one.release.target}` : undefined
      const preview = previewUpdate(await incomingFiles(one.dir, to), serverGraph(one.dir), {
        running,
        keep: registered.get(one.id)?.keep === true,
        ready: readyBuilt(one.dir),
      })
      if (preview) said[one.id] = preview
    })
    /* In the order of the checkouts, as before. */
    return Object.fromEntries(behind.flatMap((one) => (said[one.id] ? [[one.id, said[one.id]!]] : [])))
  }

  return { updateModule, level, whileStopped, applyAutomatically, judgeStaleness, updatePreviews }
}
