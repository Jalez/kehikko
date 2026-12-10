import { HOST_CALLER } from 'kehikot-module-protocol'

import { WORKTREE_SAYS } from '../../src/shared/worktreeOnDemand.ts'
import type { Here } from '../messages/doorPlaces.ts'
import type { AgentStarts } from './agentStarts.ts'
import type { StepFolders } from './stepFolders.ts'

/**
 * Worktree on demand: a conversation's space's worktree, made the first time it asks (`my_worktree`), never at start.
 *
 * A start works in the project folder (`ServiceCalls.#make` files it in its space and checks nothing out). A space
 * that only reads, plans or writes through Kehikot — one that watches issues, say — never gets a worktree it would not
 * use. The conversation that is about to change files asks, and is given its space's worktree:
 *
 *  - which space: the conversation's own place (`Here.space`), the same rule at every depth and for every
 *    conversation, started by a run or by the person. Root is the project itself, and has none.
 *  - made by THE one maker (`StepFolders.makeIn` → `SpaceCheckouts.spaceCheckout`), with its limits and asks: a space
 *    has at most one worktree, kept once made, so two asks (or two conversations of one space) share it; one making
 *    at a time per repository; past the person's limit of folders none is made, and the answer says how the person
 *    makes room (an agent's ask never goes past the person's limit).
 *  - stacked: a run a parent started whose blocks link is marked stacked starts its worktree on the blocker's
 *    unmerged branch (`stackOn`), and that is kept (`stacked`), as when the worktree was made at start.
 *
 * A worktree made so and left with no commit and nothing changed is removed by the one remover, `clearWorktrees`
 * (`server/projects/finishWorktrees.ts`): nothing uncommitted and nothing the default branch has not is safe, so
 * finishing its space (`finish_space`, the person's Finish) or tidying (`tidy_worktrees`) removes it with its branch.
 */

export interface WorktreeOnDemandDeps {
  steps: Pick<StepFolders, 'makeIn'>
  starts: Pick<AgentStarts, 'rowOf'>
  /** Stacked starts (`watch.ts`): the unmerged branch a run a parent started in one of these spaces stands on. */
  stackOn?(project: number, spaces: readonly (readonly string[])[]): { branch: string; blocker: number } | null
  /** A worktree was made on a blocker's branch: kept, so its run is told once if that change is closed unmerged. */
  stacked?(project: number, start: number, blocker: number, branch: string): void
}

/** What an ask had: the worktree (made now, or kept), none for Root or a project with no repository, or why not. */
export type WorktreeHad =
  | { outcome: 'made' | 'kept'; folder: string; branch: string; space: string[] }
  | { outcome: 'none'; why: string }
  | { outcome: 'failed'; why: string }

type Asker = Pick<Here, 'project' | 'space' | 'module' | 'conversation' | 'token' | 'via'>

export class WorktreeOnDemand {
  constructor(private readonly deps: WorktreeOnDemandDeps) {}

  /** The asking conversation's space's worktree, made when it has none. Never throws. */
  async mine(here: Asker | null | undefined): Promise<WorktreeHad> {
    if (!here) return { outcome: 'failed', why: WORKTREE_SAYS.nowhere }
    const space = [...(here.space ?? [])]
    if (space.length === 0) return { outcome: 'none', why: WORKTREE_SAYS.root }
    /* The run it is, when a conversation started it: who asked for it, and its tree's stacking. */
    const row = here.via === 'token' && here.module && here.conversation && here.token ? this.deps.starts.rowOf({ module: here.module, conversation: here.conversation, token: here.token }) : null
    /* A blocks link into its space or any space above it (a step's own space is under the step's) may be stacked. */
    const stack = row && row.parent !== null ? (this.deps.stackOn?.(here.project.id, space.map((_one, at) => space.slice(0, space.length - at))) ?? null) : null
    const by = row?.module ?? here.module ?? HOST_CALLER
    const made = await this.deps.steps.makeIn(here.project.id, space, by, stack?.branch).catch((error: unknown) => ({ ok: false as const, why: error instanceof Error ? error.message : String(error) }))
    if (!made.ok) return { outcome: 'failed', why: WORKTREE_SAYS.failed(made.why) }
    if (made.checkout === null) return { outcome: 'none', why: WORKTREE_SAYS.noRepository }
    if (row && stack && made.checkout.outcome === 'made') this.deps.stacked?.(here.project.id, row.id, stack.blocker, stack.branch)
    return { outcome: made.checkout.outcome, folder: made.checkout.folder, branch: made.checkout.branch, space: made.space }
  }
}

/** The door's answer, in words: the folder and branch, or why there is none (not a refusal), or why not (a refusal). */
export function worktreeSaid(had: WorktreeHad): { text: string; failed: boolean } {
  if (had.outcome === 'failed') return { text: had.why, failed: true }
  if (had.outcome === 'none') return { text: had.why, failed: false }
  return { text: WORKTREE_SAYS.had(had.folder, had.branch, had.outcome === 'made'), failed: false }
}
