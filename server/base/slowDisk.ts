/**
 * Synchronous disk work that took long, named for the stall line (#611).
 *
 * A stall line said what the host was last doing and what was in flight, and a walk of a project's files held the
 * loop 10–17 s at a time behind whatever label happened to run before it. Work that reads the disk synchronously in
 * bulk — a walk of the tree of spaces, a listing of epics — runs through `timedDisk`, and each run over
 * `SLOW_DISK_MS` is kept, with what it was and the path it read, until the stall line takes it (`take`). In memory
 * only, a handful at most.
 */

/** A synchronous read over this long is named in the next stall line. */
export const SLOW_DISK_MS = 1_000

const KEEP = 8

export interface SlowDisk {
  what: string
  path: string
  ms: number
}

const held: SlowDisk[] = []

/** `work()`, timed: when it holds the loop past `SLOW_DISK_MS`, what it was and where are kept for the stall line. */
export function timedDisk<T>(what: string, path: string, work: () => T, now: () => number = () => performance.now()): T {
  const started = now()
  try {
    return work()
  } finally {
    const ms = now() - started
    if (ms >= SLOW_DISK_MS) {
      held.push({ what, path, ms: Math.round(ms) })
      if (held.length > KEEP) held.shift()
    }
  }
}

/** The slow reads kept since the last take, longest first, and forget them. */
export function takeSlowDisk(): SlowDisk[] {
  const out = held.splice(0).sort((a, b) => b.ms - a.ms)
  return out
}
