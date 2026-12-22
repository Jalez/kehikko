import { LIMITS, nodeOf, type SpaceNode } from 'kehikot-module-protocol'
import { rootedOnce } from '../../../src/shared/orchestrator.ts'
import type { ParentRow } from './store.ts'

/** Whether a space is a parent: the root while the project has spaces, a top-level space (its plan's steps are its sub-spaces), or a space with sub-spaces. */
export function isParentSpace(tree: readonly SpaceNode[], ids: readonly string[]): boolean {
  /* Root is a node like any other: a parent while it has spaces. On the tree rooted once (`rootedOnce`): rooted again per call, the space states, the view's marks and the watch,
     which ask it of every space, copied the tree once per space and grew the host past a gigabyte (#611). */
  const node = nodeOf(rootedOnce(tree), ids)
  return node !== null && (ids.length === 1 || node.children.length > 0)
}

/**
 * The live conversation a parent's news goes to, by THE rule (see the essay): the one last seen claiming the space
 * (`#claim`, recorded on its row), while it is live there and the person did not switch the space off; else none.
 * Never the newest conversation that merely happens to be placed there. Pure, so the watcher's tests use it as is.
 */
export function parentConversationOf(row: Pick<ParentRow, 'off' | 'module' | 'session'>, live: readonly { module: string; session: string }[]): { module: string; session: string } | null {
  if (row.off || !row.module || !row.session) return null
  const session = row.session.slice(0, LIMITS.SHOW_ID)
  return live.find((one) => one.module === row.module && one.session.slice(0, LIMITS.SHOW_ID) === session) ?? null
}
