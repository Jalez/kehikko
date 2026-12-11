import { childSectionSchema, eachSpace, sectionsRead, summaryRead, type SpaceSection } from 'kehikot-module-protocol'

import { ownMarksOf, ownsHeld, type Held, type HeldNode, type OwnMarks } from '../../src/shared/spaceHeld.ts'

/**
 * What a space's records say, read off their text: pure, no disk. The tree's reader on disk (`readTreeFolders` in
 * `hostTree.ts`, for a staging copy) and the store of the tree (`spaceStore.ts`) both build the tree here, so a
 * folder's record reads one way wherever it was read from.
 */

/** The host's record file in every space folder. */
export const SPACE_FILE = 'space.json'
/** The epic record a space holds, beside its `space.json`. */
export const EPIC_FILE = 'epic.json'
/** The tracker state from before, beside it (read only; nothing writes it any more). */
export const STATE_FILE = 'state.json'

/** A JSON object out of a record's text, or null for none, junk or anything but an object. */
export function recordOf(text: string | null | undefined): Record<string, unknown> | null {
  if (typeof text !== 'string') return null
  try {
    const raw: unknown = JSON.parse(text)
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  } catch {
    return null
  }
}

const ID = /^[a-z0-9][a-z0-9-]{0,79}$/

/** A stamp as a `space.json` says it, or undefined. */
function heldOf(raw: unknown): Held | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const said = raw as { epic?: unknown; part?: unknown; inside?: unknown }
  if (typeof said.epic !== 'string' || !ID.test(said.epic)) return undefined
  if (said.part === undefined) return { epic: said.epic }
  if (typeof said.part !== 'string' || !ID.test(said.part)) return undefined
  return { epic: said.epic, part: said.part, ...(said.inside === true ? { inside: true as const } : {}) }
}

/** Root's record: when the project moved (`migrated`), its top-level order and (protocol 2.158.0) Root's sections. */
export function rootRecordOf(raw: Record<string, unknown> | null): { migrated: string; order: string[]; sections: SpaceSection[] } {
  return {
    migrated: typeof raw?.migrated === 'string' ? raw.migrated : '',
    order: Array.isArray(raw?.order) ? (raw!.order as unknown[]).filter((one): one is string => typeof one === 'string') : [],
    sections: sectionsRead(raw?.sections),
  }
}

/** A space's own marks as its record says them — sections, section, summary, other parents — read leniently by the protocol's rules. */
export function marksInRecord(raw: Record<string, unknown>): OwnMarks {
  return ownMarksOf({ sections: sectionsRead(raw.sections), section: childSectionSchema.parse(raw.section), summary: summaryRead(raw.summary), alsoUnder: Array.isArray(raw.alsoUnder) ? raw.alsoUnder : undefined })
}

/**
 * The whole tree out of the space folders the protocol's walk found (Root first, parents before children), each
 * with its record: every node (deleted ones too), with stamps and marks.
 */
export function treeOfRecords(found: readonly { ids: readonly string[]; raw: Record<string, unknown> | null }[]): HeldNode[] {
  const nodes = new Map<string, HeldNode & { order: unknown }>()
  const childrenOf = new Map<string, string[]>()
  for (const one of found) {
    const key = one.ids.join('/')
    const raw = one.raw ?? {}
    const id = one.ids.at(-1) ?? ''
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : id
    const held = heldOf(raw.held)
    const deleted = typeof raw.deleted === 'number' && Number.isFinite(raw.deleted) && raw.deleted > 0 ? Math.floor(raw.deleted) : undefined
    nodes.set(key, { id, name, ...(held ? { held } : {}), ...(deleted ? { deleted } : {}), ...marksInRecord(raw), children: [], order: raw.order })
    if (one.ids.length) {
      const parent = one.ids.slice(0, -1).join('/')
      const list = childrenOf.get(parent)
      if (list) list.push(key)
      else childrenOf.set(parent, [key])
    }
  }
  /* Order: as the parent's record lists them; a folder it does not list comes last, by name; a listed id with no folder is skipped. */
  const build = (key: string): HeldNode[] => {
    const parent = nodes.get(key)
    const keys = childrenOf.get(key) ?? []
    const byId = new Map(keys.map((one) => [nodes.get(one)!.id, one]))
    const listed = (Array.isArray(parent?.order) ? (parent!.order as unknown[]) : []).filter((id): id is string => typeof id === 'string' && byId.has(id))
    const seen = new Set(listed)
    const ids = [...new Set(listed), ...[...byId.keys()].filter((id) => !seen.has(id)).sort()]
    return ids.map((id) => {
      const one = nodes.get(byId.get(id)!)!
      const { order: _order, ...node } = one
      return { ...node, children: build(byId.get(id)!) }
    })
  }
  return nodes.has('') ? build('') : []
}

/**
 * Every space that holds an epic as its own (`ownsHeld`), in the tree's order, with its path. The protocol's one walk
 * (`eachSpace`) and the shared rule of what a space holds: nothing of either is repeated here.
 */
export function epicOwners(tree: readonly HeldNode[]): { epic: string; path: string[]; stamped: boolean }[] {
  return eachSpace(tree).flatMap(({ node, path }) => {
    const key = ownsHeld(tree, path)
    return key && key.part === undefined ? [{ epic: key.epic, path: [...path], stamped: !!(node as HeldNode).held }] : []
  })
}

/**
 * The path of the space holding an epic as its own, a stamped one first (as `ownerOf` in `spaces.ts`), or
 * null. Deleted spaces count: a deleted space still holds what it held.
 */
export function epicOwnerPath(tree: readonly HeldNode[], epic: string): string[] | null {
  const owners = epicOwners(tree).filter((one) => one.epic === epic)
  return (owners.find((one) => one.stamped) ?? owners[0])?.path ?? null
}

/** Every epic the tree's spaces hold as their own whose folder has its record (`has`), slug → the path of that space. */
export function epicPaths(tree: readonly HeldNode[], has: (path: readonly string[]) => boolean): Map<string, string[]> {
  const out = new Map<string, { path: string[]; stamped: boolean }>()
  for (const one of epicOwners(tree)) {
    /* A stamped owner wins over a copy an older layout left (as `ownerOf`). */
    const had = out.get(one.epic)
    if ((!had || one.stamped) && has(one.path)) out.set(one.epic, one)
  }
  return new Map([...out].map(([epic, one]) => [epic, one.path]))
}
