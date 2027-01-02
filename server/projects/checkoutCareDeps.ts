import type { Database } from 'bun:sqlite'
import type { ActivityItem, TrackerRow } from 'kehikot-module-protocol'
import type { CheckoutFacts } from '../../src/shared/checkouts.ts'
import type { ClearDeps } from './finishWorktrees.ts'
import type { FinishedSpaces, KeeperDeps } from './finishedSpaces.ts'
import type { Project } from './projects.ts'
import type { CheckoutRow } from './spaceCheckoutRows.ts'

export interface CareDeps {
  db: Database
  finished: FinishedSpaces
  rows: { of(project: string): CheckoutRow[]; get(project: string, space: readonly string[], repository: string): CheckoutRow | null }
  projectById(id: number): Project | null
  projects(): Project[]
  /** The repository's main checkout for a row, by its key. */
  mainOf(root: string, repository: string): Promise<string | null>
  trackers: { rowsHeld(root: string): readonly TrackerRow[] }
  /** A project's checkouts now (`checkoutDesk.factsOf`), what finishing reads a space's worktrees from; null where it has no repository. */
  worktreesOf(project: Project): Promise<CheckoutFacts | null>
  /** The git a finish removes worktrees with, for a project's folder (`finishWorktrees.ts`). */
  clearing(root: string): ClearDeps
  automaticClearing?(root: string): ClearDeps
  keeper: KeeperDeps
  /** Make a space's worktree again (`SpaceCheckouts.spaceCheckout`): what Reopen does. */
  remake(project: number, space: readonly string[], repository: string): Promise<{ ok: true; folder: string } | { ok: false; why: string }>
  inbox: {
    report(project: number, module: string, by: string, items: ActivityItem[], options: { origin: 'host' }): { rev: number }
  }
  changed(project: number, rev: number): void
  /** Tell the page that what is finished changed. */
  news(project: number): void
  clock?: () => number
  log?(line: string): void
}

export type Said = { ok: true; said: string[] } | { ok: false; why: string }
export type Row = CheckoutRow & { space: string }
export type Known = Project & { uid: string }
