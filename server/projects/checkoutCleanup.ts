import { nodeAt, type CheckoutRemoveResult, type SpaceNode } from 'kehikot-module-protocol'

import { finishedWorktrees, plain, spaceWorktrees, underFinished, type SpaceWorktree } from '../../src/shared/checkouts.ts'
import type { CareDeps, Known, Row, Said } from './checkoutCareDeps.ts'
import { clearWorktrees, keptLines, removedCount, type Cleared } from './finishWorktrees.ts'
import { isThere } from './finishedSpaces.ts'
import { spaceTree } from './spaces.ts'

export const SESSIONS_UNREAD = 'couldn’t tell whether a conversation is working in it (the modules did not answer); try again in a moment'

export const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`

/** "Auth › Login": a space's path by the names the person gave. */
export function namesOf(tree: readonly SpaceNode[], ids: readonly string[]): string {
  return ids.map((_one, at) => nodeAt(tree, ids.slice(0, at + 1))?.name || ids[at]!).join(' › ')
}

/** Clear the named subtrees and report repositories whose worktree lists could not be read. */
export async function clearSpaceWorktrees(deps: CareDeps, project: Known, spaces: readonly (readonly string[])[]): Promise<{ cleared: Awaited<ReturnType<typeof clearWorktrees>>; unread: string[] }> {
  const facts = await deps.worktreesOf(project)
  if (!facts) return { cleared: [], unread: [] }
  const unread = facts.repositories.filter((one) => one.worktrees === null).map((one) => one.name)
  const seen = new Map<string, SpaceWorktree>()
  for (const space of spaces) for (const one of spaceWorktrees(facts, space)) seen.set(one.folder, one)
  /* Fails closed: with no word on who works where, a clean, merged worktree may still have a session in it. Nothing goes. */
  const cleared = facts.sessionsUnread
    ? [...seen.values()].map((one) => ({ folder: one.folder, branch: one.branch, outcome: 'kept' as const, why: 'busy' as const, said: SESSIONS_UNREAD }))
    : await clearWorktrees([...seen.values()], deps.clearing(project.path))
  for (const one of cleared) deps.log?.(`kehikko: worktree ${one.folder} ${one.outcome === 'removed' ? 'removed' : `kept: ${one.said}`}`)
  return { cleared, unread }
}

export async function reclaimFinishedWorktrees(
  deps: CareDeps, project: Known, rowsOf: () => Row[],
): Promise<Cleared[] | null> {
  const finished = deps.finished.of(project.uid)
  if (!finished.size || !rowsOf().some(row => underFinished(row.space, finished) && isThere(row.folder))) return []
  const facts = await deps.worktreesOf(project)
  if (!facts || facts.sessionsUnread) return null
  const candidates = finishedWorktrees(facts, deps.finished.of(project.uid))
  const currentOwner = (worktree: SpaceWorktree) => rowsOf().some(row =>
    row.folder === worktree.folder && row.branch === worktree.branch &&
    underFinished(row.space, deps.finished.of(project.uid)))
  const clearing = deps.clearing(project.path)
  return clearWorktrees(candidates, {
    ...(deps.automaticClearing?.(project.path) ?? clearing),
    // The tracker-triggered reader caches answers. Reclaim needs a live answer for each removal.
    pull: clearing.pull,
    stillFinished: currentOwner,
    refresh: async (worktree) => {
      const current = await deps.worktreesOf(project)
      if (!current || current.sessionsUnread || !currentOwner(worktree)) return null
      return finishedWorktrees(current, deps.finished.of(project.uid)).find(one =>
        one.folder === worktree.folder && one.branch === worktree.branch && one.main === worktree.main) ?? null
    },
  }, 'merged')
}

export function capacityCleanupSaid(project: Known, cleared: Cleared[], rows: Row[]): string {
  const byFolder = new Map(cleared.map(one => [one.folder, one]))
  const tree = spaceTree(project.path)
  const remaining = rows.filter(row => isThere(row.folder))
  const reasons = remaining.slice(0, 12).map(row => {
    const result = byFolder.get(row.folder)
    const name = plain(namesOf(tree, row.space.split('/')))
    return result?.outcome === 'kept' ? `${name} (${result.said})` : name
  })
  if (remaining.length > reasons.length) reasons.push(`and ${remaining.length - reasons.length} more`)
  return `Automatic cleanup freed ${count(removedCount(cleared), 'folder')}. ${remaining.length} still occupy slots: ${reasons.join(', ')}.`
}

/** Clear a space's worktrees before it is finished: said removed, or the refusal with each one left. */
export async function clearToFinish(deps: CareDeps, project: Known, space: readonly string[]): Promise<Said> {
  const name = namesOf(spaceTree(project.path), space)
  const { cleared, unread } = await clearSpaceWorktrees(deps, project, [space])
  const removed = removedCount(cleared)
  const removedSaid = removed ? [`${count(removed, 'worktree')} whose work was merged ${removed === 1 ? 'was' : 'were'} removed.`] : []
  const left = keptLines(cleared)
  if (unread.length) return { ok: false, why: `git did not list the worktrees of ${unread.join(', ')}, so whether ${name} has any left is not known. Try again in a moment.${removedSaid.length ? ` ${removedSaid[0]}` : ''}` }
  if (!left.length) return { ok: true, said: removedSaid }
  return {
    ok: false,
    why:
      `${name} still has ${count(left.length, 'worktree')} holding work, and a space is finished only with none left: ${left.join('; ')}. `
      + `Commit and merge that work (or remove a worktree that is not wanted), then finish again.${removedSaid.length ? ` ${removedSaid[0]}` : ''}`,
  }
}

/** What became of one removal, in words. */
export function removalSaid(row: Row, done: CheckoutRemoveResult): string {
  if (done.outcome === 'removed') return `${row.folder} was removed${done.branchDeleted ? `, and its local branch ${row.branch}` : ''}.`
  if (done.outcome === 'gone') return `${row.folder} was not there.`
  return `${row.folder} was kept: ${done.why}`
}
