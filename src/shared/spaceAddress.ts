import { doorSpace, epicPartsOf, findSpace, nodeAt, type SpaceNode, type SpaceStep } from 'kehikot-module-protocol'

import { heldAt, pathOfHeld, positional } from './spaceHeld.ts'

/**
 * How a tool names a space, and what a space's path means for what older records keep: ONE reading for every door
 * tool and every writer, the same at Root and at every depth, after any move.
 *
 *  - A `space` argument is a path of ids (`["auth", "login"]` or `"auth/login"`), one id when it names exactly one
 *    space, or `[]` / `"/"` for Root (the protocol's `spaceArgument`). `spaceArgOf` reads it; `spaceNamed` finds it in
 *    the tree, Root included.
 *  - Where a tracker ref filed in a space is kept is the space's HOLDING KEY in the tree (`heldAt`), never its position
 *    read as epic and part: a space moved under another parent keeps the key it had (`spaceHeld.ts`).
 *  - The place a conversation filed in a space records is the place `set_my_place` records: epic and parts by
 *    position, and the path kept whenever they cannot say it (deeper than a part, or moved across the top two levels).
 *
 * Pure: no `window`, no `node:fs`.
 */

/** Whether a raw `space` argument names Root: `[]` or `"/"`. */
export function namesRoot(raw: unknown): boolean {
  return (Array.isArray(raw) && raw.length === 0) || (typeof raw === 'string' && raw.trim() === '/')
}

/**
 * A `space` door argument, read: `{ ids: [] }` for Root, a path, or one id; `undefined` when it is left out (absent,
 * null or an empty string); `null` when it is not spelled as a space.
 */
export function spaceArgOf(args: Record<string, unknown>): { ids: string[] } | { id: string } | null | undefined {
  const raw = Object.hasOwn(args, 'space') ? args.space : undefined
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return undefined
  if (namesRoot(raw)) return { ids: [] }
  return doorSpace(args)
}

/** The space an argument names in a tree: its ids and steps (`[]` for Root), or why there is none. */
export function spaceNamed(tree: readonly SpaceNode[], asked: { ids: readonly string[] } | { id: string }): { ok: true; ids: string[]; path: SpaceStep[] } | { ok: false; why: string } {
  const found = findSpace(tree, asked)
  return found.ok ? { ok: true, ids: found.path.map((step) => step.id), path: found.path } : found
}

/**
 * Where a tracker ref filed in the space at `ids` is kept in the older records: the epic and the part of the space's
 * holding key (`heldAt`). Null for Root, which holds no refs of its own, and for a path the tree does not have.
 */
export function refsHeldAt(tree: readonly SpaceNode[], ids: readonly string[]): { epic: string; parts: string[] } | null {
  if (!ids.length) return null
  const key = heldAt(tree, ids)
  return key ? { epic: key.epic, parts: key.part !== undefined ? [key.part] : [] } : null
}

/** The place a conversation filed in the space at `ids` records (`set_my_place`'s rule); `[]` is Root. */
export function conversationPlaceAt(tree: readonly SpaceNode[], ids: readonly string[], kehikko: string | null): { epic: string | null; parts: string[]; kehikko: string | null; space?: string[] } {
  const said = epicPartsOf(ids)
  return { ...said, kehikko, ...(ids.length > 2 || (ids.length > 0 && !positional(tree, ids)) ? { space: [...ids] } : {}) }
}

/**
 * The space an older place names (an epic and parts, and the path when it says one), found in the tree at any depth:
 * its path, and its holding key — where refs filed in it are kept (`refsHeldAt`). The epic and parts may be the
 * space's holding key, or its position (a space moved up from a part is the epic `<its id>` by position, and holds
 * that part of its old epic): both find it. An epic record is never needed. Null when the tree has no such space, or
 * when several parts name no one space.
 */
export function spaceOfNamed(
  tree: readonly SpaceNode[],
  epic: string,
  parts: readonly string[] = [],
  space?: readonly string[] | null,
): { ids: string[]; epic: string; parts: string[] } | null {
  const at = (ids: readonly string[]) => {
    const held = nodeAt(tree, ids) ? refsHeldAt(tree, ids) : null
    return held ? { ids: [...ids], ...held } : null
  }
  if (space && space.length) return at(space)
  if (parts.length > 1) return null
  /* Its holding key first: what the epic files and older modules say. */
  const owner = pathOfHeld(tree, parts.length ? { epic, part: parts[0]! } : { epic })
  return (owner && at(owner)) ?? at([epic, ...parts])
}
