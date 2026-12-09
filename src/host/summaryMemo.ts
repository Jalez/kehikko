import { fetchSummaryNotes, type fetchNotes } from './releaseNotes.ts'
import { noteSummaries } from './updateSummaries.ts'
import type { ModuleRelease } from '../shared/moduleReleases.ts'

/**
 * Each release's summary lines, held once per page: what the Updates rows show
 * (`src/canvas/UpdateSummaries.tsx`). Filled two ways, and read the same way:
 *
 *  - from the check's answer, before any row is drawn (`knowLines`): the host
 *    put the update feed's lines on each release (`release.lines`), so a row
 *    that opens reads nothing;
 *  - by asking the host for one release's notes (`summariesOf`), for a release
 *    the feed did not have — a module somebody made, or no feed.
 *
 * A failure is forgotten, so the next open asks again.
 */

const memo = new Map<string, Promise<string[]>>()
/** The lines in hand now, so a row draws them in its first frame rather than after a promise settles. */
const known = new Map<string, string[]>()

const keyOf = (repo: string, tag: string) => `${repo}@${tag}`

function hold(key: string, lines: string[]): string[] {
  known.set(key, lines)
  return lines
}

/** One release's summary lines, asked once per page. */
export function summariesOf(repo: string, tag: string, load: typeof fetchNotes = fetchSummaryNotes): Promise<string[]> {
  const key = keyOf(repo, tag)
  const kept = memo.get(key)
  if (kept) return kept
  const asked = load(repo, tag).then((release) => hold(key, noteSummaries(release.body)))
  memo.set(key, asked)
  asked.catch(() => memo.delete(key))
  return asked
}

/** A release's lines when they are in hand now; undefined when they would have to be read. */
export function linesKnown(repo: string, tag: string): string[] | undefined {
  return known.get(keyOf(repo, tag))
}

/** The lines a check's answer carried for a release's rows (`ModuleRelease.lines`): held as if they had been read. */
export function knowLines(release: Pick<ModuleRelease, 'repo' | 'lines'>): void {
  if (!release.repo || !release.lines) return
  for (const [tag, lines] of Object.entries(release.lines)) {
    const key = keyOf(release.repo, tag)
    memo.set(key, Promise.resolve(hold(key, lines)))
  }
}

/** For tests: forget what was read. */
export function forgetSummaries(): void {
  memo.clear()
  known.clear()
}
