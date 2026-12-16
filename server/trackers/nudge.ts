import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import { folderWatch, type FolderWatcher } from '../base/kehikotEvents.ts'
import type { Runner } from '../git/feedback.ts'

/**
 * A project's own push or fetch has its tracker sources read at once (CONNECTORS, `docs/connectors.md`).
 *
 * ## Why
 *
 * The schedule reads a project every `every` minutes (15 by default): a pull request an agent opened from this Mac,
 * or a branch it pushed, showed up to a quarter of an hour later. The news was on this machine all along — git wrote
 * it — so nothing needs to be asked of the tracker on a clock to know that something moved.
 *
 * ## What is heard
 *
 * The reflog of the remote-tracking refs, `<git common dir>/logs/refs/remotes/`, and nothing else: git writes there
 * on a push and on a fetch (`core.logAllRefUpdates`, on by default in a repository with a working tree) and on
 * nothing an agent does all day — not `status`, not a commit, not a checkout, which write the index, `HEAD` and the
 * objects. When the reflog is not there (turned off, or nothing ever fetched), `refs/remotes/` is heard instead. One
 * watch per repository, in the common directory, so every worktree of it is heard by the one watch. Kernel events:
 * nothing runs while nothing moves.
 *
 * ## What it does
 *
 * A move asks the tracker for a read of what changed (`Trackers.nudged`, `ReadBy` `'news'`): the conditional probe
 * first, 304 and free when the tracker has nothing new, a since-read when it has. And again `FOLLOW_MS` after, since a
 * push is often followed by a pull request and its checks a little later, then nothing more. A move heard while a
 * ladder runs starts it again from the top. Moves within `SETTLE_MS` are one (a fetch writes one file per branch).
 *
 * Only what the schedule would do sooner: the tracker's gate holds (`schedule` mode only; `manual` and `off` read
 * nothing for it), only a project somebody looked at in the last half hour, and a read already running is joined.
 */

/** Moves within this long are one: a fetch writes a reflog line per branch. */
export const SETTLE_MS = 1_500
/** After the first read, read again this long after the move: the pull request and its checks that follow a push. */
export const FOLLOW_MS: readonly number[] = [20_000, 60_000, 180_000]

export interface NudgeOptions {
  run: Runner
  /** Told that a project's repository moved; answers nothing. `Trackers.nudged`. */
  nudge: (root: string) => void
  watcher?: typeof folderWatch
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

interface Repo {
  watcher: FolderWatcher | null
  /** The projects whose repository this is (a project and its worktrees share one). */
  roots: Set<string>
  timers: unknown[]
}

/** Where a repository's remote-tracking refs are heard: the reflog when there is one, else the refs. */
export function heardDir(commonDir: string): string | null {
  for (const dir of [join(commonDir, 'logs', 'refs', 'remotes'), join(commonDir, 'refs', 'remotes')]) {
    if (existsSync(dir)) return dir
  }
  return null
}

export class Nudges {
  #run: Runner
  #nudge: (root: string) => void
  #watcher: typeof folderWatch
  #set: (fn: () => void, ms: number) => unknown
  #clear: (timer: unknown) => void
  /** Per git common directory. */
  #repos = new Map<string, Repo>()
  /** Per project: its common directory, or null while it is being found, or when it has none. */
  #of = new Map<string, string | null>()

  constructor(options: NudgeOptions) {
    this.#run = options.run
    this.#nudge = options.nudge
    this.#watcher = options.watcher ?? folderWatch
    this.#set = options.setTimer ?? ((fn, ms) => {
      const timer = setTimeout(fn, ms)
      ;(timer as { unref?: () => void }).unref?.()
      return timer
    })
    this.#clear = options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  }

  /**
   * Hear this project's repository from now on. Once per project: asking again does nothing, and a watch once opened
   * is kept while the project is (`folderWatch`: opening and closing watches costs every other watch a moment).
   */
  async follow(root: string): Promise<void> {
    if (this.#of.has(root)) return
    this.#of.set(root, null)
    const ran = await this.#run(['git', '-C', root, 'rev-parse', '--git-common-dir'], { timeout: 5_000 }).catch(() => null)
    if (!this.#of.has(root)) return
    const said = ran && ran.code === 0 ? ran.out.trim() : ''
    if (!said) return
    const common = isAbsolute(said) ? said : join(root, said)
    this.#of.set(root, common)
    const repo = this.#repos.get(common)
    if (repo) {
      repo.roots.add(root)
      return
    }
    const fresh: Repo = { watcher: null, roots: new Set([root]), timers: [] }
    this.#repos.set(common, fresh)
    const dir = heardDir(common)
    if (!dir) return
    try {
      fresh.watcher = this.#watcher.start(dir, () => this.#moved(fresh), () => this.#lost(common, fresh))
    } catch {
      fresh.watcher = null
    }
  }

  /** The project was taken off the list: no longer heard, and its repository's watch closed when it was the last. */
  forget(root: string): void {
    const common = this.#of.get(root)
    this.#of.delete(root)
    if (!common) return
    const repo = this.#repos.get(common)
    if (!repo) return
    repo.roots.delete(root)
    if (repo.roots.size) return
    this.#repos.delete(common)
    this.#stop(repo)
  }

  /** Which projects are heard, by repository. For tests and for saying so. */
  heard(): Array<{ common: string; roots: string[]; watching: boolean }> {
    return [...this.#repos].map(([common, repo]) => ({ common, roots: [...repo.roots], watching: repo.watcher !== null }))
  }

  #moved(repo: Repo): void {
    for (const timer of repo.timers) this.#clear(timer)
    repo.timers = [SETTLE_MS, ...FOLLOW_MS.map((ms) => SETTLE_MS + ms)].map((ms) =>
      this.#set(() => {
        for (const root of repo.roots) this.#nudge(root)
      }, ms),
    )
  }

  /** The watch failed: not heard any more until the project is followed again; the schedule still reads it. */
  #lost(common: string, repo: Repo): void {
    this.#stop(repo)
    this.#repos.delete(common)
    for (const root of repo.roots) this.#of.delete(root)
  }

  #stop(repo: Repo): void {
    for (const timer of repo.timers) this.#clear(timer)
    repo.timers = []
    try {
      repo.watcher?.close()
    } catch {
      /* Already closed. */
    }
    repo.watcher = null
  }
}
