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

/** Whether a project's tree may be kept: one the content watcher watches. Set by the server; none by default. */
export const treeMemoFor: { watched: (root: string) => boolean } = { watched: () => false }

let generation = 0
const kept = new Map<string, { generation: number; at: number; value: unknown }>()

/** Something a walk reads was written: every kept walk is read again on its next ask. */
export function treeWritten(): void {
  generation += 1
  kept.clear()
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
  const value = read()
  kept.set(key, { generation, at, value })
  if (kept.size > 200) kept.delete(kept.keys().next().value!)
  return value
}
