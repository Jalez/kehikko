import { readFileSync, renameSync, writeFileSync } from 'node:fs'

import { BUNDLE_ASK_EVERY_MS } from '../../src/shared/autoUpdates.ts'
import type { Source } from './updatePlaces.ts'

/**
 * How long an installed bundle waits for the bundle of a release that has none yet, before its
 * update goes the git way (`waitsForBundle`). A release's tag is pushed some minutes before its
 * bundle is uploaded (the release run builds and tests in between): an update read in that gap
 * found no bundle and installed a git checkout, which then ran as a process of its own, never
 * shared (H6). A release that still has none after this is one that publishes none.
 */
export const BUNDLE_WAIT_MS = 60 * 60_000
/** A release not asked about for this long is forgotten. */
const FORGET_MS = 30 * 24 * 60 * 60_000

type Missing = { first: number; asked: number }

function read(file: string): Map<string, Missing> {
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Partial<Missing> | null>
    return new Map(Object.entries(kept).filter((one): one is [string, Missing] => Number.isFinite(one[1]?.first) && Number.isFinite(one[1]?.asked)))
  } catch {
    /* None kept yet, or not a file this host can use. */
    return new Map()
  }
}

/**
 * The releases found with no bundle (repository, tag): when each was first and last asked for one. Kept in
 * `file`, beside the installed copies, so a host that starts again goes on with the wait it was in: kept in
 * memory, every restart began the hour anew.
 */
export function missingBundles(now: () => number, file: string) {
  const missing = read(file)

  function keep(): void {
    for (const [key, one] of missing) if (now() - one.asked > FORGET_MS) missing.delete(key)
    try {
      const writing = `${file}.writing-${process.pid}`
      writeFileSync(writing, `${JSON.stringify(Object.fromEntries(missing))}\n`)
      renameSync(writing, file)
    } catch {
      /* Kept in memory then: only a restart would begin the wait again. */
    }
  }

  const keyOf = (source: Source, tag: string) => `${source.repo} ${tag}`
  /** A time kept before the clock was set back is taken as now, or its wait would not end. */
  const kept = (source: Source, tag: string): Missing | null => {
    const one = missing.get(keyOf(source, tag))
    return one ? { first: Math.min(one.first, now()), asked: Math.min(one.asked, now()) } : null
  }

  /**
   * Whether an update to `tag` should wait for its bundle rather than go the git way: true from the
   * first time it was found with none, for `BUNDLE_WAIT_MS`.
   */
  function waitsForBundle(source: Source, tag: string): boolean {
    const first = kept(source, tag)?.first ?? now()
    missing.set(keyOf(source, tag), { first, asked: now() })
    keep()
    return now() - first < BUNDLE_WAIT_MS
  }

  /**
   * Until when a release last found with no bundle is left alone: `BUNDLE_ASK_EVERY_MS` after it was
   * asked, or the end of its wait (`BUNDLE_WAIT_MS`) when that is sooner. Null: ask now.
   */
  function quietUntil(source: Source, tag: string): number | null {
    const one = kept(source, tag)
    if (!one) return null
    const until = Math.min(one.asked + BUNDLE_ASK_EVERY_MS, one.first + BUNDLE_WAIT_MS)
    return now() < until ? until : null
  }

  return { waitsForBundle, quietUntil }
}
