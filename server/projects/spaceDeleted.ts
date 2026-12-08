import { positionalHeld, type Held, type HeldNode } from '../../src/shared/spaceHeld.ts'
import { readSpaces } from './spacesFile.ts'

/**
 * What the spaces marked deleted hold, read off `spaces.json` alone (`server/projects/spaces.ts` keeps the mark, a
 * `deleted` time on the node): the epics and parts filed under a deleted space or one under it.
 *
 * A deleted space is out of the tree and the picker but keeps its id, its files and its kehikko, so it can be restored
 * with one press. Its epic file stays where it is; this is what keeps it out of what every reader is told —
 * `listEpics` leaves it out, so `epics.list`, the tracker's places and the Inbox read it as no space's. A leaf: it reads
 * the file through the one reader (`spacesFile.ts`) and imports neither the epic readers nor the tree's writer, which
 * both read it.
 */

/** The epic ids, and the `epic\u0000part` keys, a deleted space (or one under it) holds as its own. */
export interface DeletedHeld {
  epics: ReadonlySet<string>
  parts: ReadonlySet<string>
}

const NONE: DeletedHeld = { epics: new Set(), parts: new Set() }
const partKey = (epic: string, part: string): string => `${epic}\u0000${part}`

/** What the deleted spaces of a project hold, from its `spaces.json`; nothing when there is none or it does not read. Never throws. */
export function deletedHeldIn(root: string | null | undefined): DeletedHeld {
  const read = readSpaces(root)
  if (read.state !== 'read') return NONE
  const epics = new Set<string>()
  const parts = new Set<string>()
  const same = (a: Held, b: Held) => a.epic === b.epic && (a.part ?? null) === (b.part ?? null)
  const walk = (nodes: readonly HeldNode[], parent: Held | null, gone: boolean): void => {
    for (const node of nodes) {
      const key = node.held ?? positionalHeld(node.id, parent)
      const owns = !node.held?.inside && (!parent || !same(parent, key))
      const deleted = gone || node.deleted !== undefined
      if (deleted && owns) (key.part === undefined ? epics.add(key.epic) : parts.add(partKey(key.epic, key.part)))
      walk(node.children, key, deleted)
    }
  }
  walk(read.file.spaces, null, false)
  return epics.size || parts.size ? { epics, parts } : NONE
}

/** Whether a deleted space holds this part as its own. */
export const partDeleted = (held: DeletedHeld, epic: string, part: string): boolean => held.parts.has(partKey(epic, part))
