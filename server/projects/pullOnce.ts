import type { TrackerRow } from 'kehikot-module-protocol'

import type { Runner } from '../git/feedback.ts'
import { pressed } from '../git/githubAccount.ts'
import { runOwnGit } from '../git/ownGit.ts'
import { changeOn, pullOf, type ClearDeps } from './finishWorktrees.ts'

/**
 * A branch's pull request asked once for each version of it the trackers' reading holds. The worktrees a merge leaves
 * behind are judged whenever a reading lands (`clearMerged.ts`), some hundred times an hour, and one that is kept was
 * asked about every time. A branch the reading holds no change for is asked again after `UNKNOWN_MS`; no answer is not
 * remembered.
 */
export const UNKNOWN_MS = 60 * 60_000
const MOST = 500

/** `pullOf` through the runner that keeps to Kehikot's share of the person's GitHub limit (`githubAccount.ts`). */
export function pullWithin(run: Runner, held: () => readonly TrackerRow[]): ClearDeps['pull'] {
  return pullOf(async (argv, options) => {
    const ran = await run([...argv], { timeout: options?.timeoutMs, cwd: options?.cwd })
    return ran.code === 0 ? { ok: true, out: ran.out } : { ok: false, err: ran.err }
  }, held)
}

export function pullOnce(pull: ClearDeps['pull'], held: () => readonly TrackerRow[], kept: Map<string, { version: string; at: number; said: Awaited<ReturnType<ClearDeps['pull']>> }>, now: () => number = Date.now): ClearDeps['pull'] {
  return async (folder, branch) => {
    const key = `${folder}|${branch}`
    const row = changeOn(held(), branch)
    const version = row ? `${row.ref}@${row.state}@${row.updatedAt ?? ''}` : ''
    const was = kept.get(key)
    if (was && was.version === version && (version !== '' || now() - was.at < UNKNOWN_MS)) return was.said
    const said = await pull(folder, branch)
    /* Without its commit it was not GitHub that answered (a call held back, offline): asked again next time. */
    if (said?.head) {
      kept.delete(key)
      kept.set(key, { version, at: now(), said })
      if (kept.size > MOST) kept.delete(kept.keys().next().value!)
    }
    return said
  }
}

/** What the server judges worktrees with: `pressed` for Finish, which asks now; `onRead` for each reading that lands, which asks once. */
export function clearingWith(run: Runner, rowsHeld: (root: string) => readonly TrackerRow[], now: () => number = Date.now): Record<'pressed' | 'onRead', (root: string) => ClearDeps> {
  const kept: Parameters<typeof pullOnce>[2] = new Map()
  return {
    pressed: (root) => ({ git: runOwnGit, pull: pullWithin((argv, options) => pressed(() => run(argv, options)), () => rowsHeld(root)) }),
    onRead: (root) => ({ git: runOwnGit, pull: pullOnce(pullWithin(run, () => rowsHeld(root)), () => rowsHeld(root), kept, now) }),
  }
}
