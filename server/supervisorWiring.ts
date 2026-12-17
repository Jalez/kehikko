import type { Database } from 'bun:sqlite'

import type { PageSays } from '../src/shared/pageSpare.ts'
import { WORK_QUEUE } from 'kehikot-module-protocol'

import { holdsShells } from '../src/shared/autoUpdates.ts'
import { keptScope } from '../src/shared/scope.ts'
import { SLOTS, type JobSteps } from './base/jobSteps.ts'
import { installsDir } from './base/machineDirs.ts'
import { logFile, readyLog } from './base/moduleLog.ts'
import type { StartupTimeline } from './base/startupTimeline.ts'
import { because } from './base/traffic.ts'
import { callModule } from './agents/agentSession.ts'
import type { Survey } from './agents/survey.ts'
import { run as runQuietly } from './git/versions.ts'
import type { anywayDesk } from './modules/anyway.ts'
import { AutoUpdates, readAutoUpdates } from './modules/autoUpdates.ts'
import { buildPass } from './modules/buildPass.ts'
import type { catalogOf } from './modules/catalog.ts'
import { look, type Presence } from './modules/discover.ts'
import { keepingOf } from './modules/keepRunning.ts'
import { startable as startableAsIs, type Nursery, type Startable } from './modules/launch.ts'
import { wanted, type Standing, type Wanted } from './modules/lifecycle.ts'
import type { Idleness } from './modules/idleness.ts'
import type { ManifestCache } from './modules/manifests.ts'
import { adoptedReadyBuilt, builtAt, isUnder, ModuleBuilds, runBuild, whyNoBuilds, withOwnBun } from './modules/moduleBuilds.ts'
import { UnbuiltStarts } from './modules/unbuiltStarts.ts'
import type { ModuleBook } from './modules/moduleBook.ts'
import { pinSummary, pinsNeeded, pinUses } from './modules/pins.ts'
import { readRegistrations, type Registration } from './modules/registrations.ts'
import { liveSessions } from './modules/liveSessions.ts'
import { foundIn, ReleaseWaits } from './modules/releaseWait.ts'
import { HOLD_LOOK_MS, RestartHold, type RestartEnv } from './modules/restartHold.ts'
import { holderLook } from './modules/restartHolder.ts'
import { Staleness } from './modules/stale.ts'
import { uninstalledModules } from './modules/uninstall.ts'
import type { UpdateStep } from './modules/updateRoutes.ts'
import { headOf, readCheckout } from './modules/updates.ts'
import type { Place } from './modules/updatePlaces.ts'
import type { versionRunsFor } from './modules/versionHosting.ts'
import type { BundleMaterialiser } from './modules/versionRuns.ts'
import type { Openness } from './page/open.ts'
import type { Wakes } from './page/wake.ts'
import { listCanvases } from './projects/canvases.ts'
import { BootWindow } from './supervisor/boot.ts'
import { moduleUpdates } from './supervisor/moduleUpdate.ts'
import { Processes, type ProcessDeps } from './supervisor/processes.ts'
import { Restarts } from './supervisor/restarts.ts'
import { SharedRuntime, sharedEntry, sharedRuntimeOn } from './supervisor/shared.ts'
import { ModuleStates } from './supervisor/state.ts'
import { Supervisor } from './supervisor/supervisor.ts'
import type { Sweeper } from './supervisor/sweep.ts'

/** What a sweep answers (`agents/survey.ts`). */
type Swept = Survey

type Catalog = ReturnType<typeof catalogOf>
/** An installed copy, under `installsDir`: the only kind that runs releases and is built here. Never a checkout somebody edits. */
export function isInstalled(dir: string): boolean {
  return isUnder(dir, installsDir())
}

export interface SupervisorWiringDeps extends Pick<Catalog, 'development' | 'bundles' | 'follower' | 'gitCopyOf' | 'spokenName' | 'knownName' | 'official' | 'tellSteppedBack'> {
  db: Database
  book: ModuleBook
  nursery: Nursery
  /** The extra addresses this host answers on (`ADDRESSES` in `server.ts`). */
  addresses: ProcessDeps['addresses']
  startup: StartupTimeline
  manifests: ManifestCache
  idleness: Idleness
  /** A module stopped, started or ended: what the proxy knows of where it answered is forgotten (#770). */
  stopping?: (id: string) => void
  /** This host started a module's process: the runs a restart of it ended stop counting at work, and that is news (#790). */
  moduleStarted?: (id: string) => void
  /** Whether the windows showing a module let its page be loaded again now (`headersDesk`). */
  pageSays?: (id: string) => Promise<PageSays>
  restartEnv: RestartEnv
  wakes: Wakes
  jobSteps: JobSteps
  openness: Openness
  sweeper: Sweeper<Swept>
  sweep: (how?: boolean | { kept: true }) => Promise<Swept>
  sweepSince: (at: number) => Promise<Swept>
  /** What the page is told of a sweep (`pageView` in `server.ts`). */
  pageView: (view: Swept) => Promise<unknown>
  /** The app is stopping this host (`going` in `server.ts`). */
  going: () => boolean
  /** The same sentence in every open project's Inbox (`tellInboxes` in `server.ts`). */
  tellInboxes: (sentence: string) => void
  /** What a press made "anyway" reads of this host (`anywayWorld` in `server.ts`), made further down. */
  anyway: () => Parameters<typeof anywayDesk>[0]['world']
  /** The modules that provide a service, by project and kehikko (`servicesHere` in `server.ts`), made further down. */
  servicesHere: (service: string, root: string | null, kehikko: string | null) => readonly { module: string; name: string; descriptor?: unknown }[]
  versionRuns: ReturnType<typeof versionRunsFor>
  materialiser: BundleMaterialiser
  /** Where the versions a container is pinned to are kept (`VERSIONS`). */
  versions: string
}

/**
 * The module supervisor and everything around it, wired: what it believes about each module, the
 * processes it runs, an app restart held behind queued work, the press path, a module's update, the
 * releases an installed copy follows, "Keep modules up to date automatically", the host's first
 * moments, the builds and the pass over the installed copies. Made at the point of the host's start
 * where it always was; what is made further down is reached through `deps`' functions.
 */
export function supervisorWiring(deps: SupervisorWiringDeps) {
  const { db, nursery, startup, manifests, idleness, restartEnv, wakes, jobSteps, openness, sweeper, sweep, sweepSince, pageView, tellInboxes } = deps
  const { development, bundles, follower, gitCopyOf, spokenName, knownName, official, tellSteppedBack, versionRuns, materialiser } = deps
  const { registered, lastPresences, namedPorts, registrationOf } = deps.book
  const VERSIONS = deps.versions

  /**
   * What the supervisor believes about each module between one look and the next (`supervisor/state.ts`):
   * starting, asleep, the run whose end is news, its exit, stopped by the person, failed, in an update's
   * hand, somebody else's that went, each one's scope, its ends and the wait after one, and whose process
   * last answered. Named here as before; the operations that change several at once are on `states`.
   */
  const states = new ModuleStates()
  const { starting, sleeping, stoppedByPerson, failures, working, inHand, theirs, scopeRead, answeredBy } = states

  /** What an update has reached, per checkout, for a page that was not there when it began. */
  const progress = new Map<string, UpdateStep>()
  /** The one way to stop a press's update before it merges: its own signal, never the request's (a closed page or panel is not a cancel). */
  const updateCancels = new Map<string, AbortController>()

  /** Which modules are running older code than their checkout. See `stale.ts`. */
  const staleness = new Staleness()

  /**
   * The module processes this host runs (`supervisor/processes.ts`): the only place a module's script
   * is run, and the only writer of the nursery's children. An end that is news goes to `Supervisor.ended`.
   */
  /* Official modules as Workers in one module host, only while the switch is on (`supervisor/shared.ts`). */
  const shared = sharedRuntimeOn()
    ? new SharedRuntime({
      nursery,
      killed: (id, why) => tellInboxes(`${spokenName(id)} was stopped and started again: ${why}.`),
    })
    : null
  const placement = { on: shared !== null, official: (id: string) => official.current().some((one) => one.id === id) }

  const processes = new Processes({
    states,
    nursery,
    addresses: deps.addresses,
    namedPorts,
    startup,
    /* What a stop, start or end forgets of a module, the proxy forgets too: where it answered (#770). */
    manifests: { forget: (id) => (manifests.forget(id), deps.stopping?.(id)) },
    staleness,
    onEnded: (id, at, code) => void supervisor.ended(id, at, code),
    ...(shared ? { shared: { entry: (id, run) => sharedEntry(id, run.dir, placement), start: (id, run, entry, exited) => shared.start(id, run, entry, exited) } } : {}),
    started: (id, dir) => {
      if (dir && isInstalled(dir)) unbuilt.started({ id, name: knownName(id) ?? id, dir })
      deps.moduleStarted?.(id)
    },
  })

  /*
   * An app restart held behind queued work (protocol 2.110.0, `restartHold.ts`): "Restart to update"
   * asks the work queue that holds restarts, and the queue's server says when it may go. Looked over
   * below (`restartHoldOver`), so one whose queue is gone goes all the same.
   */
  const restartHold = new RestartHold({
    providers: () => deps.servicesHere(WORK_QUEUE, null, null).map((one) => ({ module: one.module, name: one.name, descriptor: one.descriptor })),
    call: (module, path, body, ms) => callModule({ originOf: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id)?.url ?? null }, module, path, body, ms),
    look: holderLook({
      inHand: (id) => moduleInFlight(id) || working.has(id) || jobSteps.get(id)?.ended === false,
      stopped: (id) => stoppedByPerson.has(id) || failures.has(id),
      uninstalled: (id) => /* None said to be registered: what is, is the sweep's to forget. */ uninstalledModules(db, new Set()).some((one) => one.id === id),
      registration: async (id) => (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
      look: (registration) => look(registration, fetch, HOLD_LOOK_MS),
    }),
    bootAt: restartEnv.bootAt,
  })

  /** The host is starting, updating or restarting a module, or is about to. */
  const moduleInFlight = (id: string): boolean =>
    supervisor.isStarting(id, Date.now()) || inHand.has(id) || restarts.pressedStarts.has(id) || theirs.has(id) || states.heldAfterEnd(id, Date.now())

  /**
   * Which modules are on a kehikko that a live page says it has open.
   *
   * The whole activation rule, and it is one sentence: a module is needed when
   * somebody is looking at a canvas that has it — or when a container's scope,
   * which the person picked, keeps it (This computer always, Project while in
   * its project; see `wanted`). Two windows on two kehikot need
   * the union — `open.ts` refuses to collapse those into one answer for an agent
   * and hands them over uncollapsed here, because two screens is not an ambiguity
   * when the question is "is anybody looking at this".
   *
   * Local: a sqlite read and a map in memory, no network at all. That is what
   * lets the reaper run on a timer without the timer costing anything.
   */
  function neededNow(now = Date.now()): Set<string> {
    return wantedNow(now).needed
  }

  /**
   * What is needed, and what is warm: every module on another kehikko of a
   * project a live page has open, in the order to start them — the project's
   * kehikot in their order, then each one's containers — unless the person
   * turned "Keep this project's modules running" off (`keepRunning.ts`). A
   * module on both is needed, not warm. Local, like `neededNow`.
   *
   * The module holding an app restart is needed too (`restartHold.ts`): stopped for being idle, it could
   * never let the restart go.
   */
  function wantedNow(now = Date.now()): Wanted {
    const holder = restartHold.holder()
    const out = wanted(listCanvases(db), new Set(openness.every(now)), keepingOf(db), (placement) =>
      keptScope(scopeRead.get(placement.i), placement.scope),
    )
    if (holder !== null && registered.has(holder)) {
      out.needed.add(holder)
      out.warm.delete(holder)
    }
    return out
  }

  /**
   * The press path (`supervisor/restarts.ts`): a person's Start or Restart, an update's restart, the
   * start a module set to keep running moves at, and settling or rolling back a swapped-in version.
   * `releases`, `builds` and `anywayWorld` are made further down, so they are handed over as getters.
   */
  const restarts: Restarts<Swept> = new Restarts<Swept>({
    states,
    processes,
    nursery,
    registered,
    manifests,
    development,
    get releases() {
      return releases
    },
    get builds() {
      return builds
    },
    bundles,
    restartEnv,
    wakes,
    get anyway() {
      return deps.anyway()
    },
    addresses: deps.addresses,
    startable,
    installedPlace,
    spokenName,
    knownName,
    firstPort: (id) => official.current().find((one) => one.id === id)?.port ?? null,
    tellRolledBack: tellInboxes,
    sweepSince,
    told: (view: Swept): Swept => supervisor.told(view),
  })

  /**
   * A module's update (`supervisor/moduleUpdate.ts`): a press's, an automatic one's, and the release put
   * in place while a module is down. `auto`, `releases` and `builds` are made further down, so they are
   * handed over as getters.
   */
  const moduleUpdate = moduleUpdates({
    states,
    nursery,
    registered,
    manifests,
    staleness,
    restarts,
    restartEnv,
    jobSteps,
    progress,
    sweeper,
    wakes,
    get auto() {
      return auto
    },
    get releases() {
      return releases
    },
    get builds() {
      return builds
    },
    sweep,
    govern,
    neededNow,
    registrationOf,
    startable,
    installedPlace,
    readyBuilt,
  })

  /**
   * The module supervisor (`supervisor/supervisor.ts`): which module to start and stop, and when; what
   * a run that ended means; the tethers, the watch and the reaper. What it reads of the rest of the
   * host is handed over here. `releases`, `auto`, `builds`, `boot` and `copiesPass` are made further
   * down, so they are handed over as getters and functions, read when they are used.
   */
  const supervisor: Supervisor<Swept> = new Supervisor<Swept>({
    states,
    processes,
    nursery,
    registered,
    lastPresences,
    manifests,
    idleness,
    staleness,
    holds: {
      get releases() {
        return releases
      },
      get builds() {
        return builds
      },
      get auto() {
        return auto
      },
    },
    boot: {
      holds: (id) => boot.holds(id),
      pump: () => boot.pump(),
      checkWhenUp: (place) => boot.checkWhenUp(place),
      runHeldChecks: () => boot.runHeldChecks(),
      backfilled: () => copiesPass.backfilled(),
      backfill: () => copiesPass.backfill(),
    },
    development,
    restarts,
    startup,
    wakes,
    sweep,
    seen: () => sweeper.seen,
    sweeping: () => sweeper.sweeping,
    pageView: (view) => pageView(view),
    going: deps.going,
    wanted: wantedNow,
    startable,
    installedPlace,
    /* A module that is not registered (uninstalled; its containers say so) runs no pinned version. */
    reconcileVersions: (now, mayStart) => {
      const canvases = listCanvases(db).map((canvas) => ({ ...canvas, placements: canvas.placements.filter((p) => registered.has(p.i)) }))
      versionRuns.reconcile(pinUses(canvases), pinsNeeded(canvases, new Set(openness.every(now))), mayStart)
    },
    whileStopped: moduleUpdate.whileStopped,
    spokenName,
  })

  /** Every fact the policy is allowed to consider, gathered in one place (`Supervisor.standings`). */
  function standings(presences: readonly Presence[], now: number): Standing[] {
    return supervisor.standings(presences, now)
  }

  /** Run one module's script because a kehikko somebody has open needs it (`Supervisor.begin`). */
  function begin(id: string, why?: string): void {
    supervisor.begin(id, why)
  }

  /** Decide and act, from a sweep already in hand (`Supervisor.govern`). */
  function govern(presences: readonly Presence[], mayStart = true): void {
    supervisor.govern(presences, mayStart)
  }

  /**
   * A module the app installed runs its repository's releases.
   *
   * Installed modules (`installs.ts`) live in a folder this host owns and nobody
   * works in. It runs the newest release this host can run — its tags fetched,
   * and the newer release's tag checked out — so what the app runs is what was
   * released (`moduleReleases.ts`). A repository with no release yet is brought
   * level with `main` instead, fast-forward only, as before releases.
   *
   * A start never waits for that. The copy starts as it is; the check runs beside
   * it (`releaseWait.ts`), and a newer release it finds is put in place when the
   * module next stops (`whileStopped`) or is restarted (`restart`), or when the
   * person presses Update. A module that is running is never changed under the
   * person using it. `update` refuses a copy with changes of its own, and then
   * the copy stays as it is and the log says why.
   */
  const releases = new ReleaseWaits({
    check: async (place) => {
      startup.mark('first release check begins')
      const before = auto.mark()
      const reading = await readCheckout(place, true)
      startup.mark('first release check done')
      /* The same reading decides "Keep modules up to date automatically": no check of its own. */
      void auto.found([reading], before)
      return foundIn(reading)
    },
    apply: moduleUpdate.level,
    log: (line) => console.log(line),
  })

  /** `startable`, with an installed copy given the host's own Bun first on its PATH; a checkout is left as it is. */
  function startable(registration: Registration | null): Startable {
    return withOwnBun(startableAsIs(registration), !!registration?.dir && isInstalled(registration.dir))
  }

  /** An installed module's place, with the follower that reads its releases; null for anything else. */
  function installedPlace(id: string): Place | null {
    const dir = registered.get(id)?.dir
    return dir && isInstalled(dir) ? { id, name: knownName(id) ?? id, dir, releases: follower, build: buildPlace, bundles, gitCopy: gitCopyOf } : null
  }

  /** Whether a registered module is an installed copy. */
  function isInstalledId(id: string): boolean {
    const dir = registered.get(id)?.dir
    return !!dir && isInstalled(dir)
  }

  /**
   * "Keep modules up to date automatically" (`autoUpdates.ts`). Handed what the
   * checks that already run read; puts an update in place through the same
   * `updateModule` a press runs, so the restart rules are a press's. What it
   * waits for — off screen, stopped — is decided again whenever `act` runs.
   */
  /** How many automatic updates go at once (`AutoUpdates`): as many as installs and updates have slots (`jobSteps.ts`). */
  const AUTO_UPDATES_AT_ONCE = SLOTS
  const auto = new AutoUpdates({
    on: () => readAutoUpdates(db),
    facts(id) {
      const registration = registered.get(id)
      if (!registration) return null
      return {
        name: knownName(id) ?? id,
        installed: isInstalledId(id),
        pinned: pinSummary(listCanvases(db))[id]?.versions ?? [],
        running: nursery.holds(id) || answeredBy.has(id),
        onScreen: neededNow().has(id),
        holdsShells: holdsShells({ id, holds: sweeper.holdsSaid.get(id) }),
        kept: registration.keep === true,
        busy: progress.has(id) || inHand.has(id) || releases.applying(id) || builds.busy(id),
      }
    },
    /* Only its own process says which programs are its: not one it shares. */
    live: (id) => liveSessions({ url: registered.get(id)?.url ?? null, pid: nursery.shares(id) ? null : nursery.pidOf(id) }),
    ...(deps.pageSays ? { page: deps.pageSays } : {}),
    apply: (id) => because('auto-update puts a release in place', () => moduleUpdate.applyAutomatically(id)),
    changed: () => wakes.updatesChanged(),
    steppedBack: (_id, name, to) => tellSteppedBack(name, to),
    log: (line) => console.log(line),
    /* A restart that brings several modules along puts them on their releases side by side. */
    atOnce: AUTO_UPDATES_AT_ONCE,
  })

  /**
   * The host's first moments (`supervisor/boot.ts`): at host start, with "Keep modules up to date
   * automatically" on, an installed copy is held back until its own copy was read, those on screen
   * first; and a release check waits until the open kehikko is up, or `DEFER_FOR_MS` after this host
   * began.
   */
  const boot = new BootWindow<Swept>({
    autoUpdates: readAutoUpdates(db),
    isInstalled: isInstalledId,
    registered: () => registered.keys(),
    installedPlace,
    readCheckout: (place) => readCheckout(place, false),
    /* Queued synchronously: from here `auto.pending` holds it back. */
    found: (reading) => void auto.found([reading]),
    wanted: () => wantedNow(),
    seen: () => sweeper.seen,
    notice: (presences, now) => supervisor.notice(presences, now),
    govern: (presences) => govern(presences),
    told: async (view) => wakes.registryChanged(await pageView(view)),
    check: (place) => void releases.started(place),
    startup,
  })
  boot.start()

  /**
   * Installed modules are built once, here, at install and at update — never at
   * a start — and one at a time. See `moduleBuilds.ts`. A module somebody
   * registered from their own checkout is never built: it keeps Vite.
   */
  const builds = new ModuleBuilds({
    build: (copy, options) => runBuild(copy, { ...options, log: buildLog(copy.id) }),
    head: (dir) => headOf(dir),
    stamp: (dir, commit) => builtAt(dir, commit),
    hasScript: (dir) => adoptedReadyBuilt(dir),
    async running({ id, dir }) {
      const registration = registered.get(id)
      /* A copy staged beside the installed one (`gitCopy` in `installs.ts`) is a folder nothing runs: built now, never put off. */
      if (registration?.dir && !isUnder(dir, registration.dir)) return false
      /* A process that started from source, its build missing, never reads dist/: built beside it (`unbuiltStarts.ts`, #782). */
      if (unbuilt.fromSource(id)) return false
      if (nursery.holds(id)) return true
      /* Through the kept manifests: the backfill asks this of every installed copy. */
      return registration ? (await manifests.read(registration)).reached : false
    },
    unable: () =>
      whyNoBuilds(async () => {
        const ran = await runQuietly(['bun', '--version'])
        return ran.ok ? ran.out : null
      }),
    logOf: (id) => logFile(id),
    log: (line) => console.log(line),
    changed: () => wakes.registryChanged(),
    /* A start put off while its module was being built happens now. */
    finished: (id) => {
      if (!registered.has(id)) return
      void sweep()
        .then((view) => govern(view.presences))
        .catch(() => null)
    },
  })

  /* An installed copy started without its build: warned once per commit, shown in the Updates menu, built now beside it (#782). */
  const unbuilt = new UnbuiltStarts({ head: headOf, adopted: adoptedReadyBuilt, builtAt, failedAt: (id, commit) => builds.failure(id)?.commit === commit, build: (copy) => builds.build(copy), warn: (line) => console.warn(line) })
  /** Every build that did not finish, and every copy running without its build, for the Updates menu. */
  const buildProblems = { said: () => ({ ...unbuilt.said(), ...builds.said() }) }

  /** The module's log, made ready to be appended to; null when it cannot be. */
  function buildLog(id: string): string | null {
    const file = logFile(id)
    try {
      readyLog(file)
      return file
    } catch {
      return null
    }
  }

  /** An installed copy, built for the commit it is on now: the `build` of its `Place`. */
  function buildPlace(place: Place) {
    return builds.build({ id: place.id, name: place.name, dir: place.dir })
  }

  /** Whether a module's page is served ready-built once it is updated: an installed copy with a `build` script. */
  function readyBuilt(dir: string): boolean {
    return isInstalled(dir) && adoptedReadyBuilt(dir)
  }

  /**
   * The pass over the installed copies, once per start, and how a copy runs, for its details. See
   * `buildPass.ts`.
   */
  const copiesPass = buildPass({
    registered,
    knownName,
    isInstalled,
    builds,
    nursery,
    starting,
    wantedNow,
    versionRuns,
    materialiser,
    pinned: () => new Set(pinUses(listCanvases(db)).keys()),
    versions: VERSIONS,
    installs: installsDir,
    run: runQuietly,
    startup,
  })

  /** Stop a module this host holds, on purpose: its exit is not news (`Processes.halt`). */
  function halt(id: string): ReturnType<Nursery['stop']> {
    return processes.halt(id)
  }

  return {
    states,
    starting,
    sleeping,
    stoppedByPerson,
    failures,
    working,
    inHand,
    theirs,
    progress,
    updateCancels,
    staleness,
    processes,
    restartHold,
    moduleInFlight,
    restarts,
    moduleUpdate,
    supervisor,
    standings,
    begin,
    govern,
    releases,
    startable,
    auto,
    boot,
    builds,
    buildProblems,
    buildPlace,
    copiesPass,
    halt,
    /** The modules run as Workers, each with its last beat (`SharedRuntime.stats`); empty while the switch is off. */
    workerStats: () => shared?.stats() ?? Promise.resolve([]),
    /** The same without waiting, as last read (`SharedRuntime.latest`): what `traffic.read` answers with. */
    workersNow: () => shared?.latest() ?? [],
  }
}
