import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readBundleInfo } from 'kehikot-module-protocol/bundle'
import { protocolPin } from './moduleReleases.ts'
import { getHttps, privateReleases, type Get } from './privateReleases.ts'
import type { Source } from './updatePlaces.ts'
import type { Tags } from '../git/versions.ts'
import type { FeedRelease } from './updateFeed.ts'
import { isRelease, releasesNewestFirst } from '../../src/shared/moduleReleases.ts'
import type { AppProtocol } from '../../src/shared/worksWith.ts'

export const SMALL_TIMEOUT_MS = 20_000
/** A tag's protocol pin is read at most this often per tag that failed to read. */
export const NEED_RETRY_MS = 10 * 60_000

export interface BundleDeps {
  /** `installsDir()`. */
  root: string
  /** The repository an installed module's list entry names, by id; null when it is on no list, or not on GitHub. */
  repoOf(id: string): string | null
  /** The tags of a remote, cached (`TagLister`). */
  tags?: { tags(url: string, fresh?: boolean): Promise<Tags> }
  /**
   * The signed update feed (`updateFeed.ts`): for a repository it lists, its releases and each
   * one's protocol pin come from it — no `git ls-remote`, no `package.json` per tag. A repository
   * it does not list, or no feed, is read from the remote as before.
   */
  feed?: { releasesOf(repo: string): readonly FeedRelease[] | null }
  /** The protocol package this host has. */
  have?: string
  /** The `protocol` of the module's list entry, when it names one. */
  entryProtocol?(id: string): string | undefined
  apps?(): readonly AppProtocol[] | null
  fetch?: Get
  /** The person's own GitHub login, read each time it is needed (`privateReleases.ts`); null when there is none. Left out: signed out only. */
  login?(): Promise<string | null>
  /** This machine, as a bundle names one. Default `platformHere()`. */
  platform?: string
  log?(line: string): void
  now?(): number
}

/** `unreadable`: nothing is known of it, as its repository is private and no login here reads it. */
export type Found = { ok: true; tag: string; url: string; sha256: string } | { ok: false; none: boolean; unreadable?: true; why: string }

/** Whether `dir` holds an unpacked bundle. */
export function isBundle(dir: string): boolean {
  return readBundleInfo(dir) !== null
}

/** The release a bundle in `dir` is, `v1.6.0`, or null. */
export function bundleRelease(dir: string): string | null {
  const info = readBundleInfo(dir)
  return info ? `v${info.version}` : null
}

/** How a size is said: "1.2 MB", "820 MB", "5.9 GB". */
export function sizeSaid(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} kB`
}

/** What a host before this one read (`KEPT_RELEASES`). One that cannot be read is none, and the first look reads as before. */
function readKept(file: string): { releases: [string, string[]][]; needs: [string, string | null][] } {
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { releases?: object | null; needs?: object | null; privateRead?: unknown }
    const isTag = (tag: unknown): tag is string => typeof tag === 'string' && isRelease(tag)
    /* "None" from a host that read signed out only may be a private release's 404: read again. */
    const isNeed = (one: [string, unknown]): one is [string, string | null] => typeof one[1] === 'string' || (one[1] === null && kept.privateRead === true)
    return {
      releases: Object.entries(kept.releases ?? {}).flatMap(([url, list]): [string, string[]][] => (Array.isArray(list) ? [[url, releasesNewestFirst(list.filter(isTag))]] : [])),
      needs: Object.entries(kept.needs ?? {}).filter(isNeed),
    }
  } catch {
    return { releases: [], needs: [] }
  }
}

/**
 * Where a module's releases and each one's protocol need are read from: the update feed for a
 * repository it lists, otherwise the remote's tags (`TagLister`) and each tag's `package.json`.
 * Both kept, so an answer is not asked for twice.
 */
export function releaseReader(deps: Pick<BundleDeps, 'tags' | 'feed'>, get: Get, privates: ReturnType<typeof privateReleases>, now: () => number, keptAt: string | null = null) {
  /* `guess`: taken as none because no login here reads it. Good enough to update by, asked again after `NEED_RETRY_MS`, never kept. */
  const { needs, releasesOf, keep } = releaseCache(keptAt, now)

  /** A tag's protocol need: the feed's when it has the release, else its package.json's pin, read once from GitHub's raw files (HTTPS; a private repository's with the login) and kept. */
  async function needOf(source: Source, tag: string): Promise<string | null> {
    const fed = deps.feed?.releasesOf(source.repo)?.find((one) => one.tag === tag)
    if (fed) return fed.protocol
    const key = `${source.repo}\u0000${tag}`
    const known = needs.get(key)
    if (known && ((known.ok && !known.guess) || now() - known.at < NEED_RETRY_MS)) return known.need
    try {
      const response = await getHttps(get, `https://raw.githubusercontent.com/${source.repo}/${tag}/package.json`, { timeoutMs: SMALL_TIMEOUT_MS })
      if (!response.ok) {
        await response.body?.cancel()
        const theirs = response.status === 404 ? await privates.packageOf(source.repo, tag) : null
        const need = theirs && typeof theirs === 'object' ? protocolPin(theirs.text.slice(0, 256 * 1024)) : null
        needs.set(key, { need, at: now(), ok: theirs !== null, guess: theirs === 'unreadable' })
        keep()
        return need
      }
      const need = protocolPin((await response.text()).slice(0, 256 * 1024))
      needs.set(key, { need, at: now(), ok: true })
      keep()
      return need
    } catch {
      needs.set(key, { need: null, at: now(), ok: false })
      return null
    }
  }

  /** The releases on the module's repository, newest first; the last list known when `fetch` is false. */
  async function releases(source: Source, fetch: boolean, fresh = true): Promise<{ releases: string[]; error: string | null }> {
    const url = `https://github.com/${source.repo}.git`
    const fed = fetch ? deps.feed?.releasesOf(source.repo) : null
    if (fed) {
      const list = releasesNewestFirst(fed.map((one) => one.tag))
      releasesOf.set(url, list)
      keep()
      return { releases: list, error: null }
    }
    if (!fetch || !deps.tags) return { releases: releasesOf.get(url) ?? [], error: null }
    const got = await deps.tags.tags(url, fresh)
    if (!got.ok) return { releases: releasesOf.get(url) ?? [], error: got.why }
    const list = releasesNewestFirst(got.tags)
    releasesOf.set(url, list)
    keep()
    return { releases: list, error: null }
  }

  /** Whether a tag's need is known here, with nothing asked: in the feed, or read and kept (`needOf`). */
  function knows(source: Source, tag: string): boolean {
    if (deps.feed?.releasesOf(source.repo)?.some((one) => one.tag === tag)) return true
    return needs.get(`${source.repo}\u0000${tag}`)?.ok === true
  }

  /**
   * A tag's need known without asking: the installed release's, which its own `bundle.json` says
   * (`protocol`, the pin it was built with). Kept as a read answer, so it is never asked of GitHub.
   */
  function known(source: Source, tag: string, need: string | null): void {
    needs.set(`${source.repo}\u0000${tag}`, { need, at: now(), ok: true })
  }

  return { needOf, releases, known, knows }
}

function releaseCache(keptAt: string | null, now: () => number) {
  const needs = new Map<string, { need: string | null; at: number; ok: boolean; guess?: boolean }>()
  const releasesOf = new Map<string, string[]>()

  if (keptAt) {
    const kept = readKept(keptAt)
    for (const [url, list] of kept.releases) releasesOf.set(url, list)
    for (const [key, need] of kept.needs) needs.set(key, { need, at: now(), ok: true })
  }

  /** Keep what was read, for the next host's first look. Written only when it changed; a failure to write costs only that. */
  let keptText = ''
  function keep(): void {
    if (!keptAt) return
    const text = `${JSON.stringify({
      releases: Object.fromEntries(releasesOf),
      privateRead: true,
      needs: Object.fromEntries([...needs].filter(([, one]) => one.ok && !one.guess).map(([key, one]) => [key, one.need])),
    })}\n`
    if (text === keptText) return
    /* Beside the copies, in the folder a bundle was installed into: never made here. */
    try {
      const tmp = `${keptAt}.writing-${process.pid}`
      writeFileSync(tmp, text)
      renameSync(tmp, keptAt)
      keptText = text
    } catch {
      /* The next check writes it again. */
    }
  }
  return { needs, releasesOf, keep }
}
