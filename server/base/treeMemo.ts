/**
 * One walk of a project's tree of spaces shared by every read of one moment (#548).
 *
 * `spaceTree` read every `space.json` and every epic file from disk, synchronously, on each call; the map's
 * `tree`, `links` and `states` each walked again, and the host's settled news (`AskedReads.print`) re-ran every
 * remembered read on every piece of news. With a few agents at work that was a full core, and a module waited 12 s
 * for `spaces.tree`.
 *
 * Here a walk is kept until anything is written that it reads — `treeWritten`, called by the tree's one writer,
 * the epic writers and every content announcement (a module's report, the watcher's sighting) — and never longer than
 * `TREE_MEMO_MS` whatever happens, so an edit nothing tells this host about is seen within that. In memory only.
 */

/** The longest a walk is kept, in ms, even when nothing says it changed. */
export const TREE_MEMO_MS = 500

let generation = 0
const kept = new Map<string, { generation: number; at: number; value: unknown }>()

/** Something a walk reads was written: every kept walk is read again on its next ask. */
export function treeWritten(): void {
  generation += 1
  kept.clear()
}

/** `read()` for `key`, from the walk kept since nothing was written and within `TREE_MEMO_MS`. */
export function memoTree<T>(key: string, read: () => T, now: () => number = performance.now.bind(performance)): T {
  const had = kept.get(key)
  const at = now()
  if (had && had.generation === generation && at - had.at < TREE_MEMO_MS) return had.value as T
  const value = read()
  kept.set(key, { generation, at, value })
  if (kept.size > 200) kept.delete(kept.keys().next().value!)
  return value
}
