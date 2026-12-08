import { readFileSync } from 'node:fs'

import { positionalHeld, type Held } from '../../src/shared/spaceHeld.ts'
import { hostPath } from '../base/hostData.ts'
import { readTreeFolders, treeSwitched } from '../base/hostTree.ts'
import { join } from 'node:path'

/**
 * What the spaces marked deleted hold, read off `spaces.json` alone (`server/projects/spaces.ts` keeps the mark, a
 * `deleted` time on the node): the epics and parts filed under a deleted space or one under it.
 *
 * A deleted space is out of the tree and the picker but keeps its id, its files and its kehikko, so it can be restored
 * with one press. Its epic file stays where it is; this is what keeps it out of what every reader is told —
 * `listEpics` leaves it out, so `epics.list`, the tracker's places and the Inbox read it as no space's. A leaf: it reads
 * the file itself and imports neither the epic readers nor the tree's writer, which both read it.
 */

/** The epic ids, and the `epic\u0000part` keys, a deleted space (or one under it) holds as its own. */
export interface DeletedHeld {
  epics: ReadonlySet<string>
  parts: ReadonlySet<string>
}

const NONE: DeletedHeld = { epics: new Set(), parts: new Set() }
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/

const partKey = (epic: string, part: string): string => `${epic}\u0000${part}`

function heldOf(raw: unknown): Held | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const said = raw as { epic?: unknown; part?: unknown; inside?: unknown }
  if (typeof said.epic !== 'string' || !ID.test(said.epic)) return undefined
  if (said.part === undefined) return { epic: said.epic }
  if (typeof said.part !== 'string' || !ID.test(said.part)) return undefined
  return { epic: said.epic, part: said.part, ...(said.inside === true ? { inside: true as const } : {}) }
}

/** Whether a raw node carries the mark. */
export const isMarkedDeleted = (raw: unknown): boolean => typeof (raw as { deleted?: unknown } | null)?.deleted === 'number'

/** What the deleted spaces of a project hold, from its `spaces.json`; nothing when there is none or it does not read. Never throws. */
export function deletedHeldIn(root: string | null | undefined): DeletedHeld {
  const path = root ? hostPath(root, 'spaces.json') : null
  if (!path) return NONE
  let raw: unknown
  try {
    /* Protocol 2.136.0: on the tree, the folders' records are the file. */
    raw = treeSwitched(root) ? { spaces: readTreeFolders(join(root!, '.kehikot')) } : JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return NONE
  }
  const spaces = (raw as { spaces?: unknown } | null)?.spaces
  if (!Array.isArray(spaces)) return NONE
  const epics = new Set<string>()
  const parts = new Set<string>()
  const same = (a: Held, b: Held) => a.epic === b.epic && (a.part ?? null) === (b.part ?? null)
  const walk = (nodes: unknown[], parent: Held | null, gone: boolean, depth: number): void => {
    if (depth > 12) return
    for (const node of nodes) {
      const one = node as { id?: unknown; held?: unknown; children?: unknown } | null
      if (!one || typeof one.id !== 'string' || !ID.test(one.id)) continue
      const stamp = heldOf(one.held)
      const key = stamp ?? positionalHeld(one.id, parent)
      const owns = !stamp?.inside && (!parent || !same(parent, key))
      const deleted = gone || isMarkedDeleted(one)
      if (deleted && owns) (key.part === undefined ? epics.add(key.epic) : parts.add(partKey(key.epic, key.part)))
      if (Array.isArray(one.children)) walk(one.children, key, deleted, depth + 1)
    }
  }
  walk(spaces, null, false, 0)
  return epics.size || parts.size ? { epics, parts } : NONE
}

/** Whether a deleted space holds this part as its own. */
export const partDeleted = (held: DeletedHeld, epic: string, part: string): boolean => held.parts.has(partKey(epic, part))
