import { PACKAGE_VERSION } from 'kehikot-module-protocol'

import { githubRepo } from '../git/feedback.ts'
import { meetsProtocol } from './official.ts'
import type { Checkout, Place, ReleaseFollower } from './updatePlaces.ts'
import { remoteOf, run } from '../git/versions.ts'
import { compareReleases, releasesNewestFirst, releaseVersion, type ModuleRelease } from '../../src/shared/moduleReleases.ts'
import { higherNeed, type WorksWith } from '../../src/shared/worksWith.ts'
import {
  type FollowerDeps, type StepBackGuard, type StepBack, declaredDataVersion, pickStepBack,
  ASK_AT_MOST_EVERY_MS, FETCH_TIMEOUT_MS, protocolPin, packageRelease, noneRunsSaid, pickNewest, worksOf,
  notesBetween,
} from './releaseSelection.ts'
export {
  type FollowerDeps, type StepBackGuard, type StepBack, declaredDataVersion, pickStepBack,
  ASK_AT_MOST_EVERY_MS, protocolPin, noneRunsSaid, pickNewest, worksOf, notesBetween,
} from './releaseSelection.ts'

export function releaseFollower(deps: FollowerDeps): ReleaseFollower {
  const tags = releaseTags(deps)
  const { out, needOfAll, have, git } = tags

  const { stepBackOf, allow } = stepBackPolicy(deps, tags)

  const { overlay } = releaseOverlay(deps, tags, stepBackOf)

  /**
   * A copy that has just been cloned: checked out at the newest release this
   * host can run, before its dependencies are installed. A fresh clone is on
   * the tip of `main`, which is usually ahead of the last release — so the
   * hold `overlay` applies to a copy that was already running `main` does not
   * apply here: nobody was running anything yet. No release: it stays on
   * `main`, and `tag` is null.
   */
  async function settle(place: Place): Promise<{ ok: true; tag: string | null } | { ok: false; why: string }> {
    const dir = place.dir
    const releases = releasesNewestFirst(((await out(dir, ['tag', '--list', 'v*'])) ?? '').split('\n').filter(Boolean))
    if (releases.length === 0) return { ok: true, tag: null }
    const needs = await needOfAll(dir, releases)
    const { newest, needsNewer } = pickNewest(releases, (tag) => needs.get(tag) ?? null, { have, entry: deps.entryProtocol(place.id) })
    /* Releases, and none this host can run: never left on `main` in their place, which is newer still. */
    if (!newest && needsNewer) return { ok: false, why: noneRunsSaid(needsNewer.protocol, deps.apps?.()) }
    if (!newest) return { ok: true, tag: null }
    const moved = await git(dir, ['checkout', '--quiet', '--detach', `refs/tags/${newest}`])
    return moved.ok ? { ok: true, tag: newest } : { ok: false, why: `could not check out ${newest}: ${moved.why}` }
  }

  async function local(place: Place): Promise<string[]> {
    return releasesNewestFirst(((await out(place.dir, ['tag', '--list', 'v*'])) ?? '').split('\n').filter(Boolean))
  }

  async function worksFor(place: Place, tags: readonly string[]): Promise<Record<string, WorksWith>> {
    if (!deps.apps) return {}
    const needs = await needOfAll(place.dir, tags)
    return worksOf(tags, (tag) => needs.get(tag) ?? null, deps.entryProtocol(place.id), deps.apps(), have)
  }

  return { overlay, settle, local, worksFor, allow }
}

function releaseTags(deps: FollowerDeps) {
  const runner = deps.run ?? run
  const now = deps.now ?? Date.now
  const have = deps.have ?? PACKAGE_VERSION
  /* A tag's protocol pin, per checkout and tag commit: a release does not change. */
  const pins = new Map<string, string | null>()
  /* A tag's declared data format, per checkout and tag commit, likewise. */
  const formats = new Map<string, number | null>()
  /* The step back a person pressed for, per module: that one move is no longer asked. */
  const allowed = new Map<string, string>()
  const askedAt = new Map<string, number>()

  const git = async (dir: string, args: string[], timeoutMs?: number) =>
    runner(['git', '-C', dir, ...args], timeoutMs ? { timeoutMs } : undefined)
  const out = async (dir: string, args: string[]) => {
    const ran = await git(dir, args)
    return ran.ok ? ran.out : null
  }

  async function needOfAll(dir: string, tags: readonly string[]): Promise<Map<string, string | null>> {
    const needs = new Map<string, string | null>()
    for (const tag of tags) {
      const commit = await out(dir, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`])
      if (!commit) continue
      const key = `${dir}\u0000${commit}`
      if (!pins.has(key)) pins.set(key, protocolPin(await out(dir, ['show', `${commit}:package.json`])))
      needs.set(tag, pins.get(key) ?? null)
    }
    return needs
  }

  /**
   * `needOfAll` for only the tags `pickNewest` will ask about: newest first, down to the floor, until
   * one this host can run. Two git calls a tag, one after another, used to be asked of every tag a
   * copy has — over a hundred processes for a module with sixty releases, at every host start, while
   * the module waited to be started. On a copy that is on its newest release this is one tag.
   */
  async function needsForPick(dir: string, releases: readonly string[], entry: string | undefined, floor: string | null): Promise<Map<string, string | null>> {
    const needs = new Map<string, string | null>()
    /* `pickNewest` asks nothing of a tag when the list entry's own need is not met. */
    if (!meetsProtocol(entry, have)) return needs
    for (const tag of releases) {
      if (floor && compareReleases(tag, floor) < 0) break
      const one = await needOfAll(dir, [tag])
      for (const [read, need] of one) needs.set(read, need)
      const need = one.get(tag) ?? null
      if (need === null || meetsProtocol(need, have)) break
    }
    return needs
  }
  return { out, formats, have, allowed, runner, now, askedAt, git, needsForPick, needOfAll }
}

function stepBackPolicy(deps: FollowerDeps, tags: ReturnType<typeof releaseTags>) {
  const { out, formats, have, allowed } = tags
  async function dataOf(dir: string, tag: string): Promise<number | null> {
    const commit = await out(dir, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`])
    if (!commit) return null
    const key = `${dir}\u0000${commit}`
    if (!formats.has(key)) formats.set(key, declaredDataVersion(await out(dir, ['show', `${commit}:manifest.ts`])))
    return formats.get(key) ?? null
  }

  /** Whether the copy on `installed` steps back, and to what (`pickStepBack`), with a press already given honoured. */
  async function stepBackOf(place: Place, dir: string, releases: readonly string[], needs: Map<string, string | null>, installed: string | null): Promise<StepBack | null> {
    const entry = deps.entryProtocol(place.id)
    const needOf = (tag: string) => needs.get(tag) ?? null
    if (!installed || meetsProtocol(higherNeed(needOf(installed), entry) ?? undefined, have)) {
      allowed.delete(place.id)
      return null
    }
    const held = deps.stepBack?.(place.id) ?? null
    const guard: StepBackGuard = {
      recorded: held?.recorded ?? null,
      current: await dataOf(dir, installed),
      pinned: held?.pinned ?? [],
      kept: held?.kept ?? false,
    }
    const older = releases.filter((tag) => compareReleases(tag, installed) < 0)
    const known = new Map<string, number | null>()
    for (const tag of older) known.set(tag, await dataOf(dir, tag))
    const back = pickStepBack(releases, needOf, (tag) => known.get(tag) ?? null, { installed, have, entry, guard })
    if (!back) {
      allowed.delete(place.id)
      return null
    }
    /* Never past a guard nobody was asked about: a missing guard always asks. */
    const ask = back.ask ?? (held ? null : `It is not known what is pinned or kept here, so it is not moved back to ${releaseVersion(back.to)} without you.`)
    if (ask !== null && allowed.get(place.id) === back.to) return { to: back.to, ask: null }
    if (allowed.has(place.id) && allowed.get(place.id) !== back.to) allowed.delete(place.id)
    return { to: back.to, ask }
  }

  /** A person pressed "Step back" for this move: it goes ahead without asking again. */
  function allow(id: string, tag: string): void {
    allowed.set(id, tag)
  }
  return { stepBackOf, allow }
}

async function availableReleases(deps: FollowerDeps, tags: ReturnType<typeof releaseTags>, checkout: Checkout, fetch: boolean) {
  const { runner, out, now, askedAt, git } = tags
  const dir = checkout.dir
  const remote = await remoteOf(dir, runner)
  const repo = remote ? githubRepo(remote) : null
  let error: string | null = null

  /* The releases the remote has, when somebody is checking; otherwise the copy's own tags. */
  const local = releasesNewestFirst(((await out(dir, ['tag', '--list', 'v*'])) ?? '').split('\n').filter(Boolean))
  let releases = local
  if (fetch && remote) {
    const fresh = now() - (askedAt.get(remote) ?? 0) > ASK_AT_MOST_EVERY_MS
    const got = await deps.tags.tags(remote, fresh)
    if (fresh) askedAt.set(remote, now())
    if (!got.ok) error = got.why
    else {
      const remoteReleases = releasesNewestFirst(got.tags)
      if (remoteReleases.some((tag) => !local.includes(tag))) {
        const fetched = await git(dir, ['fetch', '--quiet', '--tags', 'origin'], FETCH_TIMEOUT_MS)
        if (!fetched.ok) error = fetched.why
      }
      const here = new Set(
        releasesNewestFirst(((await out(dir, ['tag', '--list', 'v*'])) ?? '').split('\n').filter(Boolean)),
      )
      releases = remoteReleases.filter((tag) => here.has(tag))
    }
  }

  const head = await out(dir, ['rev-parse', 'HEAD'])
  const atHead = releasesNewestFirst(((await out(dir, ['tag', '--points-at', 'HEAD'])) ?? '').split('\n').filter(Boolean))
  const installed = checkout.branch === null ? (atHead[0] ?? null) : null

  const base: ModuleRelease = {
    follows: 'main',
    installed,
    newest: null,
    target: null,
    notes: [],
    needsNewer: null,
    repo,
    error,
  }
  return { dir, releases, installed, base, head, error }
}

async function chooseRelease(deps: FollowerDeps, tags: ReturnType<typeof releaseTags>, stepBackOf: ReturnType<typeof stepBackPolicy>['stepBackOf'], place: Place, checkout: Checkout, available: Awaited<ReturnType<typeof availableReleases>>) {
  const { dir, releases, installed, base, head } = available
  const { needsForPick, have, needOfAll, out, git } = tags
  const needs = await needsForPick(dir, releases, deps.entryProtocol(place.id), installed)
  const picked = pickNewest(releases, (tag) => needs.get(tag) ?? null, {
    have,
    entry: deps.entryProtocol(place.id),
    floor: installed,
  })
  const newest = picked.newest
  let follows: ModuleRelease['follows'] = 'release'
  let target: string | null = null
  let from = installed

  const entry = deps.entryProtocol(place.id)
  /* Which Kehikot the releases named here work with, when the apps are known to this host at all. */
  const say = async (release: ModuleRelease): Promise<ModuleRelease> => {
    if (!deps.apps) return release
    const named = [release.installed, release.newest, release.target, ...release.notes, release.needsNewer?.tag]
    const missing = named.filter((tag): tag is string => !!tag && !needs.has(tag))
    if (missing.length) for (const [tag, need] of await needOfAll(dir, missing)) needs.set(tag, need)
    const works = worksOf(named, (tag) => needs.get(tag) ?? null, entry, deps.apps(), have)
    return Object.keys(works).length ? { ...release, works } : release
  }

  let back: StepBack | null = null
  if (installed) {
    if (newest && compareReleases(newest, installed) > 0) target = newest
    else if (!newest) {
      /* The release it is on needs a newer Kehikot than this one: step back, or ask to. */
      for (const [tag, need] of await needOfAll(dir, releases)) needs.set(tag, need)
      back = await stepBackOf(place, dir, releases, needs, installed)
      if (back && back.ask === null) target = back.to
    }
  } else if (!newest) {
    /* It has releases, and this host can run none of them: it stays as it
       is, on main, and says what it would need. */
    return { result: { ...checkout, release: await say({ ...base, needsNewer: picked.needsNewer }) } } as const
  } else {
    const tagCommit = await out(dir, ['rev-parse', '--verify', '--quiet', `refs/tags/${newest}^{commit}`])
    const ancestor = async (a: string, b: string) => (await git(dir, ['merge-base', '--is-ancestor', a, b])).ok
    const headPkg = await out(dir, ['show', 'HEAD:package.json'])
    from = packageRelease(headPkg)
    if (!tagCommit || !head) target = newest
    else if (tagCommit === head || (await ancestor(head, tagCommit))) target = newest
    else if (await ancestor(tagCommit, head)) follows = 'ahead'
    else {
      /* Neither contains the other: the version its package.json says decides. */
      follows = from && compareReleases(from, newest) > 0 ? 'ahead' : 'release'
      if (follows === 'release') target = newest
    }
  }

  const release: ModuleRelease = await say({
    ...base,
    follows,
    newest,
    target,
    /* From main, the floor is the version its package.json says; without one,
       only the release it moves to. */
    notes: target
      ? from && compareReleases(from, target) < 0
        ? notesBetween(releases, from, target)
        : [target]
      : installed
        ? [installed]
        : [],
    needsNewer: picked.needsNewer,
    ...(back ? { back } : {}),
  })
  return { target, release, follows, newest }
}

function releaseOverlay(deps: FollowerDeps, tags: ReturnType<typeof releaseTags>, stepBackOf: ReturnType<typeof stepBackPolicy>['stepBackOf']) {
  const { out } = tags
  async function overlay(place: Place, checkout: Checkout, fetch: boolean): Promise<Checkout> {
    const available = await availableReleases(deps, tags, checkout, fetch)
    const { dir, releases, installed, base, error } = available
    if (releases.length === 0) {
      if (error) {
        /* Nothing is known about its releases: nothing moves until it is. */
        return {
          ...checkout,
          release: { ...base, follows: installed ? 'release' : 'main' },
          behind: 0,
          ahead: 0,
          incoming: [],
          fetchFailed: error,
          blocked: `its releases could not be read: ${error}`,
        }
      }
      /* No release yet: it follows main, as every installed copy did before. */
      return { ...checkout, release: base }
    }

    const chosen = await chooseRelease(deps, tags, stepBackOf, place, checkout, available)
    if (chosen.result) return chosen.result
    const { target, release, follows, newest } = chosen

    if (!target) {
      return {
        ...checkout,
        release,
        upstream: installed ?? checkout.upstream,
        behind: 0,
        ahead: 0,
        incoming: [],
        fetchFailed: error ?? checkout.fetchFailed,
        blocked:
          follows === 'ahead' && newest
            ? `it runs main ahead of ${newest}, and moves to the first release after it`
            : 'already up to date',
      }
    }

    const counted = await out(dir, ['rev-list', '--count', `HEAD..refs/tags/${target}`])
    const log = await out(dir, ['log', '-n10', '--format=%h%x09%s', `HEAD..refs/tags/${target}`])
    return {
      ...checkout,
      release,
      upstream: target,
      behind: Number(counted) || 0,
      ahead: 0,
      incoming: log
        ? log.split('\n').map((line) => {
            const [hash, ...rest] = line.split('\t')
            return { hash: hash ?? '', subject: rest.join('\t') }
          })
        : [],
      fetchFailed: error ?? checkout.fetchFailed,
      blocked: checkout.dirty && !checkout.staleLock ? 'there are uncommitted changes; commit or stash them first' : null,
    }
  }
  return { overlay }
}
