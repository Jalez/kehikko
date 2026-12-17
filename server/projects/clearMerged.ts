import { mergedWorktrees, type CheckoutFacts } from '../../src/shared/checkouts.ts'
import { clearWorktrees, removedCount, type ClearDeps, type Cleared } from './finishWorktrees.ts'
import type { Project } from './projects.ts'

/**
 * As soon as a tracker reading lands: every worktree of the project whose branch's pull request is merged and that no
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
  removed(project: Project): void
  log?: (line: string) => void
}

export class MergedWorktrees {
  /** One run per project at a time: a reading landing during one is answered by it. */
  readonly #running = new Set<number>()

  constructor(private readonly deps: MergedDeps) {}

  async clear(projectId: number): Promise<Cleared[]> {
    const project = this.deps.projectById(projectId)
    if (!project?.uid || project.missing || this.#running.has(project.id)) return []
    this.#running.add(project.id)
    try {
      const facts = await this.deps.worktreesOf(project).catch(() => null)
      const merged = facts ? mergedWorktrees(facts) : []
      if (!merged.length) return []
      const cleared = await clearWorktrees(merged, this.deps.clearing(project.path), 'merged')
      for (const one of cleared) this.deps.log?.(`kehikko: merged worktree ${one.folder} ${one.outcome === 'removed' ? 'removed' : `kept: ${one.said}`}`)
      if (removedCount(cleared)) this.deps.removed(project)
      return cleared
    } finally {
      this.#running.delete(project.id)
    }
  }
}
