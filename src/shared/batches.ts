/**
 * The words and ids of the host's batch acts (protocol 2.172.0, `server/inbox/batches.ts`): several refs moved to a
 * space, or no longer tracked, as one Inbox item with one Undo. Pure, shared by the server and the page.
 */

/** The host's list the acts are items of, and who it is said to be by. */
export const BATCH_MODULE = 'kehikko.batches'
export const BATCH_BY = 'Kehikot'

/** How long an act keeps its Undo, and its item. */
export const BATCH_UNDO_MS = 24 * 60 * 60 * 1000

/** An act's item id: `batch:<n>`. */
export const batchId = (id: number): string => `batch:${id}`

/** The act's number in an item id, or null for one that is not a batch's. */
export function batchIdIn(id: string): number | null {
  const found = /^batch:([1-9]\d{0,14})$/.exec(id)
  return found ? Number(found[1]) : null
}

const count = (n: number) => (n === 1 ? '1 reference' : `${n} references`)

/** What an act did, in one line: the item's label and the answer's `said`. */
export function batchSaid(record: { kind: 'move' | 'untrack'; where: string; moved: readonly unknown[]; untracked: readonly unknown[] }): string {
  return record.kind === 'move' ? `Moved ${count(record.moved.length)} to ${record.where}` : `Stopped tracking ${count(record.untracked.length)}`
}

export const BATCH_SAYS = {
  noProject: 'That names no project of yours.',
  noItem: 'Kehikot holds no tracker item for it in this project, or tells nothing about it already.',
  notWritten: 'Its space could not be written.',
  nothingToUndo: 'There is nothing to undo for that act.',
  noPress: 'Moving or untracking several references is the person’s own press in the module.',
  already: (space: string) => `It is in ${space} already.`,
  planned: (space: string) => `${space} names it in its own plan, so it is that space’s to let go.`,
  /** The item's detail: which refs, as many as fit. */
  detail: (refs: readonly string[]) => {
    const shown = refs.slice(0, 12).join(' ')
    return refs.length > 12 ? `${shown} and ${refs.length - 12} more. Undo puts each back where it was.` : `${shown}. Undo puts each back where it was.`
  },
} as const
