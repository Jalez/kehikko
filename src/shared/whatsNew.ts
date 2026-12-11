import { z } from 'zod'

import { compareReleases, isRelease, releaseVersion, type Follows } from './moduleReleases.ts'
import { compareVersions } from './worksWith.ts'

/**
 * "What's new": Kehikot and every installed module, in one dialog of release notes.
 *
 * It is a viewer, opened by the person — from Help, a module's notes, or an Inbox mention — and it lists what is
 * installed: Kehikot's running release and each module's, with their notes. Nothing is remembered about what the
 * person read, and nothing tells of an update by itself: the person asked for the header's "What's new" out, and
 * update news is the modules menu's own ("Updated" on a module that moved, a border on one that can).
 *
 * This file is pure apart from the page's requests at the bottom.
 */

export const APP_ITEM = 'kehikot'

export const positionSchema = z.object({
  /** The release tag the copy is on (`v1.6.0`), or null when it is on `main`. */
  release: z.string().max(64).nullable(),
  /** The commit, for a copy that follows `main`; null when not known. */
  commit: z.string().max(64).nullable(),
})
export type Position = z.infer<typeof positionSchema>

/** One installed module as the server reads it for "What's new". */
export interface InstalledModule {
  id: string
  name: string
  /** `owner/repo` on GitHub, where its release notes are; null elsewhere. */
  repo: string | null
  follows: Follows
  position: Position
  /** "Works with Kehikot 0.1.39 and later", by tag, for the installed release. */
  works: Record<string, string>
}

/** What `GET /host/whats-new` answers. */
export interface WhatsNewAnswer {
  modules: InstalledModule[]
  /** Modules an update is running on right now: "Preparing…" rows until it has finished. */
  updating: string[]
}

/** The id a module has now: one spelled `roadmap.<name>` before the rename is `kehikot.<name>`. */
export const idOf = (id: string): string => (id.startsWith('roadmap.') ? `kehikot.${id.slice('roadmap.'.length)}` : id)

/** The later of two positions: a release over `main`, a newer release over an older one. */
function later(a: Position, b: Position): Position {
  if (a.release && b.release) return compareReleases(b.release, a.release) > 0 ? b : a
  return a.release ? a : b.release ? b : a
}

/** One entry per module id, wherever the entries came from; the later position is what is installed. */
export function oneEach(modules: readonly InstalledModule[]): InstalledModule[] {
  const byId = new Map<string, InstalledModule>()
  for (const one of modules) {
    const id = idOf(one.id)
    const held = byId.get(id)
    if (!held) byId.set(id, id === one.id ? one : { ...one, id })
    else if (later(held.position, one.position) !== held.position) byId.set(id, { ...one, id })
  }
  return [...byId.values()]
}

/** One row of the dialog: Kehikot, or one module. */
export interface NewsItem {
  id: string
  kind: 'app' | 'module'
  name: string
  repo: string | null
  /** "0.1.43", "1.6.0", or a commit of a copy following main. */
  to: string
  /** The releases whose notes are shown, newest first; empty for a copy following main. */
  tags: string[]
  follows: Follows | 'app'
  /** "Works with Kehikot …" by tag. */
  works: Record<string, string>
  /** An update is still running on it: a "Preparing…" row until it has finished. */
  preparing: boolean
}

/** "2 releases", "1 release", or null when there are none to count. */
export function releasesSaid(count: number): string | null {
  if (count <= 0) return null
  return count === 1 ? '1 release' : `${count} releases`
}

export const FOLLOWING_MAIN = 'follows the latest version (no releases yet)'

/** The app's releases after `from` up to `to`, newest first, from GitHub's list; null when the list is not known. */
export function appRange(listed: readonly string[] | null, from: string | null, to: string): string[] | null {
  if (!listed) return null
  return [...new Set(listed)]
    .filter((tag) => /^v?\d+\.\d+\.\d+$/.test(tag))
    .filter((tag) => {
      const v = tag.replace(/^v/i, '')
      return compareVersions(v, to) <= 0 && (from === null || compareVersions(v, from) > 0)
    })
    .sort((a, b) => compareVersions(b.replace(/^v/i, ''), a.replace(/^v/i, '')))
}

const short = (commit: string | null) => (commit ? commit.slice(0, 7) : 'main')

/**
 * The rows of the dialog: Kehikot first (inside the desktop app, at its running release), then every installed
 * module by name, each at its installed release.
 */
export function newsItems(input: {
  answer: WhatsNewAnswer
  /** The running app's version, inside the desktop app; null elsewhere. */
  app: string | null
}): NewsItem[] {
  const { answer, app } = input
  const updating = new Set(answer.updating)
  const items: NewsItem[] = []
  if (app) {
    items.push({ id: APP_ITEM, kind: 'app', name: 'Kehikot', repo: null, to: app, tags: [`v${app.replace(/^v/i, '')}`], follows: 'app', works: {}, preparing: false })
  }
  const modules = oneEach(answer.modules).map((one): NewsItem => {
    const onMain = !one.position.release
    const preparing = updating.has(one.id)
    return {
      id: one.id,
      kind: 'module',
      name: one.name,
      repo: one.repo,
      to: onMain ? short(one.position.commit) : releaseVersion(one.position.release!),
      tags: onMain || preparing ? [] : [one.position.release!],
      follows: one.follows,
      works: one.works,
      preparing,
    }
  })
  return [...items, ...modules.sort((a, b) => a.name.localeCompare(b.name))]
}

/**
 * Items merged into what the dialog already shows: a row updated in place (a "Preparing…" row filled in), a new
 * one added at the end. A "Preparing…" row whose module is not installed any more goes.
 */
export function mergeItems(shown: readonly NewsItem[], next: readonly NewsItem[]): NewsItem[] {
  const byId = new Map(next.map((one) => [one.id, one]))
  const merged = shown.flatMap((one) => {
    const fresh = byId.get(one.id)
    if (!fresh) return one.preparing ? [] : [one]
    /* A later release of the same module: the notes shown grow from what was shown. */
    return [{ ...fresh, tags: [...new Set([...fresh.tags, ...one.tags])].sort((a, b) => (isRelease(a) && isRelease(b) ? compareReleases(b, a) : 0)) }]
  })
  for (const one of next) if (!shown.some((was) => was.id === one.id)) merged.push(one)
  /* One row per id, whatever either side held. */
  return merged.filter((one, at) => merged.findIndex((other) => other.id === one.id) === at)
}

/* ---- the page's side ---- */

/** Where What's new opens: a row, one of its releases, and a handle marked in its notes (an Inbox mention). */
export interface OpenAt {
  /** The row to open at: `APP_ITEM`, or a module's id (a container's Help → What's new…). */
  item: string
  /** With a release and a handle (an Inbox mention): that release, scrolled to and marked. */
  tag?: string
  login?: string
}

export type Poke = { updated: string } | { failed: string }

/**
 * A full answer with one module read again (`GET /host/whats-new?module=`): that module's row replaced (or added),
 * and what is updating taken from the newer read. Every other row is the one already held.
 */
export function withModule(held: WhatsNewAnswer, fresh: WhatsNewAnswer, id: string): WhatsNewAnswer {
  const one = fresh.modules.find((module) => module.id === id)
  const modules = held.modules.some((module) => module.id === id)
    ? held.modules.flatMap((module) => (module.id !== id ? [module] : one ? [one] : []))
    : one
      ? [...held.modules, one]
      : held.modules
  return { ...held, updating: fresh.updating, modules }
}
