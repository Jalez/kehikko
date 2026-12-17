import type { Database } from 'bun:sqlite'
import { homedir } from 'node:os'

import { steppedBackSaid, type ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { nameFromId } from '../../src/shared/skills.ts'
import { mapAtOnce } from '../base/atOnce.ts'
import { recordedFor, readDataVersions } from '../base/dataVersions.ts'
import type { Job, JobSteps } from '../base/jobSteps.ts'
import { appProtocolsFile, installsDir, myModulesFile, officialListFile, updateFeedFile } from '../base/machineDirs.ts'
import type { StartupTimeline } from '../base/startupTimeline.ts'
import type { githubGateway } from '../git/github.ts'
import type { githubAccount } from '../git/githubAccount.ts'
import { run as runQuietly, type TagLister } from '../git/versions.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { listCanvases } from '../projects/canvases.ts'
import { known } from '../projects/known.ts'
import { listProjects } from '../projects/projects.ts'
import { storageDesk } from '../projects/storage.ts'
import { appProtocolSource, appProtocolsOn } from './appProtocols.ts'
import { developmentDesk, pointRegistrationAt } from './development.ts'
import { look, type Presence } from './discover.ts'
import { installDesk } from './installs.ts'
import { bundleDesk } from './moduleBundles.ts'
import { releaseFollower } from './moduleReleases.ts'
import { readMine, myModulesDesk } from './myModules.ts'
import { HOST_REPO, OFFICIAL, RETIRED, type Official } from './official.ts'
import { listUrl, officialSource } from './officialSource.ts'
import { pinSummary } from './pins.ts'
import { proposalDesk } from './proposals.ts'
import { readRegistrations, registryDir, type Registration } from './registrations.ts'
import { BY as HOST_BY } from './retired.ts'
import { feedUrl, updateFeed } from './updateFeed.ts'
import type { Place } from './updatePlaces.ts'
import { LOCAL_AT_ONCE, readCheckout } from './updates.ts'
import { sayOnce } from '../inbox/machineHome.ts'

/** What the catalog reads of the rest of the host. What is made after it is reached through these, at the moment it is used. */
export interface CatalogDeps {
  db: Database
  /** The projects the person is looking at: where a line about this computer is said, once (`sayOnce`). */
  where: () => readonly number[]
  /** Where this host's own code lives, or null when bundled (`HOST_DIR` in `server.ts`). */
  hostDir: string | null
  registered: ReadonlyMap<string, Registration>
  /** A module's presence as the last sweep read it. */
  presenceOf: (id: string) => Presence | undefined
  /** An installed copy, under the installs directory (`isInstalled` in `server.ts`). */
  isInstalled: (dir: string) => boolean
  /** A registration's port, or null when its address names none. */
  portOf: (url: string) => number | null
  account: Pick<ReturnType<typeof githubAccount>, 'run'>
  github: Pick<ReturnType<typeof githubGateway>, 'ghValue' | 'raw'>
  /** The tags of a repository, through the person's own git (`TagLister`). */
  tags: Pick<TagLister, 'tags'>
  /** An installed copy built for the commit it is on (`buildPlace`), and one built before it is registered (`builds.build`). */
  buildPlace: NonNullable<Place['build']>
  build: Parameters<typeof installDesk>[0]['build']
  /** Moving a module between Kehikot's releases and the person's folder (`restarts.moveModule`). */
  move: Parameters<typeof developmentDesk>[0]['move']
  /** Stopping a module this host holds (`halt`). */
  stop: Parameters<typeof myModulesDesk>[0]['stop']
  inbox: Inbox
  wakes: { registryChanged(): void; inboxChanged(project: number, rev: number): void }
  jobSteps: JobSteps
  startup: StartupTimeline
}

/**
 * The modules this host can offer and run releases of: the official list, "My modules", installing,
 * Kehikko development and proposing, the signed update feed, the ready-built bundles, the release
 * follower, the app releases' protocols and the storage overview — and the places updates are read at.
 * Made once, at the point of start `server.ts` makes it; what each reads is said where it is made.
 */
export function catalogOf(deps: CatalogDeps) {
  const { db, registered, isInstalled, account, github, inbox, wakes } = deps
  const HOST_DIR = deps.hostDir

  /**
   * The host (when it is a checkout), then every registered module that names a
   * directory. An installed module (`installed/<id>/`) runs its releases, so its
   * place carries the follower that reads them (`moduleReleases.ts`); a module
   * registered from somebody's own checkout follows its branch as before.
   */
  function updatePlaces(): Place[] {
    const places: Place[] = HOST_DIR ? [{ id: 'host', name: 'kehikko host', dir: HOST_DIR }] : []
    for (const registration of registered.values()) {
      if (registration.dir) places.push(placeOf(registration.id, registration.dir))
    }
    return places
  }

  /** A module's name as a person reads it in a sentence: as it calls itself, else from its id ("Notes"), never the id. */
  function spokenName(id: string): string {
    return knownName(id) ?? nameFromId(id)
  }

  /** A module's name as it calls itself, else as the official list does; null when neither knows it. */
  function knownName(id: string): string | null {
    return deps.presenceOf(id)?.name ?? deps.presenceOf(id)?.module?.name ?? official.current().find((one) => one.id === id)?.name ?? null
  }

  /** One module's place: named as it calls itself when that is known, with its releases when it is installed. */
  function placeOf(id: string, dir: string): Place {
    const name = knownName(id) ?? id
    return { id, name, dir, ...(isInstalled(dir) ? { releases: follower, build: deps.buildPlace, bundles, gitCopy: gitCopyOf } : {}) }
  }

  /** Every installed module's copy as it is now (with `only`, that module's alone): no fetch, and none that could not be read. */
  async function installedCopies(signal?: AbortSignal, only?: string): Promise<{ place: Place; release: ModuleRelease | undefined; commit: string }[]> {
    const places = [...registered.values()].flatMap((registration) =>
      registration.dir && isInstalled(registration.dir) && (only === undefined || registration.id === only) ? [placeOf(registration.id, registration.dir)] : [],
    )
    /* A few at once. What's new reads one module again when the host says it moved (`only`), and every copy only when it opens. */
    const read = await mapAtOnce(places, LOCAL_AT_ONCE, async (place) => {
      const reading = await readCheckout(place, false, signal).catch(() => null)
      return reading && !('error' in reading) ? [{ place, release: reading.release, commit: reading.commit }] : []
    })
    return read.flat()
  }

  /**
   * Which release each installed module runs. The tags come through the
   * person's own git (and so their credentials, for a private repository), cached
   * by `tagLister`; a list entry's `protocol` — official, or one of "My
   * modules" — still applies to every release of it.
   */
  const follower = releaseFollower({
    run: runQuietly,
    tags: { tags: (url, fresh) => deps.tags.tags(url, fresh) },
    entryProtocol: (id) =>
      official.current().find((one) => one.id === id)?.protocol ?? readMine(myModulesFile()).modules.find((one) => one.id === id)?.protocol,
    /* Which Kehikot each release works with ("Works with Kehikot 0.1.39 and later"). */
    apps: () => appProtocols.apps(),
    /* What a step back to an older release must respect: the data format recorded for the module
       in any project, the versions containers pin it to, and `keep`. See `pickStepBack`. */
    stepBack: (id) => ({
      recorded: listProjects(db).reduce<number | null>((high, project) => {
        const one = recordedFor(readDataVersions(project.path), id)
        return one !== null && (high === null || one > high) ? one : high
      }, null),
      pinned: pinSummary(listCanvases(db))[id]?.versions ?? [],
      kept: registered.get(id)?.keep === true,
    }),
  })

  /** An installed module's list entry, official first, then the person's own: where its repository is. */
  function entryOf(id: string): (Official & { host?: string; mine?: boolean }) | null {
    return official.current().find((one) => one.id === id) ?? readMine(myModulesFile()).modules.find((one) => one.id === id) ?? null
  }

  /* The signed update feed: every official module's releases, pins and notes lines in one file,
     asked for only when somebody checks for updates. See `updateFeed.ts`, which also says what it trusts. */
  const feed = updateFeed({ url: feedUrl(), cache: updateFeedFile(), log: (line) => console.log(line) })

  /**
   * Ready-built bundles (`moduleBundles.ts`): installs and updates download the
   * release's bundle when it has one, from the repository the module's list
   * entry names — on GitHub only, never from a request.
   */
  const bundles = bundleDesk({
    root: installsDir(),
    repoOf: (id) => {
      const entry = entryOf(id)
      return entry && (entry.host ?? 'github.com') === 'github.com' ? entry.repo : null
    },
    tags: { tags: (url, fresh) => deps.tags.tags(url, fresh) },
    login: async () => {
      const ran = await runQuietly(['gh', 'auth', 'token', '--hostname', 'github.com'], { timeoutMs: 5_000 })
      return ran.ok && ran.out ? ran.out : null
    },
    feed,
    entryProtocol: (id) => entryOf(id)?.protocol,
    apps: () => appProtocols.apps(),
    log: (line) => console.log(line),
  })

  /** A git copy of a release for an installed bundle whose release has no bundle (`Place.gitCopy`). */
  function gitCopyOf(place: Place, tag: string, job: Job | null, signal?: AbortSignal) {
    const entry = entryOf(place.id)
    if (!entry) return Promise.resolve({ ok: false as const, why: `${place.name} is on no module list, so where its releases are is not known.` })
    return installs.gitCopy(entry, tag, job, signal)
  }

  /** Where a line about this computer is said: once, in its home (`sayOnce`), never in every project. */
  const once = { inbox, where: deps.where, changed: (project: number, rev: number) => wakes.inboxChanged(project, rev) }

  /**
   * An installed copy was moved back on its own to a release this Kehikot runs: said once, by the host, as done
   * and low priority. About this computer, so in ONE project (`sayOnce`).
   */
  function tellSteppedBack(name: string, to: string): void {
    sayOnce(once, HOST_BY, steppedBackSaid(name, to), 'low')
  }

  /* Which protocol each Kehikot app release shipped: the `app-v*` tags of this
     host's repository and each one's `package.json`, read at most daily, the last
     good mapping kept on disk. Asked here and when somebody checks for updates —
     never on a timer. See `appProtocols.ts`. */
  const appProtocols = appProtocolSource({
    run: runQuietly,
    cache: appProtocolsFile(),
    on: appProtocolsOn(),
    gh: (path) => github.ghValue(path),
    fetch: (url, init) => github.raw(url, init),
    log: (line) => console.log(line),
  })
  void appProtocols.refresh().finally(() => deps.startup.mark('app protocols read'))

  /* The official module list as it stands now: the one this host was built with,
     under the one published on this repository's `main`. Asked for here, once,
     and again when somebody opens the list or checks for updates — never on a
     timer. Nothing waits for it and nothing fails with it. See
     `officialSource.ts`, which also says who that trusts. */
  const official = officialSource({
    builtIn: OFFICIAL,
    builtInRetired: RETIRED,
    url: listUrl(),
    cache: officialListFile(),
    log: (line) => console.log(line),
  })
  void official.refresh().finally(() => deps.startup.mark('official list read'))

  /* The storage overview: what every module's data takes in every project, and
     this machine's own Kehikot data. Measured only when asked (the page's Storage
     view, the door's `storage` tool), never at startup; read-only. Modules are
     named by their registration first, then by the official list, so a folder
     left by a module no longer registered still has a name. See `storage.ts`. */
  const storage = storageDesk({
    projects: () => listProjects(db).map((project) => ({ id: project.id, name: project.name, path: project.path, missing: project.missing })),
    modules: async () => {
      const remembered = known(db)
      const registeredIds = (await readRegistrations()).registrations.map((r) => r.id)
      return [
        ...registeredIds.map((id) => ({ id, name: remembered.get(id)?.name ?? official.current().find((one) => one.id === id)?.name ?? id })),
        ...official.current().map((one) => ({ id: one.id, name: one.name })),
      ]
    },
  })

  /* What is on that list, and installing one that is not on this machine yet.
     What is registered is read from the disk at the press, so an install never
     races a sweep's map. See `installs.ts`. */
  const installs = installDesk({
    list: official.current,
    source: official,
    apps: () => appProtocols.apps(),
    run: runQuietly,
    root: installsDir(),
    registry: registryDir(),
    registered: async () =>
      (await readRegistrations()).registrations.map((r) => ({ id: r.id, port: deps.portOf(r.url), dir: r.dir })),
    installed: () => wakes.registryChanged(),
    /* A fresh clone is put on its newest release before it is installed. */
    releases: { settle: (place) => follower.settle(place) },
    /* And built at that release before it is registered (`moduleBuilds.ts`). */
    build: deps.build,
    /* Or, when its release has one, downloaded ready-built instead (`moduleBundles.ts`). */
    bundles,
    log: (line) => console.log(line),
    steps: deps.jobSteps,
  })

  /* "My modules": what the person installs from a repository that is on no
     official list — through the same install path as the official list, from a
     list kept on this machine only. Every write is the page's alone (`PAGE_ONLY`)
     and no MCP tool reaches it. See `myModules.ts`. */
  const mine = myModulesDesk({
    file: myModulesFile(),
    apps: () => appProtocols.apps(),
    official: official.current,
    desk: installs,
    run: account.run,
    git: runQuietly,
    root: installsDir(),
    registry: registryDir(),
    registered: async () => (await readRegistrations()).registrations.map((r) => ({ id: r.id, url: r.url, dir: r.dir })),
    stop: deps.stop,
    changed: () => wakes.registryChanged(),
  })
  /* A checkout somebody put under `installed/` by hand, from a repository on no
     list, is said once at the start; the modules list offers to keep it. */
  void mine
    .adoptable()
    .then((found) => {
      deps.startup.mark('installs scanned')
      for (const one of found) {
        console.log(`kehikko: ${one.id} is installed from ${one.from}, which is on no list; the modules list offers to keep it as one of your modules`)
      }
    })
    .catch(() => {})

  /* "Kehikko development": whether the official modules run from Kehikot's releases or from the
     person's own folders, and the one path that moves a module between the two. Every write is the
     page's alone (`PAGE_ONLY`). See `development.ts`. */
  const development = developmentDesk({
    db,
    official: official.current,
    installsRoot: installsDir(),
    registrations: async () => (await readRegistrations()).registrations.map((r) => ({ id: r.id, dir: r.dir, keep: r.keep === true })),
    nameOf: (id) => knownName(id),
    copy: (entry) => installs.copy(entry),
    move: deps.move,
    point: async (id, dir) => {
      const found = (await readRegistrations()).registrations.find((r) => r.id === id)
      if (!found?.file) return { ok: false, why: `${spokenName(id)} is not registered on this computer any more.` }
      const pointed = pointRegistrationAt(found.file, dir)
      wakes.registryChanged()
      return pointed.ok ? { ok: true } : { ok: false, why: pointed.why }
    },
    tell: (message) => sayOnce(once, HOST_BY, message),
    changed: () => wakes.registryChanged(),
    home: homedir(),
    log: (line) => console.log(line),
  })
  /* Made once the official list has been read, so a module on the published list counts. */
  void official
    .refresh()
    .catch(() => {})
    .then(() => development.boot())
    .catch((error: unknown) => console.log(`kehikko: Kehikko development could not be read: ${String(error)}`))

  /* Proposing a registered module for that list, as an issue in this host's
     repository. See `proposals.ts`. */
  const proposals = proposalDesk({
    list: official.current,
    run: account.run,
    repo: HOST_REPO,
    registration: async (id) => registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id) ?? null,
    manifest: async (id) => {
      const registration = registered.get(id)
      return registration ? ((await look(registration)).module ?? null) : null
    },
    remembered: (id) => known(db).get(id) ?? null,
    mine: (id) => readMine(myModulesFile()).modules.find((one) => one.id === id) ?? null,
    installed: (dir) => isInstalled(dir),
  })

  return {
    updatePlaces,
    spokenName,
    knownName,
    placeOf,
    installedCopies,
    follower,
    entryOf,
    feed,
    bundles,
    gitCopyOf,
    tellSteppedBack,
    appProtocols,
    official,
    storage,
    installs,
    mine,
    development,
    proposals,
  }
}
