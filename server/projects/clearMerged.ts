import { plain, mergedWorktrees, type CheckoutFacts } from '../../src/shared/checkouts.ts'
import { clearWorktrees, type ClearDeps, type Cleared } from './finishWorktrees.ts'
import type { Project } from './projects.ts'

/**
 * After ten minutes of eligibility on tracker readings: every worktree of the project whose branch's pull request is merged and that no
 * live conversation works in (`mergedWorktrees`), removed with its local branch when `clearWorktrees` — the one place
 * this host removes a worktree — finds it safe and at a commit of that pull request. The branch's name only says which
 * to look at: a space's next worktree is on the same name, and is kept. Not on a timer and with no press: the reading landing is the news that
 * work merged. A space whose worktree went gets a fresh one from `my_worktree` the next time it changes files.
 */
export interface MergedDeps {
  projectById(id: number): Project | null
  /** What finishing reads the worktrees from (`checkoutRoutes.factsOf`). */
  worktreesOf(project: Project): Promise<CheckoutFacts | null>
  clearing(root: string): ClearDeps
  /** Something was removed: the lines about the project's folders are said again (`CheckoutCareDesk.sweepProject`). */
  removed(project: Project, folders: string[]): void
  now?: () => number
  log?: (line: string) => void
}

export function reportRemovals(sweep: (project: Project) => void, tell: (project: Project, message: string) => void): MergedDeps['removed'] {
  return (project, folders) => {
    sweep(project)
    for (const folder of folders) {
      tell(project, `Removed worktree ${plain(folder, 1000)} because its pull request merged and the folder was clean and idle.`)
    }
  }
}

export class MergedWorktrees {
  /** One run per project at a time: a reading landing during one is answered by it. */
  readonly #since = new Map<number, Map<string, number>>()
  readonly #running = new Set<number>()

  constructor(private readonly deps: MergedDeps) {}

  async clear(projectId: number): Promise<Cleared[]> {
    const project = this.deps.projectById(projectId)
    if (!project?.uid || project.missing || this.#running.has(project.id)) return []
    this.#running.add(project.id)
    try {
      const facts = await this.deps.worktreesOf(project).catch(() => null)
      const merged = facts ? mergedWorktrees(facts) : []
      const now = this.deps.now?.() ?? Date.now()
      const previous = this.#since.get(project.id)
      const since = new Map<string, number>()
      this.#since.set(project.id, since)
      const ready = merged.filter(({ folder, branch }) => {
        const key = JSON.stringify([folder, branch])
        const first = previous?.get(key) ?? now
        since.set(key, first)
        return now - first >= 10 * 60_000
      })
      if (!ready.length) return []
      const cleared = await clearWorktrees(ready, this.deps.clearing(project.path), 'merged')
      const removed: string[] = []
      for (const one of cleared) {
        if (one.outcome === 'removed' || one.why === 'busy' || one.why === 'unread') since.delete(JSON.stringify([one.folder, one.branch]))
        if (one.outcome === 'removed') {
          removed.push(one.folder)
          this.deps.log?.(`kehikko: merged worktree ${one.folder} removed`)
        }
      }
      if (removed.length) this.deps.removed(project, removed)
      return cleared
    } finally {
      this.#running.delete(project.id)
    }
  }
}
