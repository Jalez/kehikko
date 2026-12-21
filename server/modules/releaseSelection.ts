import { meetsProtocol } from './official.ts'
import { type Runner, type Tags } from '../git/versions.ts'
import { compareReleases, isRelease, releasesNewestFirst, releaseVersion } from '../../src/shared/moduleReleases.ts'
import { higherNeed, needsAppSaid, withRunningHost, worksWith, type AppProtocol, type WorksWith } from '../../src/shared/worksWith.ts'

/**
 * Installed modules run their RELEASES, not `main`.
 *
 * The app installs a module under the machine directory's `installed/<id>/`
 * (`installs.ts`). Such a copy is checked out at the newest release of its
 * repository — the newest `vX.Y.Z` tag, no pre-releases, whose protocol need
 * this host meets — and is moved to a newer release before it starts (`level`
 * in `server.ts`) or when a person presses Update. Never while it runs.
 *
 * ## How the releases are found
 *
 * `git ls-remote --tags` on the copy's own remote, through the person's git —
 * the credential helper `gh`/`glab` set up, or their ssh key — so a private
 * repository (one of "My modules") is read like a public one. Cached by
 * `TagLister` (`versions.ts`) and asked afresh at most once a minute, and only
 * when somebody checks: a reading without `fetch` (the header's source chip,
 * the re-read before an update) uses the tags already in the copy and asks
 * nothing of the network. Tags the copy does not have yet are fetched into it
 * (`git fetch --tags`), so the copy has every release it may move to.
 *
 * ## Which release
 *
 * The newest whose protocol need is met: the `kehikot-module-protocol` pin in
 * THAT TAG's `package.json` (read with `git show`, never run — the rule
 * `describeModule` in `myModules.ts` uses), and the list entry's own
 * `protocol`, which still applies. A newer release that needs a newer app is
 * skipped and said (`needsNewer`).
 *
 * ## Moving forward, and stepping back only when this host cannot run it
 *
 * - A copy on release A moves to release B only when B is newer than A — with
 *   one exception, below.
 * - Stepping back: when the release a copy is on needs a newer protocol than
 *   this host has (the app was downgraded), it is moved to the newest OLDER
 *   release whose need this host meets (`pickStepBack`), each need read from
 *   that tag's `package.json` as above. It moves on its own, like an update,
 *   only when nothing says the older release could be wrong for what is on
 *   this machine: the data format that release's `manifest.ts` declares (read
 *   with `git show`, never run) is known and at least the highest one recorded
 *   for the module in any project (`dataVersions.ts`), no container is pinned
 *   to a release newer than it, and its registration does not say `keep`.
 *   Otherwise it waits for the person's press (`back.ask` says why; the press
 *   is `POST /host/updates/step-back`, the page's alone, which `allow`s that
 *   one move). Once the app is upgraded again the copy's own release runs and
 *   it moves forward as ever; nothing else ever moves a copy back.
 * - A copy on `main` — every copy installed before releases — moves to the
 *   newest release when that release contains its commit (or is that commit).
 *   When the release is OLDER than the copy (`main` was ahead of the last
 *   release), the copy is held where it is — "running main ahead of 1.6.0" —
 *   and moves to the first release that contains it. It is not fast-forwarded
 *   along `main` meanwhile: that would only put it further ahead.
 * - A repository with no release yet: the copy follows `main` exactly as
 *   before — "following main · no releases yet".
 */

export interface FollowerDeps {
  /** git, with no terminal and no prompts. */
  run?: Runner
  /** The tags of a remote, cached. `TagLister`. */
  tags: { tags(url: string, fresh?: boolean): Promise<Tags> }
  /** The protocol package this host has. */
  have?: string
  /** The `protocol` of the list entry a module was installed from (official, or one of "My modules"), when it names one. */
  entryProtocol(id: string): string | undefined
  /**
   * Which protocol each Kehikot app shipped (`appProtocols.ts`), or null when
   * it is not known. Absent: releases say nothing about which Kehikot they
   * work with.
   */
  apps?(): readonly AppProtocol[] | null
  /**
   * What stepping a module back must respect (`pickStepBack`): the data format
   * recorded for it across projects, the versions containers pin it to, and
   * whether its registration says `keep`. Absent: every step back asks.
   */
  stepBack?(id: string): Omit<StepBackGuard, 'current'>
  now?(): number
}

/** What a step back must respect, beside the releases themselves. */
export interface StepBackGuard {
  /** The highest data format recorded for the module in any project on this machine, or null when none is. */
  recorded: number | null
  /** The data format the release it is on now declares, when known. */
  current: number | null
  /** The versions containers pin the module to. */
  pinned: readonly string[]
  /** Its registration says `keep`. */
  kept: boolean
}

/** A step back, chosen: the release to move to, and why it waits for a press (null: it moves like an update). */
export interface StepBack {
  to: string
  ask: string | null
}

/**
 * The data format a release's `manifest.ts` declares — a literal
 * `dataVersion: N` — or null when it does not say it as one. Read, never run.
 */
export function declaredDataVersion(source: string | null): number | null {
  if (source === null) return null
  const said = [...source.matchAll(/\bdataVersion\s*:\s*([^\s,}]+)/g)]
  if (said.length !== 1) return null
  const value = said[0]![1]!
  return /^[1-9]\d{0,3}$/.test(value) ? Number(value) : null
}

/**
 * Whether a copy on `installed` steps back, and to which release.
 *
 * Only when `installed` itself needs a newer protocol than `have` (its own pin
 * or the list entry's): then the newest release OLDER than it whose need is
 * met. Null when it runs here, or when no older release does either. The step
 * waits for a press — `ask` says why — when the older release's data format is
 * unknown or below what was recorded or what `installed` declares, when a
 * container is pinned to a release newer than it, or when the copy is kept.
 */
export function pickStepBack(
  releases: readonly string[],
  needOf: (tag: string) => string | null,
  dataOf: (tag: string) => number | null,
  options: { installed: string | null; have?: string; entry?: string; guard: StepBackGuard },
): StepBack | null {
  const { installed, have, entry, guard } = options
  if (!installed) return null
  const need = higherNeed(needOf(installed), entry)
  if (need === null || meetsProtocol(need, have)) return null
  const older = releasesNewestFirst(releases).filter((tag) => compareReleases(tag, installed) < 0)
  const to = pickNewest(older, needOf, { have, entry }).newest
  if (!to) return null
  return { to, ask: stepBackRisk(to, dataOf(to), guard) }
}

/** Why stepping back to `to` waits for the person, or null when it may go on its own. */
function stepBackRisk(to: string, data: number | null, guard: StepBackGuard): string | null {
  const version = releaseVersion(to)
  if (guard.kept) return `It is set to stay running, so it is not moved back to ${version} without you.`
  const above = guard.pinned.filter((tag) => !isRelease(tag) || compareReleases(tag, to) > 0)
  if (above.length) {
    return `A container is pinned to ${above.map((tag) => releaseVersion(tag)).join(', ')}, newer than ${version}, so the module is not moved below it without you.`
  }
  if (data === null) {
    return `It is not known which data format ${version} reads, so it might misread data a newer version wrote and write it back wrong.`
  }
  const written = Math.max(guard.recorded ?? 0, guard.current ?? 0)
  if (written > data) {
    return `Its data has been written in format ${written} by a newer version, and ${version} reads format ${data}: it might misread that data and write it back wrong.`
  }
  return null
}

/** How often a check asks the remote for its tags afresh; between, `TagLister`'s answer stands. */
export const ASK_AT_MOST_EVERY_MS = 60_000
export const FETCH_TIMEOUT_MS = 30_000

/** The protocol package a `package.json` pins: `…kehikko-protocol.git#v2.6.0`, `^2.6.0` and `2.6.0` all say 2.6.0. */
export function protocolPin(pkg: string | null): string | null {
  if (pkg === null) return null
  let dependency: unknown
  try {
    const read = JSON.parse(pkg) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    dependency = read.dependencies?.['kehikot-module-protocol'] ?? read.devDependencies?.['kehikot-module-protocol']
  } catch {
    return null
  }
  if (typeof dependency !== 'string') return null
  return /(\d{1,6}\.\d{1,6}\.\d{1,6})(?!.*\d+\.\d+\.\d+)/.exec(dependency)?.[1] ?? null
}

/** The `version` a `package.json` says, as a release tag (`1.6.0` → `v1.6.0`), or null. */
export function packageRelease(pkg: string | null): string | null {
  if (pkg === null) return null
  try {
    const version = (JSON.parse(pkg) as { version?: unknown }).version
    return typeof version === 'string' && isRelease(`v${version}`) ? `v${version}` : null
  } catch {
    return null
  }
}

/**
 * Why a fresh clone was not put on a release: every release it has needs a newer Kehikot. Said in app
 * versions — "every release of it needs Kehikot 0.1.110 or later" — when the apps are known.
 */
export function noneRunsSaid(protocol: string, apps?: readonly AppProtocol[] | null): string {
  return `every release of it needs ${needsAppSaid(protocol, apps)}. Update the app first.`
}

/**
 * The newest release this host can run, newest first through `releases`, and
 * the newest one it cannot — stopping at `floor` (the installed release), below
 * which nothing is ever chosen.
 */
export function pickNewest(
  releases: readonly string[],
  needOf: (tag: string) => string | null,
  options: { have?: string; entry?: string; floor?: string | null } = {},
): { newest: string | null; needsNewer: { tag: string; protocol: string } | null } {
  let needsNewer: { tag: string; protocol: string } | null = null
  for (const tag of releases) {
    if (options.floor && compareReleases(tag, options.floor) < 0) break
    if (!meetsProtocol(options.entry, options.have)) {
      needsNewer ??= { tag, protocol: options.entry! }
      continue
    }
    const need = needOf(tag)
    if (need !== null && !meetsProtocol(need, options.have)) {
      needsNewer ??= { tag, protocol: need }
      continue
    }
    return { newest: tag, needsNewer }
  }
  return { newest: null, needsNewer }
}

/**
 * Which Kehikot each of `tags` works with: its need is the higher of its own
 * `package.json` pin and the list entry's `protocol`. A release with neither
 * has no entry.
 */
export function worksOf(
  tags: readonly (string | null | undefined)[],
  needOf: (tag: string) => string | null,
  entry: string | undefined,
  apps: readonly AppProtocol[] | null,
  /** The protocol the running host pins: a release it meets never "needs a newer Kehikot", whatever the app tags say. */
  host?: string,
): Record<string, WorksWith> {
  const works: Record<string, WorksWith> = {}
  for (const tag of tags) {
    if (!tag || Object.hasOwn(works, tag)) continue
    const need = higherNeed(needOf(tag), entry)
    if (need) works[tag] = withRunningHost(worksWith(need, apps), { protocol: host })
  }
  return works
}

/** The releases whose notes an update shows: after `from` (exclusive) up to `to`, newest first. */
export function notesBetween(releases: readonly string[], from: string | null, to: string): string[] {
  return releasesNewestFirst(releases).filter(
    (tag) => compareReleases(tag, to) <= 0 && (from === null || compareReleases(tag, from) > 0),
  )
}
