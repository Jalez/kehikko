import { realpathSync } from 'node:fs'

/**
 * Whether `dir` is `root` or inside it, both read through their links. What
 * makes a registered module an installed copy (`installsDir`), and so the only
 * kind that is ever built here: a checkout somebody registered from their own
 * folder keeps its Vite.
 */
export function isUnder(dir: string, root: string): boolean {
  const inside = realOf(dir)
  const under = realOf(root)
  return inside === under || inside.startsWith(`${under}/`)
}

/**
 * Each path's real path, once found: the supervisor asks `isUnder` of every module at every tick, and each was two
 * `realpathSync` on the loop for an answer that changes only when a link is made or moved. Only a path that resolved
 * is kept — one that is not there yet answers as written, and is looked at again — and what is kept is forgotten when
 * the registry changes (`forgetRealPaths`, from `registryWatch.ts`): an install, an uninstall or a folder registered.
 */
const reals = new Map<string, string>()
const REALS_MOST = 1_000

function realOf(path: string): string {
  const kept = reals.get(path)
  if (kept !== undefined) return kept
  try {
    const real = realpathSync(path)
    if (reals.size >= REALS_MOST) reals.clear()
    reals.set(path, real)
    return real
  } catch {
    return path
  }
}

/** Forget every real path `isUnder` keeps: a registration changed, and a folder may have moved under a link. */
export function forgetRealPaths(): void {
  reals.clear()
}
