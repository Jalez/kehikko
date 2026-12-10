import { readFileSync } from 'node:fs'

import { join } from 'node:path'

import { KEHIKOT_DIR, sectionsRead, spaceTreeSchema, type SpaceNode, type SpaceSection } from 'kehikot-module-protocol'

import type { Held, HeldNode } from '../../src/shared/spaceHeld.ts'
import { hostPath } from '../base/hostData.ts'
import { readTreeFolders, rootRecord, treeSwitched } from '../base/hostTree.ts'
import { sectionsInRecord } from '../base/treeRecords.ts'

/**
 * THE reader of a project's `spaces.json` (`server/projects/spaces.ts` has the essay on what the file is). Everything
 * that reads the file comes here — the tree's writer, the tree every reader is told, and what the deleted spaces hold
 * (`spaceDeleted.ts`) — so the file is read one way and a file that does not read is said one way.
 *
 * A leaf: it imports neither the epic readers nor the tree's writer, which both read it.
 *
 * A file that is there but will not read, or does not say a tree the protocol's schema takes, is `unreadable`, never
 * an empty tree: the writer refuses to write over it (a write would rebuild the tree from the epic files alone and
 * lose every deeper space, held stamp and deleted mark), and readers say it could not be read.
 */

/** The file, under the host's folder. */
export const SPACES_FILE = 'spaces.json'

export interface SpacesFile {
  version: 1
  /** When this project's epics were first made spaces (ISO date). */
  migrated: string
  spaces: HeldNode[]
  /** Protocol 2.158.0: Root's sections, which its top-level spaces' `section` names. Absent: none. */
  sections?: SpaceSection[]
}

/** What reading the file found: none, one that will not read (and why), or the tree it says. */
export type SpacesRead = { state: 'absent' } | { state: 'unreadable'; why: string } | { state: 'read'; file: SpacesFile }

/** A node's stamp as the file says it, or undefined when it says none that reads. */
function heldIn(raw: unknown): Held | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const said = raw as { epic?: unknown; part?: unknown }
  const id = /^[a-z0-9][a-z0-9-]{0,79}$/
  if (typeof said.epic !== 'string' || !id.test(said.epic)) return undefined
  if (said.part !== undefined && (typeof said.part !== 'string' || !id.test(said.part))) return undefined
  const inside = said.part !== undefined && (raw as { inside?: unknown }).inside === true ? { inside: true as const } : {}
  return said.part === undefined ? { epic: said.epic } : { epic: said.epic, part: said.part, ...inside }
}

/** When a raw node was marked deleted (ms), or undefined. */
function deletedIn(raw: unknown): number | undefined {
  const at = (raw as { deleted?: unknown } | undefined)?.deleted
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? Math.floor(at) : undefined
}

/** The parsed tree with the stamps the raw file gave its nodes (the protocol's schema knows none). */
function withStamps(nodes: readonly SpaceNode[], raw: unknown): HeldNode[] {
  const list = Array.isArray(raw) ? raw : []
  return nodes.map((node, at) => {
    const was = list[at] as { id?: unknown; held?: unknown; children?: unknown } | undefined
    const mine = was && was.id === node.id ? was : undefined
    const held = heldIn(mine?.held)
    const deleted = deletedIn(mine)
    const marks = mine ? sectionsInRecord(mine as Record<string, unknown>) : {}
    return { id: node.id, name: node.name, ...(held ? { held } : {}), ...(deleted ? { deleted } : {}), ...marks, children: withStamps(node.children, mine?.children) }
  })
}

/** The file as it reads. Never throws. On the tree (protocol 2.136.0) the folders and their records are the file. */
export function readSpaces(root: string | null | undefined): SpacesRead {
  if (root && treeSwitched(root)) {
    try {
      const base = join(root, KEHIKOT_DIR)
      const record = rootRecord(base)
      return { state: 'read', file: { version: 1, migrated: record.migrated, spaces: readTreeFolders(base), ...rootSectionsOf(record.sections) } }
    } catch (error) {
      return { state: 'unreadable', why: (error as Error).message }
    }
  }
  const path = root ? hostPath(root, SPACES_FILE) : null
  if (!path) return { state: 'absent' }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'absent' }
    return { state: 'unreadable', why: (error as Error).message }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { state: 'unreadable', why: 'it is not JSON' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { state: 'unreadable', why: 'it is not an object' }
  const said = raw as { migrated?: unknown; spaces?: unknown }
  const tree = spaceTreeSchema.safeParse(said.spaces ?? [])
  if (!tree.success) {
    const issue = tree.error.issues[0]
    return { state: 'unreadable', why: `its spaces are not a tree of spaces${issue ? ` (${issue.path.length ? `spaces.${issue.path.join('.')}: ` : ''}${issue.message})` : ''}` }
  }
  const sections = rootSectionsOf(sectionsRead((raw as { sections?: unknown }).sections))
  return { state: 'read', file: { version: 1, migrated: typeof said.migrated === 'string' ? said.migrated : '', spaces: withStamps(tree.data, said.spaces), ...sections } }
}

/** Root's sections as the file keeps them: the key only when there are some. */
const rootSectionsOf = (sections: SpaceSection[]): Pick<SpacesFile, 'sections'> => (sections.length ? { sections } : {})

/**
 * What a reader or the writer says of a project whose `spaces.json` will not read, or null when it reads (or there is
 * none). The one sentence: the tree is not shown from the epic files alone, and nothing writes over the file.
 */
export function spacesUnreadSaid(root: string | null | undefined): string | null {
  const read = readSpaces(root)
  return read.state === 'unreadable' ? unreadSaid(root, read.why) : null
}

/** The sentence for a file that will not read, with why. */
export function unreadSaid(root: string | null | undefined, why: string): string {
  const path = (root ? hostPath(root, SPACES_FILE) : null) ?? SPACES_FILE
  return `The tree of spaces could not be read: ${path} will not read (${why}), and this host will not write over a file it cannot read. The spaces were not changed; fix the file, or move it aside to have the tree made again from the epic files.`
}
