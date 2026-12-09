import { sep } from 'node:path'

import { KEHIKOT_DIR } from 'kehikot-module-protocol'

import { timedDisk } from './slowDisk.ts'

/**
 * One walk of a project's tree of spaces shared by every read of one moment (#548).
 *
 * `spaceTree` read every `space.json` and every epic file from disk, synchronously, on each call; the map's
 * `tree`, `links` and `states` each walked again, and the host's settled news (`AskedReads.print`) re-ran every
 * remembered read on every piece of news. With a few agents at work that was a full core, and a module waited 12 s
 * for `spaces.tree`.
 *
 * Here a walk is kept only for a project whose `.kehikot/` the content watcher is watching (`treeMemoFor.watched`,
 * set by the server), and only until anything is written that it may have read — `treeWritten`, called by the
 * tree's one writer, the epic writers, every content announcement and every raw event the watcher hears, a hand edit
 * included — and never longer than `TREE_MEMO_MS` whatever happens. A project nobody watches is read from disk every
 * time, as before: nothing would say a hand edit there. In memory only.
 */

/** The longest a walk is kept, in ms, even when nothing says it changed. */
export const TREE_MEMO_MS = 500

/** What a key names, for a slow read in the stall line: `<what>\n<path>`. */
function timedRead<T>(key: string, read: () => T): T {
  const cut = key.indexOf('\n')
  return timedDisk(cut < 0 ? key : `a read of ${key.slice(0, cut)}`, cut < 0 ? '' : key.slice(cut + 1), read)
}

/** Whether a project's tree may be kept: one the content watcher watches. Set by the server; none by default. */
export const treeMemoFor: { watched: (root: string) => boolean } = { watched: () => false }

let generation = 0
const kept = new Map<string, { generation: number; at: number; value: unknown }>()

/** Something a walk reads was written: every kept walk is read again on its next ask. */
export function treeWritten(): void {
  generation += 1
  kept.clear()
  between.clear()
  reading?.clear()
}

/** What a tree has been read as since anything was last written, per key: how many times it changed so far. For the tests and a reader's own memo. */
export const treeGeneration = (): number => generation

/*
 * Between readings (#611, second half). `oneReading` made each read once per request, but every request still read the
 * whole tree from disk again: the orchestrator's view, the Inbox's "what is still there", the epics listing and the
 * tracker's refs each walked 400 spaces, several times a second with a page and a few modules open (47% of the host's
 * CPU in the replay was the orchestrator's view alone). So a read of a project the content watcher watches is also kept
 * across requests, until `treeWritten` (this host's writes, and every raw event the watcher hears — a hand edit, a
 * module's write) and never longer than `BETWEEN_MS`. A project nobody watches is still read from disk every time.
 * Until the space tree is held in memory by its writer (the store that replaces these reads), this is the memo.
 */
export const BETWEEN_MS = 10_000
const between = new Map<string, { at: number; value: unknown }>()

/** The project a key's path names: the path itself, or the project whose `.kehikot` it is. */
function rootOfKey(key: string): string | null {
  const cut = key.indexOf('\n')
  if (cut < 0) return null
  const path = key.slice(cut + 1)
  return path.endsWith(`${sep}${KEHIKOT_DIR}`) ? path.slice(0, -(KEHIKOT_DIR.length + 1)) : path
}

/**
 * `read()` for `key` (about the project at `root`), from the walk kept since nothing was written and within
 * `TREE_MEMO_MS`; read from disk every time for a project nobody watches.
 */
export function memoTree<T>(root: string, key: string, read: () => T, now: () => number = performance.now.bind(performance)): T {
  if (!treeMemoFor.watched(root)) return read()
  const had = kept.get(key)
  const at = now()
  if (had && had.generation === generation && at - had.at < TREE_MEMO_MS) return had.value as T
  const value = timedRead(key, read)
  kept.set(key, { generation, at, value })
  if (kept.size > 200) kept.delete(kept.keys().next().value!)
  return value
}

/*
 * One read per reading (#611). Even a single walk of the tree read every epic and, for each, walked every space again
 * (which spaces hold what, where each epic's folder is): epics × spaces reads. And the orchestrator's view asked for
 * the tree once per sub-space line. On a project with a few hundred spaces that held the loop 15 s at a time, every
 * time it was asked. So a synchronous reading — a listing, a walk of the tree, the orchestrator's view and its look —
 * runs inside `oneReading`, and inside it each read below is made once. Nothing can write in between but this host,
 * whose writes say `treeWritten`, which drops what was read. Outside a reading, every read goes to the disk as before.
 */
let reading: Map<string, unknown> | null = null
/** How many times each key was read from disk (a miss), for the tests that hold a reading to one read per key. */
const reads = new Map<string, number>()

/** Reads from disk per key since the last call, and starts counting again. For tests. */
export function turnReads(): Map<string, number> {
  const out = new Map(reads)
  reads.clear()
  return out
}

/** Run `work` (synchronous) as one reading: the reads made through `readOnce` inside it are made once each. Nests. */
export function oneReading<T>(work: () => T): T {
  if (reading) return work()
  reading = new Map()
  try {
    return work()
  } finally {
    reading = null
  }
}

/**
 * `read()` for `key`: once per reading (`oneReading`), and for a watched project once until something is written
 * (`between`, at most `BETWEEN_MS`); else every time. Callers get their own copy.
 */
export function readOnce<T>(key: string, read: () => T, now: () => number = performance.now.bind(performance)): T {
  if (reading?.has(key)) return structuredClone(reading.get(key) as T)
  const root = rootOfKey(key)
  const keep = root !== null && treeMemoFor.watched(root)
  const had = keep ? between.get(key) : undefined
  if (had && now() - had.at < BETWEEN_MS) {
    reading?.set(key, had.value)
    return structuredClone(had.value as T)
  }
  const value = timedRead(key, read)
  reads.set(key, (reads.get(key) ?? 0) + 1)
  if (reads.size > 1000) reads.clear()
  if (keep) {
    between.set(key, { at: now(), value })
    if (between.size > 200) between.delete(between.keys().next().value!)
  }
  if (!reading && !keep) return value
  reading?.set(key, value)
  return structuredClone(value)
}
