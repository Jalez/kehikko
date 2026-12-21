import type { Database } from 'bun:sqlite'

import type { Canvas } from '../projects/canvases.ts'
import type { Presence } from './discover.ts'
import type { Registration } from './registrations.ts'
import { compareSemver, type Runner, type Semver, type TagLister } from '../git/versions.ts'
import type { ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { versionKey, type FactsStore, type Instance, type Materialiser, type VersionRuns } from './versionRuns.ts'

/**
 * Pinning a container to a version of its module, and what each pin is doing.
 *
 * The glue between the canvases (which say which container wants which
 * version), the runs (`versionRuns.ts`, which run them), the tags
 * (`versions.ts`, which say what exists) and the data guard
 * (`dataVersions.ts`, which says what may run against a project). Both doors
 * use it — the page's `/host/versions` and the agent's `pin_version` — so a
 * pin is refused for the same reasons in the same words whoever asks.
 *
 * ## "Latest" is not a pin
 *
 * A container with no version runs the module's own checkout, exactly as
 * before versions existed: the same process, the same port, the same
 * registration. Nothing here touches it. Unpinning is setting the field back
 * to null.
 */

export function sameVersion(a: Semver | null, b: Semver): boolean {
  return a !== null && compareSemver(a, b) === 0
}

/** One tag as the picker shows it. */
export interface VersionEntry {
  tag: string
  /** Whether this host can speak to it: null until its manifest has been read, which happens when it is first prepared. */
  compatible: boolean | null
  /** Why not, when it is not. */
  incompatible: string | null
  /** The data format it declares, when known. */
  dataVersion: number | null
  /** Why it may not run against this kehikko's project, or null. */
  blocked: string | null
  /** Already on disk and installed, so choosing it is quick. */
  prepared: boolean
  /** Running right now for some container. */
  running: boolean
  /** Its repository has a GitHub release for this tag, so it has release notes to show. */
  release: boolean
}

/** Everything the picker in a container's header shows. */
export interface VersionListing {
  module: string
  name: string
  /** The module's own checkout: what its manifest calls itself, and its commit. */
  latest: { version: string | null; commit: string | null; dataVersion: number | null; release: string | null }
  /** `owner/repo` on GitHub, when the module's remote is there: where its release notes are read. */
  repo: string | null
  /** The tag this container is pinned to, or null for latest. */
  pinned: string | null
  /** The highest data format recorded for this module in this kehikko's project. */
  recorded: number | null
  versions: VersionEntry[]
  /** Said when the module has no version tags at all. */
  hint: string | null
  /** Why the tags could not be read, when they could not. */
  error: string | null
  /** For an installed module: the release its copy runs and the newest it can (`moduleReleases.ts`); null otherwise. */
  release: ModuleRelease | null
}

/** What one pinned container is doing, for its header and its frame. */
export interface PinView {
  kehikko: number
  module: string
  version: string
  state: 'waiting' | 'preparing' | 'starting' | 'ready' | 'failed' | 'blocked' | 'incompatible'
  /** The sentence the container shows while it is not ready. */
  line: string
  /** The version's own presence, at its own port — only when `ready`. */
  presence: Presence | null
}

export type Pinned = { ok: true; text: string; canvas: Canvas } | { ok: false; why: string; status: number }

export interface PinsDeps {
  db: Database
  runs: VersionRuns
  facts: FactsStore
  tags: TagLister
  materialiser: Materialiser
  runner: Runner
  /** A registration from the last sweep, or the disk. */
  registration(id: string): Promise<Registration | null>
  /** The module's latest presence from the last sweep, if any. */
  latest(id: string): Presence | null
  /** Ask a version what it is — `discover.ts`'s `look`, at the version's origin. */
  look(id: string, origin: string): Promise<Presence>
  /** The page holding that kehikko should re-read it. */
  wake(canvas: number): void
  /** Write the project's `kehikot.json`. */
  keep(project: number | null): void
  /** The tags of a GitHub repository that have a release, or null when unknown. See `releaseNotes.ts`. */
  released?(repo: string): Promise<ReadonlySet<string> | null>
  /**
   * The releases of a module installed as a ready-built bundle that carry a bundle, newest first,
   * and the GitHub repository they are on; null for a module that is not installed that way (its
   * versions are the tags of its checkout's remote). `error` says why the releases could not be read.
   */
  bundled?(id: string, fresh: boolean): Promise<{ repo: string; tags: string[]; error: string | null } | null>
  /** An installed module's releases, or null for a module registered from somebody's own checkout. */
  release?(id: string): Promise<ModuleRelease | null>
}

/** How many containers pin each version, on every kehikko. */
export function pinUses(canvases: readonly Canvas[]): Map<string, number> {
  const uses = new Map<string, number>()
  for (const canvas of canvases) {
    for (const p of canvas.placements) {
      if (!p.version) continue
      const key = versionKey(p.i, p.version)
      uses.set(key, (uses.get(key) ?? 0) + 1)
    }
  }
  return uses
}

/** The versions pinned by a container on a kehikko a page has open. */
export function pinsNeeded(canvases: readonly Canvas[], open: ReadonlySet<number>): Set<string> {
  const needed = new Set<string>()
  for (const canvas of canvases) {
    if (!open.has(canvas.id)) continue
    for (const p of canvas.placements) if (p.version) needed.add(versionKey(p.i, p.version))
  }
  return needed
}

/** Per module: how many containers are pinned, and to which versions. For the Updates panel. */
export function pinSummary(canvases: readonly Canvas[]): Record<string, { containers: number; versions: string[] }> {
  const out: Record<string, { containers: number; versions: string[] }> = {}
  for (const canvas of canvases) {
    for (const p of canvas.placements) {
      if (!p.version) continue
      const one = (out[p.i] ??= { containers: 0, versions: [] })
      one.containers += 1
      if (!one.versions.includes(p.version)) one.versions.push(p.version)
    }
  }
  return out
}

/** The sentence a container shows while its version is on the way. */
export function preparingLine(name: string, tag: string, instance: Instance | null): string {
  if (!instance) return `${name} ${tag} starts when this kehikko is open.`
  if (instance.state === 'failed') return `${name} ${tag} could not be run: ${instance.why ?? 'no reason given'}`
  const step = instance.step ?? 'getting ready'
  return `Preparing ${name} ${tag}… ${step}${step === 'installing' ? ' (the first time takes a minute)' : ''}`
}
