import type { BundleInfo } from 'kehikot-module-protocol/bundle'

import type { Job } from '../base/jobSteps.ts'
import type { Built } from './moduleBuilds.ts'
import type { ModuleRelease } from '../../src/shared/moduleReleases.ts'
import type { WorksWith } from '../../src/shared/worksWith.ts'

/**
 * What an update reads and moves: a place, what was read there, and what a place brings along to be
 * read by its releases (`moduleReleases.ts`) or as a ready-built bundle (`moduleBundles.ts`). Shapes
 * only, apart from `updates.ts`, because those two make what `updates.ts` is handed.
 */

export interface Incoming {
  hash: string
  subject: string
}

export interface Checkout {
  /** `host`, or the module's registration id. What an update names. */
  id: string
  name: string
  dir: string
  /** Null when detached. */
  branch: string | null
  commit: string
  /** Changes to tracked files. Untracked files are not counted. */
  dirty: boolean
  /**
   * The only tracked change is `bun.lock`, which a plain `bun install` run by a
   * `run.sh` rewrites when it re-resolves a git dependency. Nobody edited it,
   * so an update resets it instead of refusing.
   */
  staleLock?: boolean
  /** `origin/main`, or null when the branch tracks nothing. */
  upstream: string | null
  behind: number
  ahead: number
  /** The newest commits not yet here, at most `INCOMING_MAX`. */
  incoming: Incoming[]
  /** Why the remote could not be read just now, when it could not. */
  fetchFailed: string | null
  /**
   * The automatic check compared the branch on the remote with what this checkout last fetched
   * (`git ls-remote`), and the remote has moved — but this is a checkout somebody edits, so it was
   * not fetched: Check now reads what is new. Absent when nothing is waiting, and from an older host.
   */
  waiting?: boolean
  /** Why `update` would refuse, or null when it would go ahead. */
  blocked: string | null
  /**
   * An installed module's releases (`moduleReleases.ts`): which one it is on,
   * the newest, and the one an update moves it to. Absent for a checkout that
   * is not an installed copy — the host's own, a module registered by hand —
   * which follows its branch. When it is here and does not say `main`,
   * `upstream` is the release tag an update moves to and `behind` counts the
   * commits up to it.
   */
  release?: ModuleRelease
}

export interface Unreadable {
  id: string
  name: string
  dir: string
  error: string
}

export type Reading = Checkout | Unreadable

export interface Place {
  id: string
  name: string
  dir: string
  /** For an installed module: what reads its releases over the checkout. See `moduleReleases.ts`. */
  releases?: ReleaseFollower
  /**
   * For an installed module: builds the copy after an update moved it
   * (`moduleBuilds.ts`). Never fatal: a build that does not finish leaves the
   * module running from source. Absent for a checkout somebody edits.
   */
  build?(place: Place): Promise<Built>
  /**
   * For an installed module: where its ready-built bundles come from and go
   * (`moduleBundles.ts`). An update prefers the target release's bundle; a
   * copy that IS a bundle is read and updated through it, with no git.
   */
  bundles?: PlaceBundles
  /**
   * For an installed bundle whose target release has no bundle: a git copy of
   * that release made beside it (cloned, installed, built), to swap in the same
   * way. Absent: such an update says why it waits.
   */
  gitCopy?(place: Place, tag: string, job: Job | null, signal?: AbortSignal): Promise<{ ok: true; dir: string } | { ok: false; why: string }>
}

/** Reads an installed copy's releases over what `readCheckout` found. `releaseFollower` in `moduleReleases.ts`. */
export interface ReleaseFollower {
  overlay(place: Place, checkout: Checkout, fetch: boolean): Promise<Checkout>
  /** A copy just cloned: checked out at its newest release, when it has one. */
  settle(place: Place): Promise<{ ok: true; tag: string | null } | { ok: false; why: string }>
  /** The copy's own release tags, newest first: nothing asked of the remote. */
  local?(place: Place): Promise<string[]>
  /** Which Kehikot each of these releases works with, by tag. */
  worksFor?(place: Place, tags: readonly string[]): Promise<Record<string, WorksWith>>
  /** The person pressed "Step back" for this move (`back.ask`): it no longer waits for them. */
  allow?(id: string, tag: string): void
}

/** Where a module's releases are: its id and the GitHub repository its list entry names. */
export interface Source {
  id: string
  repo: string
}

export type Staged = { ok: true; dir: string; info: BundleInfo; bytes: number } | { ok: false; why: string; none?: boolean; /** Its repository is private and no login here reads it: waiting for a bundle would tell nothing. */ unreadable?: true }

/** What a swap left behind, to settle or roll back. */
export interface Swapped {
  id: string
  /** The version now at `installed/<id>/`. */
  to: string
  /** What was there before, now under `.previous/`, or null when nothing was. */
  previous: { dir: string; bundle: string | null } | null
}

/** What an update asks of a place's bundles: part of `bundleDesk` in `moduleBundles.ts`. */
export interface PlaceBundles {
  sourceOf(id: string): Source | null
  stage(source: Source, tag: string, job?: Job | null, signal?: AbortSignal, into?: string): Promise<Staged>
  swap(id: string, staged: string): Swapped
  read(place: Place, fetch: boolean | 'compare'): Promise<Checkout>
  sweepIncoming(id: string): void
  /** Whether an update to `tag` waits for its bundle, not yet uploaded, rather than going the git way (`BUNDLE_WAIT_MS`). */
  waitsForBundle(source: Source, tag: string): boolean
  /** When to ask next for the bundle of a release found with none; null when it may be asked now. */
  quietUntil(source: Source, tag: string): number | null
}
