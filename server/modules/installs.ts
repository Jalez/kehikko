import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { PACKAGE_VERSION } from 'kehikot-module-protocol'

import { HOST_REPO, meetsProtocol, officialOf, type Official } from './official.ts'
import { buildBun, markInstalled } from './moduleBuilds.ts'
import { isBundle } from './moduleBundles.ts'
import { Cancelled, gitFraction, type Job, type StepName } from '../base/jobSteps.ts'
import { firstAppWith, installRefusedSaid } from '../../src/shared/worksWith.ts'
import { type Installable, portFor, portForMine, repoSaid, remoteSaid, idTaken } from './installPorts.ts'
import { type Deps, INSTALL_TIMEOUT_MS, prepareCheckout, installSources } from './installSources.ts'
export { type Deps } from './installSources.ts'
export { type Installable, MINE_PORT_FLOOR, portFor, minePort, portForMine, hostOf, repoSaid, remoteSaid } from './installPorts.ts'

/**
 * Installing a module from a list: clone it, install it, register it.
 *
 * Two lists feed it, and both go through the one path below (`begin`): the
 * official list, and the person's own "My modules" (`myModules.ts`). An entry
 * from either is cloned, put on its newest release (or left on `main` when it
 * has none yet), installed, built when it can be (`moduleBuilds.ts`),
 * registered, moved to a newer release before it starts (`moduleReleases.ts`)
 * and removed the same way; the only differences are where
 * its repository may be (a personal one may be on a GitLab) and the port it is
 * first given (a personal one never takes a port the official list names).
 *
 * ## What "installed" means here
 *
 * The same thing it means for a module somebody set up by hand: a checkout on
 * this machine and a registration file naming it. Nothing is special about a
 * module the host installed — it is swept, started, stopped, updated and
 * removed from a kehikko like any other, which is why this file ends at the
 * registration and everything after it is code that already existed.
 *
 * ## Where it goes
 *
 * A directory the host owns under the machine directory (`installsDir`), one
 * folder per module id. Never beside somebody's projects and never into a
 * working copy: a person who already has the repository cloned registers that
 * checkout themselves, and the list then shows it as installed.
 *
 * ## What may be installed
 *
 * Only an entry on the official list, named by id. The repository, the
 * directory and the port all come from the list in this process; nothing in a
 * request is ever joined into a path or handed to git.
 *
 * The list is the one the host was built with under the one published now
 * (`officialSource.ts`), so it can change while the host runs. Two things
 * follow, and both are refusals:
 *
 *  - An entry may ask for a newer protocol package than this host has. It is
 *    listed, says so, and is not installed — by the page or by a request.
 *  - An entry may come to name another repository than the one a module on
 *    this machine was cloned from. NOTHING is repointed: a registered module
 *    is never installed over, and a clone left in the way that is not the
 *    entry's repository is never cloned over or pulled into (both below). The
 *    list only says that the two differ (`from`), so a person can see it.
 *
 * ## Why it is a job and not a request
 *
 * A clone and a dependency install take as long as a network takes. The press
 * starts the job and returns; the page reads how far it has got with the list.
 * A failure is kept, as a sentence, until the next press tries again.
 */

export type Step = 'cloning' | 'installing' | 'preparing' | 'registering'

export type Installing = { state: 'installing'; step: Step } | { state: 'failed'; why: string }

/** One line of the list as the page receives it. */
export interface Listed extends Installable {
  installed: boolean
  install?: Installing
  /** Set when the entry asks for a newer protocol package than this host has: what it asks for, and what this host has. */
  newer?: { protocol: string; has: string }
  /** Set for an installed module whose checkout is of another GitHub repository than the entry names: that repository. */
  from?: string
}
/** How long opening the list waits for a fresh one before answering with what there is. */
const REFRESH_WAIT_MS = 1500

export function installDesk(deps: Deps) {
  const jobs = new Map<string, Installing>()

  const { unmet, entries, list, listOf } = installListing(deps, jobs)

  const { register } = registrationWriter(deps, entries)
  async function work(entry: Installable, job: Job | null, registers = true): Promise<void> {
    /* Its turn first: a few run at once, and the rest say how many are ahead. */
    const release = job && deps.steps ? await deps.steps.slots.take(job) : () => {}
    try {
      await steps(entry, job, registers)
    } finally {
      release()
    }
  }

  const { fromBundle, gitCopy } = installSources(deps)

  const { steps } = installSteps(deps, jobs, fromBundle, register)

  /**
   * A release copy of an entry at `installed/<id>/`, for a module registered from somewhere else
   * that is to run from its release (`development.ts`): the install's own steps — the ready-built
   * bundle, or git when the release has none — and nothing registered. A bundle already there is
   * used as it is. Resolves when the copy is ready, or with why it is not.
   */
  async function copy(entry: Installable): Promise<{ ok: true } | { ok: false; why: string }> {
    const dir = join(deps.root, entry.id)
    if (existsSync(dir) && isBundle(dir)) return { ok: true }
    const newer = unmet(entry)
    if (newer) return { ok: false, why: installRefusedSaid(entry.name, newer) }
    if (busy(entry.id)) return { ok: false, why: `${entry.name} is being installed already.` }
    jobs.set(entry.id, { state: 'installing', step: 'cloning' })
    const job = deps.steps?.begin(entry.id, entry.name, 'install') ?? null
    try {
      await work(entry, job, false)
      job?.done()
      return { ok: true }
    } catch (error) {
      const why = error instanceof Cancelled ? cancelledSaid(entry.name, error.step) : (error as Error).message
      job?.fail(why)
      return { ok: false, why }
    } finally {
      jobs.delete(entry.id)
    }
  }

  const { install, begin, busy, forget } = installJobs(deps, jobs, entries, unmet, work)

  /** `/host/official` (the list) and `/host/official/install`; null for any other request. */
  async function route(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname === '/host/official' && request.method === 'GET') {
      /* Somebody opened the list: ask where it is published, unless that was
         done a moment ago, and wait only briefly — a slow network delays
         nothing but the newest entries, which the next opening has. */
      if (deps.source) await Promise.race([deps.source.refresh(), new Promise((done) => setTimeout(done, REFRESH_WAIT_MS))])
      return reply({ modules: await list(), ...(deps.source ? { list: { ...deps.source.standing(), repo: `https://github.com/${HOST_REPO}` } } : {}) })
    }
    if (url.pathname === '/host/official/install' && request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { module?: unknown } | null
      if (!body || typeof body.module !== 'string' || body.module.length > 64) {
        return reply({ error: 'An install names one module on the official list.' }, 400)
      }
      const started = await install(body.module)
      return started.ok ? reply(started, 202) : reply({ error: started.why }, started.status)
    }
    return null
  }

  return { list, listOf, install, begin, busy, forget, route, gitCopy, copy }
}

export type InstallDesk = ReturnType<typeof installDesk>

/** What a cancelled install says: where it stopped, and that pressing Install again starts over. */
export function cancelledSaid(name: string, step: StepName): string {
  const at = step === 'queued' ? 'before it started' : `while ${STEP_DOING[step] ?? 'installing'}`
  return `Installing ${name} was cancelled ${at}. Nothing was registered; press Install to try again.`
}

const STEP_DOING: Partial<Record<StepName, string>> = {
  fetching: 'fetching it',
  cloning: 'downloading it',
  checkout: 'checking out its release',
  unpacking: 'checking and unpacking it',
  installing: 'installing its dependencies',
  building: 'building its page',
}

export type Begun = { ok: true; install: Installing | null } | { ok: false; why: string; status: number }

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function installListing(deps: Deps, jobs: Map<string, Installing>) {
  const entries = () => (typeof deps.list === 'function' ? deps.list() : deps.list)
  const appFor = (need: string): { app?: string } => {
    const app = firstAppWith(need, deps.apps?.())
    return app ? { app } : {}
  }
  const unmet = (entry: Official) => (meetsProtocol(entry.protocol, deps.protocol) ? null : { protocol: entry.protocol!, has: deps.protocol ?? PACKAGE_VERSION, ...appFor(entry.protocol!) })

  /* The repository a checkout is of, asked once per directory: it is read to
     SAY something, never to decide where anything is fetched from. */
  const origins = new Map<string, string | null>()
  async function originOf(dir: string): Promise<string | null> {
    if (!origins.has(dir)) {
      const remote = await deps.run(['git', '-C', dir, 'remote', 'get-url', 'origin']).catch(() => null)
      origins.set(dir, remote?.ok ? remoteSaid(remote.out) : null)
    }
    return origins.get(dir) ?? null
  }

  /** Each entry as the page reads it: installed or not, how an install is going, what it needs. */
  async function listOf(these: readonly Installable[]): Promise<Listed[]> {
    const here = new Map((await deps.registered()).map((one) => [one.id, one]))
    return Promise.all(
      these.map(async (entry) => {
        const registered = here.get(entry.id)
        const installed = registered !== undefined
        const install = installed ? undefined : jobs.get(entry.id)
        const newer = installed ? null : unmet(entry)
        const origin = registered?.dir ? await originOf(registered.dir) : null
        const from = origin && origin.toLowerCase() !== repoSaid(entry).toLowerCase() ? origin : null
        return { ...entry, installed, ...(install ? { install } : {}), ...(newer ? { newer } : {}), ...(from ? { from } : {}) }
      }),
    )
  }

  const list = (): Promise<Listed[]> => listOf(entries())
  return { unmet, entries, list, listOf }
}

function registrationWriter(deps: Deps, entries: ReturnType<typeof installListing>['entries']) {
  /** Write the registration naming `dir`, unless somebody registered the module meanwhile. */
  async function register(entry: Installable, dir: string): Promise<void> {
    const registered = await deps.registered()
    /* Registered by somebody else while this ran: theirs stands. */
    if (registered.some((one) => one.id === entry.id)) return
    const taken = registered.flatMap((one) => (one.port === null ? [] : [one.port]))
    /* A personal module never takes a port the official list names, installed or not. */
    const port = entry.mine ? portForMine(entry, taken, entries().map((one) => one.port)) : portFor(entry, taken)
    mkdirSync(deps.registry, { recursive: true })
    const file = join(deps.registry, `${entry.id}.json`)
    /* Written beside the target and renamed into place, so a sweep never reads
       half a registration. The shape is the one the protocol's `registerAt`
       writes, and the module's own start script rewrites `url` if it has to
       move to another port. */
    const tmp = `${file}.installing-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify({ url: `http://127.0.0.1:${port}`, dir }, null, 2)}\n`)
    renameSync(tmp, file)
  }
  return { register }
}

function installSteps(deps: Deps, jobs: Map<string, Installing>, fromBundle: ReturnType<typeof installSources>['fromBundle'], register: ReturnType<typeof registrationWriter>['register']) {
  async function steps(entry: Installable, job: Job | null, registers = true): Promise<void> {
    const dir = join(deps.root, entry.id)
    const step = (now: Step) => jobs.set(entry.id, { state: 'installing', step: now })
    if (await fromBundle(entry, dir, job)) {
      if (!registers) return
      step('registering')
      return register(entry, dir)
    }
    /* The page's steps: each throws once Cancel was pressed, so the install stops there. */
    const to = (now: StepName, detail: string | null = null) => job?.to(now, detail)
    const watch = job ? job.watch(gitFraction) : undefined
    const plain = job ? job.watch() : undefined
    const cancelled = () => job?.signal.aborted === true

    step('cloning')
    to(existsSync(dir) ? 'fetching' : 'cloning')
    const stale = await prepareCheckout(deps, entry, dir, watch, cancelled)

    /* Modules run their releases: the newest one this host can run, checked
       out before anything is installed. A repository with no release yet
       stays on main. */
    if (deps.releases) {
      to('checkout')
      const settled = await deps.releases.settle({ id: entry.id, name: entry.name, dir })
      if (!settled.ok) throw new Error(`${entry.name} was cloned, and ${settled.why}`)
      if (settled.tag) to('checkout', settled.tag)
    }

    step('installing')
    to('installing')
    /* Kehikot's own Bun, as the builds use: the modules' lockfiles are written
       by it, and another Bun on the person's PATH may read the same lockfile as
       needing changes. Frozen stays frozen; a mismatch is told, not papered over. */
    const own = (deps.bun ?? buildBun)()
    const installed = await deps.run([own.bun, 'install', '--frozen-lockfile'], { cwd: dir, env: own.env, timeoutMs: INSTALL_TIMEOUT_MS, watch: plain })
    if (cancelled()) throw new Cancelled('installing')
    if (!installed.ok) {
      const old = stale ? ` — and the clone, left by an earlier attempt, could not be brought up to date first: ${stale}` : ''
      deps.log?.(`kehikko: ${entry.id}: bun install --frozen-lockfile failed in ${dir} with Bun ${Bun.version}: ${installed.why}`)
      throw new Error(`${entry.name} was cloned, and its dependencies could not be installed with Kehikot's own Bun ${Bun.version} (bun install --frozen-lockfile; the lockfile is not rewritten): ${installed.why}${old}`)
    }
    /* As the module's run.sh marks an install of its own, so its first start does not install again. */
    markInstalled(dir)

    /* Built here, at its release, before anything can start it: its run.sh
       then serves the build. A build that does not finish is not an install
       that failed — the module runs from source, and the host's log says why. */
    if (deps.build) {
      step('preparing')
      to('building')
      await deps.build({ id: entry.id, name: entry.name, dir }).catch(() => null)
    }

    if (!registers) return
    step('registering')
    await register(entry, dir)
  }
  return { steps }
}

function installJobs(deps: Deps, jobs: Map<string, Installing>, entries: ReturnType<typeof installListing>['entries'], unmet: ReturnType<typeof installListing>['unmet'], work: (entry: Installable, job: Job | null, registers?: boolean) => Promise<void>) {
  /** Start installing one official module. Returns at once; `list` says how it is going. */
  async function install(id: string): Promise<Begun> {
    const entry = officialOf(id, entries())
    if (!entry) return { ok: false, why: `${id} is not on the official module list, so there is nothing to install.`, status: 404 }
    return begin(entry)
  }

  /**
   * Start installing an entry from either list — the one path both take.
   * Returns at once; `listOf` says how it is going. The entry is the caller's,
   * read from its own list by id, never a request's.
   */
  async function begin(entry: Installable): Promise<Begun> {
    const taken = idTaken(entry, await deps.registered())
    if (taken) return { ok: false, why: taken, status: 409 }
    const newer = unmet(entry)
    if (newer) {
      return { ok: false, why: installRefusedSaid(entry.name, newer), status: 409 }
    }
    const running = jobs.get(entry.id)
    if (running?.state === 'installing') return { ok: true, install: running }

    jobs.set(entry.id, { state: 'installing', step: 'cloning' })
    const job = deps.steps?.begin(entry.id, entry.name, 'install') ?? null
    void work(entry, job).then(
      () => {
        jobs.delete(entry.id)
        job?.done()
        deps.installed?.(entry.id)
      },
      (error: unknown) => {
        const why = error instanceof Cancelled ? cancelledSaid(entry.name, error.step) : (error as Error).message
        jobs.set(entry.id, { state: 'failed', why })
        job?.fail(why)
      },
    )
    return { ok: true, install: jobs.get(entry.id) ?? null }
  }

  /** Whether an install of this id is running now. */
  const busy = (id: string): boolean => jobs.get(id)?.state === 'installing'

  /** Forget a failed install's sentence: the entry it was for is gone. */
  function forget(id: string): void {
    if (!busy(id)) {
      jobs.delete(id)
      deps.steps?.forget(id)
    }
  }
  return { install, begin, busy, forget }
}
