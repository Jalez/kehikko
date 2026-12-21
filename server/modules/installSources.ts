import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

import type { Official } from './official.ts'
import type { Standing } from './officialSource.ts'
import { buildBun, markInstalled } from './moduleBuilds.ts'
import { INCOMING, sizeSaid, type BundleDesk } from './moduleBundles.ts'
import { buildStaged } from './stagedBuild.ts'
import { Cancelled, gitFraction, type Job, type JobSteps } from '../base/jobSteps.ts'
import type { ReleaseFollower } from './updatePlaces.ts'
import type { Runner } from '../git/versions.ts'
import type { AppProtocol } from '../../src/shared/worksWith.ts'
import { type Installable, hostOf, repoSaid, remoteSaid } from './installPorts.ts'

export interface Deps {
  /** The official list, or how to read it as it stands now. */
  list: readonly Official[] | (() => readonly Official[])
  /** Where a list that changes comes from: asked again when the list is read, and how current it is. */
  source?: { refresh(): Promise<void>; standing(): Standing }
  /** The protocol package this host has; the installed one when not given. */
  protocol?: string
  /** Which protocol each Kehikot app shipped, to say which app a module needs; without it the words say "a newer Kehikot". */
  apps?: () => readonly AppProtocol[] | null
  run: Runner
  /** Where installed modules are cloned. See `installsDir`. */
  root: string
  /** Where registrations are written — the directory this host sweeps. */
  registry: string
  /** What is registered now: each id and the port it answers on, when it names one. */
  registered(): Promise<{ id: string; port: number | null; dir?: string }[]>
  /** Called once a registration has been written, so pages sweep again. */
  installed?(id: string): void
  /**
   * Puts a fresh clone on its newest release before its dependencies are
   * installed (`moduleReleases.ts`). Without it the clone stays on `main`.
   */
  releases?: Pick<ReleaseFollower, 'settle'>
  /**
   * Builds the copy once its dependencies are installed, before it is
   * registered (`moduleBuilds.ts`). Never fatal: a build that does not finish
   * leaves the module to run from source. Without it nothing is built.
   */
  build?(copy: { id: string; name: string; dir: string }): Promise<unknown>
  /** The Bun an install runs with: this host's own (`buildBun`), never the `bun` on the person's PATH. */
  bun?: typeof buildBun
  /** One line of the host's log: the full output of an install that failed. */
  log?(line: string): void
  /**
   * Ready-built bundles (`moduleBundles.ts`): an entry whose newest release
   * this host can run has one is downloaded, checked and unpacked instead of
   * cloned, installed and built. Without it, or for a release with none, the
   * git path below.
   */
  bundles?: BundleDesk
  /**
   * Where each install says how far it has got, step by step, and takes its
   * turn (`jobSteps.ts`). Without it an install still runs, unseen but for
   * `Installing.step`, and does not wait for a turn.
   */
  steps?: JobSteps
}

const CLONE_TIMEOUT_MS = 5 * 60_000
export const INSTALL_TIMEOUT_MS = 10 * 60_000

export async function prepareCheckout(deps: Deps, entry: Installable, dir: string, watch: ReturnType<Job['watch']> | undefined, cancelled: () => boolean) {
  /** Why a clone left by an earlier attempt could not be updated, when it could not. */
  let stale: string | null = null
  if (existsSync(dir)) {
    /* Something is already there. It is used only when it is this module's
       own repository — what an earlier attempt left after cloning and then
       failing to install — and never cloned over or cleared away. */
    const remote = await deps.run(['git', '-C', dir, 'remote', 'get-url', 'origin'])
    if (!remote.ok || remoteSaid(remote.out)?.toLowerCase() !== repoSaid(entry).toLowerCase()) {
      throw new Error(`${dir} already exists and is not a checkout of ${repoSaid(entry)}. Move it away and install again.`)
    }
    /* And brought level with its repository first. The usual reason an
       earlier attempt cloned and then failed is something IN the
       repository — a lockfile this machine's bun will not take — and the
       fix for that arrives as a commit. Installing the old clone again
       would fail the same way for ever, with the fix one pull away.
       Fast-forward only: nothing here is anybody's work, and if it cannot
       fast-forward the install goes on with what is there and says so
       should it then fail. */
    const pulled = await deps.run(['git', '-C', dir, 'pull', '--ff-only', '--quiet', '--progress'], { timeoutMs: CLONE_TIMEOUT_MS, watch })
    if (cancelled()) throw new Cancelled('fetching')
    if (!pulled.ok) {
      /* A clone an earlier attempt already put on a release is detached and
         cannot pull: its tags are fetched instead, and it is put on the
         newest release below. */
      const tags = await deps.run(['git', '-C', dir, 'fetch', '--quiet', '--progress', '--tags', 'origin'], { timeoutMs: CLONE_TIMEOUT_MS, watch })
      if (cancelled()) throw new Cancelled('fetching')
      if (!tags.ok || !deps.releases) stale = pulled.why
    }
  } else {
    mkdirSync(deps.root, { recursive: true })
    /* Over https first, which needs no account for a public repository (and
       uses gh's or glab's credential helper for a private one), and then
       over ssh for a person whose git is set up that way. */
    const host = hostOf(entry)
    const https = await deps.run(['git', 'clone', '--quiet', '--progress', `https://${host}/${entry.repo}.git`, dir], { timeoutMs: CLONE_TIMEOUT_MS, watch })
    if (cancelled()) throw new Cancelled('cloning')
    if (!https.ok) {
      const ssh = await deps.run(['git', 'clone', '--quiet', '--progress', `git@${host}:${entry.repo}.git`, dir], { timeoutMs: CLONE_TIMEOUT_MS, watch })
      if (cancelled()) throw new Cancelled('cloning')
      if (!ssh.ok) throw new Error(`${repoSaid(entry)} could not be cloned: ${https.why}${ssh.why === https.why ? '' : ` Over SSH: ${ssh.why}`}`)
    }
  }
  return stale
}

export function installSources(deps: Deps) {
  /**
   * The ready-built bundle of the newest release this host can run, put at
   * `dir`, when that release has one: true when it was, false when the git path
   * should run instead (no bundle, no release, not on GitHub, or a folder
   * already there — which the git path judges as it always has). A bundle that
   * is there and fails a check is an install that failed, never quietly
   * replaced by something else.
   */
  async function fromBundle(entry: Installable, dir: string, job: Job | null): Promise<boolean> {
    if (!deps.bundles || hostOf(entry) !== 'github.com' || existsSync(dir)) return false
    const source = { id: entry.id, repo: entry.repo }
    const newest = await deps.bundles.newestFor(source)
    if (!newest.tag) return false
    const staged = await deps.bundles.stage(source, newest.tag, job, job?.signal)
    if (job?.signal.aborted) {
      deps.bundles.sweepIncoming(entry.id)
      throw new Cancelled('cloning')
    }
    if (!staged.ok) {
      if (staged.none) return false
      throw new Error(staged.why)
    }
    mkdirSync(deps.root, { recursive: true })
    renameSync(staged.dir, dir)
    deps.log?.(`kehikko: ${entry.id}: installed ${newest.tag} from its ready-built bundle (${sizeSaid(staged.bytes)} downloaded, ${Object.keys(staged.info.files).length + 1} files)`)
    return true
  }

  /**
   * A git copy of `tag` made under `.incoming/`, cloned, installed and built,
   * for an installed bundle whose next release has no bundle: swapped in like
   * one (`Place.gitCopy`). The repository is the list entry's, by id.
   */
  async function gitCopy(entry: Installable, tag: string, job: Job | null, signal?: AbortSignal): Promise<{ ok: true; dir: string } | { ok: false; why: string }> {
    const id = entry.id
    if (!/^v\d+\.\d+\.\d+$/.test(tag)) return { ok: false, why: `${tag} is not a release.` }
    const dir = join(deps.root, INCOMING, `${id}-${tag.slice(1)}-git-${Date.now().toString(36)}`)
    mkdirSync(join(deps.root, INCOMING), { recursive: true })
    job?.say('cloning', tag)
    const cloned = await deps.run(['git', 'clone', '--quiet', '--progress', '--branch', tag, `https://${hostOf(entry)}/${entry.repo}.git`, dir], { timeoutMs: CLONE_TIMEOUT_MS, watch: job ? job.watch(gitFraction) : undefined })
    if (!cloned.ok || signal?.aborted) return { ok: false, why: cloned.ok ? 'cancelled' : `${repoSaid(entry)} ${tag} could not be cloned: ${cloned.why}` }
    job?.say('installing')
    const own = (deps.bun ?? buildBun)()
    const installed = await deps.run([own.bun, 'install', '--frozen-lockfile'], { cwd: dir, env: own.env, timeoutMs: INSTALL_TIMEOUT_MS, watch: job ? job.watch() : undefined })
    if (!installed.ok) return { ok: false, why: `${entry.name} ${tag}'s dependencies could not be installed: ${installed.why}` }
    markInstalled(dir)
    /* Built here, or not swapped in: a copy with no build would start in development mode. The installed one stays. */
    const unbuilt = await buildStaged(deps, { id, name: entry.name, dir }, tag, job)
    return unbuilt ? { ok: false, why: unbuilt } : { ok: true, dir }
  }
  return { fromBundle, gitCopy }
}
