import type { AppUpdateStatus } from './appUpdate.ts'
import { hostRead } from './hostRead.ts'

/**
 * Release notes, the page's side: Kehikot's version as Settings › About says
 * it, release lists and notes, and the requests behind them.
 * The fetching, the allowlist and the cache are the server's —
 * `server/git/releaseNotes.ts`. The notes are drawn by `canvas/ReleaseNotes.tsx`
 * through the safe subset in `markdown.ts`.
 */

/** Where Kehikot's own releases are published: the desktop app's repository. */
export const APP_REPO = 'Jalez/kehikko-desktop'
export const APP_NAME = 'Kehikot'

/** One release, as the server reads it. Mirrors `Release` in `server/git/releaseNotes.ts`. */
export interface Release {
  repo: string
  tag: string
  name: string | null
  body: string
  url: string
  publishedAt: string | null
  prerelease: boolean
}

export type ReleaseSummary = Omit<Release, 'body'>

/**
 * Kehikot's version, as Settings › About and "What's new" say it.
 *
 * Inside the desktop app it is the app's own version, as its updater says
 * (`update_status.current`). Anywhere else — a browser tab on a development
 * host — there is no app release to name, so it is the host's own version and
 * says so: "host 0.1.0", never a bare number that reads as a release.
 *
 * `engine` is whether the page runs inside the app at all; while the app has
 * not answered yet (`settled` false) nothing is shown, so the host's version
 * never flashes up where the app's is about to be.
 */
export interface VersionShown {
  kind: 'app' | 'host'
  /** The bare version: `0.1.24`. */
  version: string
  /** The words on the control. */
  text: string
}

export function versionShown(input: {
  app: AppUpdateStatus | null
  engine: boolean
  settled: boolean
  host: string | null
}): VersionShown | null {
  if (input.app?.current) return { kind: 'app', version: input.app.current, text: input.app.current }
  if (input.engine && !input.settled) return null
  if (input.host) return { kind: 'host', version: input.host, text: `host ${input.host}` }
  return null
}

/** The tag a version is released under: `0.1.24` → `v0.1.24`; a tag is left as it is. */
export function tagFor(version: string): string {
  return /^v/i.test(version) ? version : `v${version}`
}

/** "What's new in Kehikot 0.1.24": the dialog's title. */
export function notesTitle(name: string, version: string): string {
  return `What's new in ${name} ${version}`
}

/** The tooltip and accessible name of a notes button. */
export function notesLabel(version: string): string {
  return `Show release notes for ${version}`
}

/** The release page on GitHub, for "Open on GitHub" before or without an answer. */
export function releasePage(repo: string, tag?: string): string {
  return tag ? `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}` : `https://github.com/${repo}/releases`
}

export class NotesTrouble extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly missing: boolean,
    /** Short of GitHub budget: it will be read in a moment, asking again then works. */
    readonly waiting = false,
  ) {
    super(message)
  }
}

export async function fetchNotes(repo: string, tag: string, signal?: AbortSignal): Promise<Release> {
  return notesAt(new URLSearchParams({ repo, tag }), repo, tag, signal)
}

/**
 * A release's notes for the lines under an update's row: the host answers from an installed copy
 * that has them, and asks GitHub only for one no copy has. The dialog reads `fetchNotes`, GitHub's page whole.
 */
export async function fetchSummaryNotes(repo: string, tag: string, signal?: AbortSignal): Promise<Release> {
  return notesAt(new URLSearchParams({ repo, tag, summary: '1' }), repo, tag, signal)
}

async function notesAt(query: URLSearchParams, repo: string, tag: string, signal?: AbortSignal): Promise<Release> {
  const response = await fetch(`/host/release-notes?${query}`, { signal })
  const body = (await response.json().catch(() => null)) as (Release & { error?: string; url?: string }) | null
  if (!response.ok || !body || typeof body.body !== 'string') {
    throw new NotesTrouble(body?.error ?? `Kehikot answered with error ${response.status}`, body?.url ?? releasePage(repo, tag), response.status === 404)
  }
  return body
}

/** Kehikot's or a module's releases; `old` says why the list is the last good one and not a new reading. */
export interface ReleaseList {
  releases: ReleaseSummary[]
  old: string | null
}

export async function fetchReleaseList(repo: string, signal?: AbortSignal): Promise<ReleaseList> {
  const response = await fetch(`/host/releases?${new URLSearchParams({ repo })}`, { signal })
  const body = (await response.json().catch(() => null)) as
    | { releases?: ReleaseSummary[]; error?: string; url?: string; old?: string; waiting?: boolean }
    | null
  if (!response.ok || !body || !Array.isArray(body.releases)) {
    throw new NotesTrouble(
      body?.error ?? `Couldn't read ${repo === APP_REPO ? `${APP_NAME}'s releases` : `the releases of ${repo}`} (error ${response.status}); try again in a moment.`,
      body?.url ?? releasePage(repo),
      false,
      body?.waiting === true,
    )
  }
  return { releases: body.releases, old: typeof body.old === 'string' ? body.old : null }
}

export async function fetchReleases(repo: string, signal?: AbortSignal): Promise<ReleaseSummary[]> {
  return (await fetchReleaseList(repo, signal)).releases
}

/**
 * The host's own version, from `/host/health`; null when it does not say. Asked once per page
 * load, whoever asks (`hostRead`), and again only after the host's stream reopened — a host that
 * restarted may be another version (`forgetRead('health')` in `App.tsx`).
 */
export function fetchHostVersion(signal?: AbortSignal): Promise<string | null> {
  return hostRead(
    'health',
    async () => {
      const response = await fetch('/host/health', { cache: 'no-store' })
      const body = (await response.json().catch(() => null)) as { version?: unknown } | null
      /* Not kept: a host that did not say is asked again by the next reader. */
      if (!response.ok) throw NOT_SAID
      return typeof body?.version === 'string' ? body.version : null
    },
    { signal },
  ).catch((error: unknown) => {
    if (error === NOT_SAID) return null
    throw error
  })
}
const NOT_SAID = new Error('Kehikot did not say its version')

/**
 * Open a web address in the person's browser.
 *
 * In a browser tab this is a new tab. In the desktop app it is the same call:
 * the shell answers every request for a new window by handing a web address to
 * the operating system's opener — the default browser — and opening no window
 * of its own (kehikko-desktop `src-tauri/src/links.rs`). Only `https:` is
 * opened from here; anything else is refused and false is returned.
 */
export function openExternal(url: string, open: (url: string) => unknown = (one) => window.open(one, '_blank', 'noopener,noreferrer')): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  open(parsed.href)
  return true
}

/** "19 Oct 2026", for a release row. */
export function releaseDate(at: string | null): string | null {
  if (!at) return null
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
}
