import { existsSync } from 'node:fs'

import { mapAtOnce } from '../base/atOnce.ts'
import { whyOfFailure } from '../git/gitAuth.ts'
import { clearStaleLocks, lockNamedIn, lockSaid } from '../git/gitLocks.ts'
import type { Checkout, Incoming, Place, Reading, Unreadable } from './updatePlaces.ts'
import { QUIET_ENV } from '../base/quietEnv.ts'
import { startTurn } from '../base/startTurn.ts'
import { because } from '../base/traffic.ts'
import { bundleRelease, isBundle } from './moduleBundles.ts'
import { readBundleInfo } from 'kehikot-module-protocol/bundle'
import { releasesNewestFirst } from '../../src/shared/moduleReleases.ts'

/**
 * Whether the programs this host runs are behind what is on GitHub, and
 * bringing them level.
 *
 * ## What "the installed version" is here
 *
 * Nothing is downloaded. The desktop app runs `run.sh` in a checkout, and
 * the host runs each module's `run.sh` in its checkout, so the version a person
 * is looking at IS whatever those working trees have checked out. An update is
 * therefore not a download: it is the checkout catching up with the branch it
 * tracks. This reads each one — the host's own, and every registered module
 * that names a `dir` — and says how far behind it is. (An installed copy that
 * can be built is built here, on this machine, once it has moved: `Place.build`,
 * `moduleBuilds.ts`. Its `run.sh` serves that build while it is the commit's.)
 *
 * ## What an update will and will not do
 *
 * `git merge --ff-only` onto the branch's own upstream, and nothing else. It
 * refuses a checkout with uncommitted changes, one with commits of its own that
 * are not pushed, one on no tracked branch, and one already level — each with a
 * sentence, because these are somebody's working trees and the right response
 * to any of those is a person deciding, not this host merging. Untracked files
 * do not block it; git itself refuses if one would be overwritten, and that
 * refusal is passed on.
 *
 * ## No prompts, ever
 *
 * Every git call runs with `GIT_TERMINAL_PROMPT=0` and ssh in batch mode, so a
 * remote that wants a password fails and says so instead of hanging a server
 * that has no terminal to ask in.
 */

/** A place as it is said: without the follower and the builder, which are not data. */
function said(place: Place): Omit<Place, 'releases' | 'build' | 'bundles' | 'gitCopy'> {
  const { releases: _releases, build: _build, bundles: _bundles, gitCopy: _gitCopy, ...rest } = place
  return rest
}

/**
 * Whether there is something for an update to do: a newer release for a copy
 * that runs releases, new commits on its branch for anything else.
 */
export function hasUpdate(c: Pick<Checkout, 'behind' | 'release'>): boolean {
  return c.release && c.release.follows !== 'main' ? c.release.target !== null : c.behind > 0
}

const INCOMING_MAX = 10
/** How many checkouts are read at once: each is a few local `git`s, and a press reads every one. */
export const LOCAL_AT_ONCE = 6
const FETCH_TIMEOUT_MS = 20_000
const LOCAL_TIMEOUT_MS = 10_000

export const CANCELLED = 'cancelled'

type Ran = { ok: true; out: string } | { ok: false; why: string; lock?: boolean }

/** Why an update did not happen; a leftover-lock sentence already says so and is not prefixed. */
export function notUpdated(place: { name: string }, ran: { why: string; lock?: boolean }, context = ''): string {
  return ran.lock ? `${place.name} was not updated. ${ran.why}` : `${place.name} was not updated: ${context}${ran.why}`
}

export async function git(dir: string, args: string[], timeout = LOCAL_TIMEOUT_MS, signal?: AbortSignal, retried = false): Promise<Ran> {
  await startTurn()
  if (signal?.aborted) return { ok: false, why: CANCELLED }
  const child = Bun.spawn(['git', '-C', dir, ...args], {
    env: QUIET_ENV,
    stdout: 'pipe',
    stderr: 'pipe',
    stdin: 'ignore',
  })
  const timer = setTimeout(() => child.kill(), timeout)
  /* A person pressing Cancel closes the request, and the git it started goes
     with it rather than finishing a fetch nobody is waiting for. */
  const stop = () => child.kill()
  signal?.addEventListener('abort', stop, { once: true })
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  clearTimeout(timer)
  signal?.removeEventListener('abort', stop)
  if (code === 0) return { ok: true, out: out.trim() }
  if (signal?.aborted) return { ok: false, why: CANCELLED }
  /* A leftover lock: clear it when it is safe to (an installed copy, old, no git running) and go again once. */
  const lock = lockNamedIn(err)
  if (lock) {
    if (!retried && (await clearStaleLocks(dir)).some((left) => left.removed)) return git(dir, args, timeout, signal, true)
    return { ok: false, why: lockSaid(lock, dir), lock: true }
  }
  if (child.signalCode) return { ok: false, why: `git ${args[0]} took longer than ${timeout / 1000}s and was stopped` }
  const plain = (err.trim() || out.trim() || `git ${args[0]} failed`).split('\n').slice(-3).join(' ')
  return { ok: false, why: await whyOfFailure(err, ['git', '-C', dir, ...args], plain) }
}

/** The newest release (`vX.Y.Z`) a checkout's HEAD is tagged with, or null. */
export async function releaseAt(dir: string): Promise<string | null> {
  /* A ready-built bundle is no checkout: its bundle.json says which release it is. */
  const bundled = bundleRelease(dir)
  if (bundled) return bundled
  const tags = await git(dir, ['tag', '--points-at', 'HEAD'])
  if (!tags.ok) return null
  return releasesNewestFirst(tags.out.split('\n').filter(Boolean))[0] ?? null
}

/** The commit a checkout is on, in full, or null when that cannot be read. */
export async function headOf(dir: string): Promise<string | null> {
  const bundled = readBundleInfo(dir)
  if (bundled) return bundled.commit
  const head = await git(dir, ['rev-parse', 'HEAD'])
  return head.ok && head.out ? head.out : null
}

/** The files that differ between two commits of a checkout, or null when either is not in it. */
export async function changedBetween(dir: string, from: string, to: string): Promise<string[] | null> {
  const diff = await git(dir, ['diff', '--name-only', from, to])
  return diff.ok ? diff.out.split('\n').filter(Boolean) : null
}

/**
 * When each repository was last fetched. A page polling, a second window and a
 * person pressing "check now" should not become three fetches in a minute.
 */
const fetchedAt = new Map<string, number>()
const FETCH_AT_MOST_EVERY_MS = 60_000

/** The places worth reading: one per repository, the first name kept. */
export async function topLevels(places: readonly Place[]): Promise<{ places: Place[]; unreadable: Unreadable[] }> {
  /* Each asked at once (a git each, a few at a time), then kept in the order given. */
  const tops = await mapAtOnce(places, LOCAL_AT_ONCE, async (place): Promise<{ place: Place; top: string } | { unreadable: Unreadable }> => {
    if (!existsSync(place.dir)) return { unreadable: { ...said(place), error: `${place.dir} is not there` } }
    /* An installed bundle is read without git, at its own folder. */
    if (place.bundles && isBundle(place.dir)) return { place, top: '' }
    const top = await git(place.dir, ['rev-parse', '--show-toplevel'])
    if (!top.ok) return { unreadable: { ...said(place), error: 'not a git checkout, so there is nothing to compare it with' } }
    return { place, top: top.out }
  })
  const seen = new Set<string>()
  const out: Place[] = []
  const unreadable: Unreadable[] = []
  for (const one of tops) {
    if ('unreadable' in one) {
      unreadable.push(one.unreadable)
      continue
    }
    if (one.top === '') {
      out.push(one.place)
      continue
    }
    if (seen.has(one.top)) continue
    seen.add(one.top)
    out.push({ ...one.place, dir: one.top })
  }
  return { places: out, unreadable }
}

/**
 * What each remote branch was when `git ls-remote` was last asked, per checkout and ref, so two
 * pages' automatic checks in a minute ask the remote once.
 */
const remoteAt = new Map<string, { at: number; commit: string }>()

/**
 * Whether the branch `upstream` names has moved on its remote since this checkout last fetched it:
 * one `git ls-remote` (asked at most once a minute), compared with the local `upstream` ref. Null
 * with why when the remote could not be asked.
 */
async function remoteMoved(dir: string, upstream: string, signal?: AbortSignal): Promise<{ moved: boolean } | { why: string }> {
  const slash = upstream.indexOf('/')
  if (slash <= 0) return { moved: false }
  const remote = upstream.slice(0, slash)
  const ref = `refs/heads/${upstream.slice(slash + 1)}`
  const key = `${dir}\u0000${ref}`
  let there = remoteAt.get(key)
  if (!there || Date.now() - there.at > FETCH_AT_MOST_EVERY_MS) {
    const listed = await because('update check: compare with the remote', () => git(dir, ['ls-remote', '--exit-code', remote, ref], FETCH_TIMEOUT_MS, signal))
    if (!listed.ok) return { why: listed.why }
    const commit = listed.out.split(/\s+/)[0] ?? ''
    there = { at: Date.now(), commit }
    remoteAt.set(key, there)
  }
  const here = await git(dir, ['rev-parse', upstream])
  return { moved: !here.ok || here.out !== there.commit }
}

/**
 * One checkout, read; fetched first when `fetch` and not fetched in the last minute.
 *
 * `fetch: 'compare'` is the automatic check: the remote is asked with `git ls-remote` whether the
 * branch moved, and fetched only when it did — and then only for an installed copy, which nobody
 * edits. A checkout somebody edits is never fetched by the automatic check; it says `waiting`, and
 * Check now (`fetch: true`) fetches it.
 */
export async function readCheckout(place: Place, fetch: boolean | 'compare', signal?: AbortSignal): Promise<Reading> {
  const { dir } = place
  if (place.bundles && isBundle(dir)) return place.bundles.read(place, fetch)
  const head = await git(dir, ['rev-parse', '--short', 'HEAD'])
  if (!head.ok) return { ...said(place), error: head.why }

  const branchRead = await git(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const branch = branchRead.ok ? branchRead.out : null

  const upstreamRead = await git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  const upstream = upstreamRead.ok ? upstreamRead.out : null

  let fetchFailed: string | null = null
  let waiting = false
  if (fetch && upstream) {
    const last = fetchedAt.get(dir) ?? 0
    if (Date.now() - last > FETCH_AT_MOST_EVERY_MS) {
      const remote = upstream.split('/')[0] ?? 'origin'
      let go = fetch === true
      if (fetch === 'compare') {
        const compared = await remoteMoved(dir, upstream, signal)
        if ('why' in compared) fetchFailed = compared.why
        else if (compared.moved && place.releases) go = true
        else if (compared.moved) waiting = true
      }
      if (go) {
        const fetched = await because(fetch === true ? 'update check: fetch (Check now)' : 'update check: fetch, the remote moved', () =>
          git(dir, ['fetch', '--quiet', '--no-tags', remote], FETCH_TIMEOUT_MS, signal),
        )
        if (fetched.ok) {
          fetchedAt.set(dir, Date.now())
          remoteAt.delete(`${dir}\u0000refs/heads/${upstream.slice(upstream.indexOf('/') + 1)}`)
        } else fetchFailed = fetched.why
      }
    }
  }

  const status = await git(dir, ['status', '--porcelain', '--untracked-files=no'])
  const dirty = status.ok ? status.out.length > 0 : false
  const staleLock = status.ok && dirty && onlyLockfile(status.out)

  let ahead = 0
  let behind = 0
  let incoming: Incoming[] = []
  if (upstream) {
    const counts = await git(dir, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'])
    if (counts.ok) {
      const [a, b] = counts.out.split(/\s+/).map(Number)
      ahead = a || 0
      behind = b || 0
    }
    if (behind > 0) {
      const log = await git(dir, ['log', `-n${INCOMING_MAX}`, '--format=%h%x09%s', 'HEAD..@{u}'])
      if (log.ok && log.out) {
        incoming = log.out.split('\n').map((line) => {
          const [hash, ...rest] = line.split('\t')
          return { hash: hash ?? '', subject: rest.join('\t') }
        })
      }
    }
  }

  const checkout: Checkout = {
    ...said(place),
    branch,
    commit: head.out,
    dirty,
    staleLock,
    upstream,
    behind,
    ahead,
    incoming,
    fetchFailed,
    blocked: null,
    ...(waiting ? { waiting } : {}),
  }
  checkout.blocked = blockedBy(checkout)
  /* An installed copy's releases: `git ls-remote --tags`, and a fetch only when a tag is new. */
  return place.releases ? place.releases.overlay(place, checkout, fetch !== false) : checkout
}

/**
 * The files an update of this checkout would change: what differs between it
 * and its upstream as last fetched. Local — nothing is asked of the remote —
 * so it is exactly as fresh as the "N new commits" beside it.
 */
export async function incomingFiles(dir: string, to = '@{u}'): Promise<string[]> {
  const diff = await git(dir, ['diff', '--name-only', 'HEAD', to])
  return diff.ok && diff.out ? diff.out.split('\n') : []
}

/** Whether `git status --porcelain` lists `bun.lock` and nothing else. */
function onlyLockfile(porcelain: string): boolean {
  const lines = porcelain.split('\n').filter(Boolean)
  /* `git()` trims the output, which eats the leading space of ` M bun.lock`; only an unstaged edit counts. */
  return lines.length === 1 && lines[0] === 'M bun.lock'
}

/** Why an update would refuse, as a sentence, or null when it would go ahead. */
export function blockedBy(c: Pick<Checkout, 'branch' | 'upstream' | 'dirty' | 'ahead' | 'behind'> & { staleLock?: boolean }): string | null {
  if (!c.branch) return "it isn't on a branch, so there is nothing to update it to"
  if (!c.upstream) return `the branch ${c.branch} isn't linked to a remote branch`
  if (c.dirty && !c.staleLock) return 'there are uncommitted changes; commit or stash them first'
  if (c.ahead > 0)
    return `${c.branch} has ${c.ahead} commit${c.ahead === 1 ? '' : 's'} of its own that ${c.upstream} does not — pull or push it by hand`
  if (c.behind === 0) return 'already up to date'
  return null
}
