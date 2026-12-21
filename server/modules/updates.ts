import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { clearStaleLocks } from '../git/gitLocks.ts'
import type { Job } from '../base/jobSteps.ts'
import { streamed } from '../git/versions.ts'
import type { Checkout, Place, Reading, Swapped } from './updatePlaces.ts'
import { adoptedReadyBuilt, buildBun, markInstalled, type Built } from './moduleBuilds.ts'
import { isBundle } from './moduleBundles.ts'
import { notUpdated, git, readCheckout } from './checkoutReading.ts'
export {
  hasUpdate, LOCAL_AT_ONCE, CANCELLED, releaseAt, headOf, changedBetween, topLevels, readCheckout,
  incomingFiles, blockedBy,
} from './checkoutReading.ts'

export interface Updated {
  ok: true
  checkout: Reading
  /** Files the update changed, relative to the checkout. */
  changed: string[]
  /** Whether `bun install` ran because the dependencies changed. */
  installed: boolean
  /** Why install failed, when it did. The update itself still happened. */
  installFailed: string | null
  /** `bun.lock` held only an install's rewrite and was reset before merging. */
  lockfileReset: boolean
  /** What building the copy came to, for an installed module (`moduleBuilds.ts`); absent for anything else. */
  built?: Built['kind']
  /**
   * It was moved by swapping in a ready-built bundle (or, for a bundle whose
   * next release has none, a git copy made beside it): what was swapped, so the
   * caller rolls back when the new version does not answer, and settles it
   * when it does (`moduleBundles.ts`).
   */
  swapped?: Swapped & { from: string | null; bytes: number | null }
  /**
   * Nothing changed, and nothing failed: the release's bundle is not up yet (asked for again at
   * `again`), or its module could not be stopped and the release goes in at its next restart.
   * Never said as an update made.
   */
  waits?: { for: 'bundle'; again: number } | { for: 'restart' } | { for: 'use' }
}

export type Updating = Updated | { ok: false; why: string; status: number }

/**
 * Bring one checkout level with its upstream, fast-forward only — or, for an
 * installed copy that runs releases, check it out at the newer release's tag
 * (`moduleReleases.ts`). Nothing else moves a checkout.
 *
 * Re-read first, without fetching — the page decided from a reading that may be
 * minutes old, and this must decide from the disk as it is now. When
 * `package.json` or `bun.lock` changed and the checkout uses bun, `bun install`
 * runs, because `run.sh` only installs when `node_modules` is missing and new
 * code beside old dependencies fails in ways that look like anything but that.
 *
 * ## Cancelling
 *
 * Up to the merge, a cancel means nothing changed. From the merge on nothing
 * is cancelled: the code has moved, and stopping halfway would leave new code
 * beside old dependencies, or a module stopped for a restart it never got. A
 * request that closes after the merge is finished anyway.
 *
 * ## The two hooks
 *
 * `merged` is awaited between the merge and the install, with the files that
 * changed — where the caller stops a module that has to be restarted, before
 * its dependencies move under it. `installing` is told when `bun install`
 * starts.
 */
export interface UpdateHooks {
  /** A person pressed for it: a release last found with no bundle is asked again now, not when it is next due (`quietUntil`). */
  pressed?: boolean
  /**
   * `'hold'` from a swap (`how.swap`): the module could not be stopped, so its new version is not
   * put in place under it — it waits (`ReleaseWaits.hold`) for the next restart, which puts it in.
   * `'later'`, likewise only from a swap: somebody came to use it meanwhile, so nothing is touched now.
   */
  merged?(changed: string[], how?: { swap: boolean }): Promise<void | 'hold' | 'later'> | void | 'hold' | 'later'
  installing?(): void
  /** The copy is being built (`Place.build`): "Preparing Terminal…". */
  preparing?(): void
  /** The Bun an installed copy's install runs with; `buildBun` when not given. */
  bun?: typeof buildBun
  /**
   * The page's steps for this update (`jobSteps.ts`): checking out, installing
   * dependencies, building. Its pid is held while `bun install` runs, so Cancel
   * stops that and nothing else; a cancelled install is `installFailed`.
   */
  job?: Job
}

export async function update(place: Place, signal?: AbortSignal, hooks: UpdateHooks = {}): Promise<Updating> {
  /* Never throws: from the merge on nothing is cancelled but a running install. */
  const say = (step: Parameters<Job['to']>[0], detail: string | null = null) => hooks.job?.say(step, detail)
  await clearStaleLocks(place.dir)
  const before = await readCheckout(place, false)
  if ('error' in before) return { ok: false, why: before.error, status: 409 }
  if (before.blocked) return { ok: false, why: `${place.name} was not updated: ${before.blocked}.`, status: 409 }

  /* A ready-built bundle of the target release, when it has one: downloaded and
     checked while the module keeps running, then swapped in. */
  const swapped = await updateBySwap(place, before, signal, hooks)
  if (swapped) return swapped

  const from = await git(place.dir, ['rev-parse', 'HEAD'])
  if (!from.ok) return { ok: false, why: from.why, status: 500 }

  if (signal?.aborted) return { ok: false, why: `Cancelled — ${place.name} was not changed.`, status: 499 }
  /* The lock is install residue, not work: take it back so the merge can move,
     and install afterwards because node_modules may match the discarded lock. */
  const lockfileReset = before.staleLock === true
  if (lockfileReset) {
    const reset = await git(place.dir, ['checkout', '--', 'bun.lock'])
    if (!reset.ok) return { ok: false, why: notUpdated(place, reset, 'could not reset its dependency lock file: '), status: 409 }
  }
  /* A copy that runs releases is checked out at the newer release's tag;
     anything else is fast-forwarded along its branch. */
  const release = before.release && before.release.follows !== 'main' ? before.release.target : null
  say('checkout', release ?? before.upstream)
  const merged = release
    ? await git(place.dir, ['checkout', '--quiet', '--detach', `refs/tags/${release}`])
    : await git(place.dir, ['merge', '--ff-only', '--quiet', '@{u}'])
  if (!merged.ok) return { ok: false, why: notUpdated(place, merged), status: 409 }

  const diff = await git(place.dir, ['diff', '--name-only', from.out, 'HEAD'])
  const changed = diff.ok && diff.out ? diff.out.split('\n') : []

  await hooks.merged?.(changed)

  let installed = false
  let installFailed: string | null = null
  const dependencies = lockfileReset || changed.some((file) => file === 'package.json' || file === 'bun.lock')
  if (dependencies && existsSync(join(place.dir, 'bun.lock'))) {
    hooks.installing?.()
    say('installing')
    const { installedCopy, child } = startInstall(place, hooks)
    const held = hooks.job?.hold(child.pid)
    const job = hooks.job
    const err = job ? await streamed(child.stderr, () => job.touched()) : await new Response(child.stderr).text()
    const code = await child.exited
    held?.()
    if (code !== 0 && job?.signal.aborted) {
      installFailed = 'installing its dependencies was cancelled; it installs them when it next starts'
    } else if (code === 0) {
      installed = true
      /* And marked as its run.sh marks one, so its next start does not install again. */
      if (installedCopy) markInstalled(place.dir)
    } else {
      const said = err.trim().split('\n').slice(-2).join(' ') || 'bun install failed'
      installFailed = installedCopy ? `${said} (Kehikot's own Bun ${Bun.version}, bun install --frozen-lockfile; the lockfile is not rewritten)` : said
      if (installedCopy) console.log(`kehikko: ${place.id}: bun install --frozen-lockfile failed in ${place.dir} with Bun ${Bun.version}:\n${err.trim()}`)
    }
  }

  /* An installed copy is built for the commit it is on now, after its
     dependencies, while its module is stopped. Never a reason the update failed. */
  let built: Built['kind'] | undefined
  if (place.build) {
    if (adoptedReadyBuilt(place.dir)) {
      hooks.preparing?.()
      say('building')
    }
    built = (await place.build(place).catch((error: unknown): Built => ({ kind: 'failed', why: String(error) }))).kind
  }

  return { ok: true, checkout: await readCheckout(place, false), changed, installed, installFailed, lockfileReset, ...(built ? { built } : {}) }
}

/** The files a swap changes, as an update says them: enough for `restartDecision` to restart the module. */
export const SWAP_CHANGED = ['run.sh', 'serve.ts', 'bundle.json']

/**
 * An installed copy moved by swapping its folder (`moduleBundles.ts`), or null
 * when this update is not one: no target, no bundle desk, or a git copy whose
 * target release has no bundle (it goes on along git, as before).
 *
 * Everything slow — the download, the checks, the unpacking — happens BEFORE
 * `merged`, which is where the caller stops the module: the gap a person sees
 * is the restart alone. A cancel up to the swap changes nothing.
 */
async function updateBySwap(place: Place, before: Checkout, signal: AbortSignal | undefined, hooks: UpdateHooks): Promise<Updating | null> {
  const desk = place.bundles
  const target = before.release && before.release.follows !== 'main' ? before.release.target : null
  if (!desk || !target) return null
  const source = desk.sourceOf(place.id)
  const bundled = isBundle(place.dir)
  if (!source) return bundled ? { ok: false, why: `${place.name} was not updated: it is on no module list, so where its releases are is not known.`, status: 409 } : null
  const still = async (waits: Updated['waits']): Promise<Updated> => ({ ok: true, checkout: await readCheckout(place, false), changed: [], installed: false, installFailed: null, lockfileReset: false, waits })
  /* Found with no bundle a moment ago: not asked again for every check, stop and start that comes by. */
  const quiet = hooks.pressed ? null : desk.quietUntil(source, target)
  if (quiet !== null) return still({ for: 'bundle', again: quiet })
  let staged: { ok: true; dir: string; bytes: number | null } | { ok: false; why: string }
  const got = await desk.stage(source, target, hooks.job ?? null, signal)
  if (got.ok) staged = { ok: true, dir: got.dir, bytes: got.bytes }
  else if (got.none && !got.unreadable && desk.waitsForBundle(source, target)) {
    /* A release still being published: its tag is out, its bundle not yet. Nothing changes now; a later
       look finds the bundle and swaps it in, an installed git checkout included, so it moves to
       bundles. Only a release whose bundle never comes (`BUNDLE_WAIT_MS`) goes the git way. Read in
       that gap, an update used to install from git, and the module ran as its own process (H6). */
    console.log(`kehikko: ${place.id} ${target} has no ready-built bundle yet; its update waits for it rather than going the git way`)
    return still({ for: 'bundle', again: desk.quietUntil(source, target) ?? 0 })
  } else if (got.none && !bundled) return null
  else if (got.none && place.gitCopy) {
    const copy = await place.gitCopy(place, target, hooks.job ?? null, signal)
    staged = copy.ok ? { ok: true, dir: copy.dir, bytes: null } : copy
  } else staged = { ok: false, why: got.why }
  if (!staged.ok) return { ok: false, why: `${place.name} was not updated: ${staged.why}`, status: 502 }
  if (signal?.aborted || hooks.job?.signal.aborted) {
    desk.sweepIncoming(place.id)
    return { ok: false, why: `Cancelled — ${place.name} was not changed.`, status: 499 }
  }
  /* Never under a running module: one that could not be stopped keeps its folder, and the release
     waits for its next restart. Moving the folder under it left the process running from
     `.previous/` — the version before, said nowhere once the host restarted. */
  const stopped = await hooks.merged?.(SWAP_CHANGED, { swap: true })
  if (stopped) {
    desk.sweepIncoming(place.id)
    return still({ for: stopped === 'hold' ? 'restart' : 'use' })
  }
  let moved: Swapped
  try {
    moved = desk.swap(place.id, staged.dir)
  } catch (error) {
    desk.sweepIncoming(place.id)
    return { ok: false, why: `${place.name} was not updated: its new version could not be put in place: ${(error as Error).message}`, status: 500 }
  }
  return {
    ok: true,
    checkout: await readCheckout(place, false),
    changed: SWAP_CHANGED,
    installed: false,
    installFailed: null,
    lockfileReset: false,
    swapped: { ...moved, from: before.release?.installed ?? null, bytes: staged.bytes },
  }
}

/**
 * Whether the host's own server has to be restarted to run what was pulled.
 *
 * The page is served by Vite in dev mode and reloads itself when its files
 * change; the server is a bun process that read its code once, at start — its
 * own, and `src/shared/`, which it runs too.
 */
export function hostNeedsRestart(changed: readonly string[]): boolean {
  return changed.some(
    (file) => file.startsWith('server/') || file.startsWith('src/shared/') || file === 'package.json' || file === 'bun.lock' || file === 'run.sh',
  )
}

function startInstall(place: Place, hooks: UpdateHooks) {
  /* An installed copy installs exactly what its release's bun.lock says, as
     its run.sh would: a rewritten lockfile is a change to a tracked file,
     which no build is stamped from and which the next update must refuse. */
  const installedCopy = place.build !== undefined
  /* An installed copy installs with the host's own Bun (the one that builds
     it); a checkout somebody edits keeps the toolchain on their PATH. */
  const own = installedCopy ? (hooks.bun ?? buildBun)() : null
  const child = Bun.spawn([own ? own.bun : 'bun', 'install', ...(installedCopy ? ['--frozen-lockfile'] : [])], {
    cwd: place.dir,
    stdout: 'ignore',
    stderr: 'pipe',
    env: own ? { ...process.env, ...own.env } : process.env,
  })
  return { installedCopy, child }
}
