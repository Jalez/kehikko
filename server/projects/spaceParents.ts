import { LIMITS, alsoParentsOf, alsoUnderOf, nodeAt, nodeOf, reaches, rooted, spaceIdsById, spaceSaid, type SpaceNode, type SubtreeNode } from 'kehikot-module-protocol'

import type { HeldNode } from '../../src/shared/spaceHeld.ts'
import type { MoveTools, SpaceEdited } from './spaceEdit.ts'

/**
 * A space with more than one parent (protocol 2.159.0, Jalez/kehikko#675): the tree writer's half.
 *
 * A space keeps ONE home, the parent it is a child of in the tree: its folder and worktree, its `.kehikot` place, its
 * path of ids and the path tools print. It may also be listed under other parents, by id, in its own record
 * (`alsoUnder`), and every reader shows it under each as the same space (the protocol's `rooted`). The three edits
 * here are the only writers of that list, made through the tree's one writer (`editSpaces`), which hands them on as it
 * does an edit of sections:
 *
 * - `addParent`: listed under one more parent. Refused for Root (it holds every space already), for its home parent,
 *   for a parent whose id names more than one space (the list keeps ids), past `LIMITS.SPACE_ALSO_UNDER`, deeper than
 *   the tree allows, and for a parent it would then be its own ancestor through (`reaches`, by any path).
 * - `removeParent`: unlinked from one of the others, and nothing else. Its home is never removed this way: while
 *   others list it the answer says to rehome first; with none, it is the ordinary `remove` (the restorable mark).
 * - `rehome`: one of the others becomes its home, as a move there (folder, worktree key and everything filed under it
 *   go with it, read back), and its old home parent becomes one of the others.
 *
 * Every path an edit names may go through any parent: `homeEdit` reads each as the one space's home path first.
 */

/** One edit of where a space is listed. A path is its ids from the top; either path names it. */
export type SpaceParentEdit =
  | { addParent: { path: string[]; parent: string[] } }
  | { removeParent: { path: string[]; parent: string[] } }
  | { rehome: { path: string[]; parent: string[] } }

export const PARENT_OPS = ['addParent', 'removeParent', 'rehome'] as const
type ParentOp = (typeof PARENT_OPS)[number]

/** The edit in a request body or a tool's arguments, when it names one of the three; null when it names none of them or is malformed. */
export function parentEditIn(said: Record<string, unknown>, op: string): SpaceParentEdit | null {
  if (!(PARENT_OPS as readonly string[]).includes(op)) return null
  const body = said[op] as Record<string, unknown> | null
  const ids = (value: unknown): string[] | null => (Array.isArray(value) && value.every((one) => typeof one === 'string') ? (value as string[]) : null)
  const path = body && typeof body === 'object' ? ids(body.path) : null
  const parent = body && typeof body === 'object' ? ids(body.parent) : null
  if (!path?.length || !parent) return null
  return { [op]: { path, parent } } as SpaceParentEdit
}

/** The op an edit is, or null for an edit of another kind. */
export function parentOpOf(edit: object): ParentOp | null {
  return PARENT_OPS.find((op) => op in edit) ?? null
}

/** Either path of a space read as its home path; one the tree does not have is kept as given, for the writer to refuse. */
const homeOf = (root: SubtreeNode, ids: readonly string[]): string[] => (ids.length ? (nodeOf(root, ids)?.ids ?? [...ids]) : [])

/**
 * Every path an edit names, read as the one space's home path (`nodeOf` through any parent): what a tool that takes a
 * path accepts. A path to a deleted space (restore, purge) is not in the shown tree and is kept as given. Pure.
 */
export function homeEdit<E extends object>(tree: readonly SpaceNode[], edit: E): E {
  const root = rooted(tree)
  const home = (ids: unknown): string[] => (Array.isArray(ids) ? homeOf(root, ids as string[]) : (ids as string[]))
  const out: Record<string, unknown> = {}
  for (const [op, body] of Object.entries(edit)) {
    if (!body || typeof body !== 'object') {
      out[op] = body
      continue
    }
    const b = { ...(body as Record<string, unknown>) }
    if (op === 'sections') {
      if (Array.isArray(b.space)) b.space = home(b.space)
    } else {
      if (Array.isArray(b.path) && op !== 'restore' && op !== 'purge') b.path = home(b.path)
      if (Array.isArray(b.parent)) b.parent = home(b.parent)
    }
    out[op] = b
  }
  return out as E
}

/** The space an edit is about, by its path (a create: its parent), for whoever tells of it. */
export function spaceEditPath(edit: object): string[] {
  for (const op of ['create', 'rename', 'move', 'remove', 'restore', 'purge', 'describe', ...PARENT_OPS] as const) {
    const body = (edit as Record<string, { path?: string[]; parent?: string[] } | undefined>)[op]
    if (body) return [...(op === 'create' ? (body.parent ?? []) : (body.path ?? []))]
  }
  const sections = (edit as { sections?: { space?: string[] } }).sections
  return [...(sections?.space ?? [])]
}

const saidOf = (view: readonly SpaceNode[], ids: readonly string[]): string => {
  const node = nodeOf(view, ids)
  return node ? spaceSaid(node.path) : ids.join('/')
}

/** Why `node` (at `path`) cannot be listed under `parent`, or null when it can. Every check reads the shown tree. */
function addRefusal(view: readonly SpaceNode[], path: readonly string[], parent: readonly string[], node: HeldNode): string | null {
  const name = saidOf(view, path)
  if (!parent.length) return `Root holds every space already, so ${name} is not listed under it.`
  const id = parent.at(-1)!
  if (spaceIdsById(view, id)?.join('/') !== parent.join('/')) return `${saidOf(view, parent)} shares its id ${id} with another space, so it cannot be named as a parent of ${name}: move ${name} there instead, or pick a parent whose id is its own.`
  if (reaches(view, path, parent)) return `${saidOf(view, parent)} is ${name} or under it, so it cannot be its parent too: a space cannot be its own ancestor by any path.`
  if (alsoUnderOf(node).length >= LIMITS.SPACE_ALSO_UNDER) return `${name} is listed under ${LIMITS.SPACE_ALSO_UNDER} other parents already, the most a space may have.`
  if (parent.length + depthOf(node) > LIMITS.SPACE_DEPTH) return `Spaces nest at most ${LIMITS.SPACE_DEPTH} deep.`
  return null
}

const depthOf = (node: SpaceNode): number => 1 + Math.max(0, ...node.children.map(depthOf))

/**
 * The words a removal of `path` from its home is refused with while other parents list it (or a space under it):
 * remove it from those, or make one of them its home first. Null when no other parent lists anything it would take.
 */
export function homeRemovalRefusal(view: readonly SpaceNode[], path: readonly string[]): string | null {
  const root = rooted(view)
  const gone = nodeOf(root, path)
  if (!gone) return null
  const key = path.join('/')
  const inside = (ids: readonly string[]): boolean => ids.join('/') === key || ids.join('/').startsWith(`${key}/`)
  /* Each space the removal would take that a parent outside it lists: that listing would lose its space. */
  const held: { ids: string[]; parents: string[][] }[] = []
  const walk = (node: SubtreeNode): void => {
    const parents = (node.alsoUnder ?? []).map((steps) => steps.map((step) => step.id)).filter((ids) => !inside(ids))
    if (parents.length) held.push({ ids: node.ids, parents })
    for (const child of node.children) if (!child.also) walk(child)
  }
  walk(gone)
  const first = held[0]
  if (!first) return null
  const name = saidOf(view, first.ids)
  const others = first.parents.map((ids) => saidOf(view, ids)).join(', ')
  const own = first.ids.join('/') === key
  return `${name} is also under ${others}, so ${own ? 'it' : `deleting ${saidOf(view, path)}`} would take it from there too. Make ${first.parents.length === 1 ? others : 'one of them'} its home first (edit_space rehome: { path: ["${first.ids.join('", "')}"], parent: ["${first.parents[0]!.join('", "')}"] }), or remove it from ${first.parents.length === 1 ? 'there' : 'them'} (removeParent); nothing was deleted.`
}

/**
 * One edit of where a space is listed (`addParent`, `removeParent`), applied to the file's tree and written by the
 * writer's own `save`. `rehome` is a move: the writer makes it with `move` after `rehomed` sets the list. Never throws.
 */
export function editParentsOf(edit: SpaceParentEdit, { tree, view, refused, save, missing }: MoveTools): SpaceEdited {
  const op = parentOpOf(edit)!
  const { path, parent } = (edit as Record<ParentOp, { path: string[]; parent: string[] }>)[op]
  if (!nodeAt(view, path)) return missing(path)
  if (parent.length && !nodeAt(view, parent)) return missing(parent)
  const node = nodeAt(tree, path) as HeldNode
  const name = saidOf(view, path)
  const home = path.slice(0, -1)
  const isHome = parent.join('/') === home.join('/')
  const listed = alsoUnderOf(node)
  const id = parent.at(-1)
  if (op === 'addParent') {
    if (isHome) return { outcome: 'unchanged', why: `${saidOf(view, parent) || 'Root'} is ${name}’s home already.`, path, tree: view }
    if (id && listed.includes(id)) return { outcome: 'unchanged', why: '', path, tree: view }
    const why = addRefusal(view, path, parent, node)
    if (why) return refused('declined', why)
    node.alsoUnder = [...listed, id!]
    return save(tree, path)
  }
  if (isHome) {
    return refused(
      'declined',
      listed.length
        ? `${home.length ? saidOf(view, home) : 'Root'} is ${name}’s home. Make another parent its home first (rehome), then remove it from here; nothing was changed.`
        : `${home.length ? saidOf(view, home) : 'Root'} is ${name}’s home and its only parent: remove deletes it (the restorable mark). Nothing was changed.`,
    )
  }
  if (!id || !listed.includes(id)) return refused('declined', `${name} is not listed under ${saidOf(view, parent) || 'Root'}; nothing was changed.`)
  const rest = listed.filter((one) => one !== id)
  if (rest.length) node.alsoUnder = rest
  else delete node.alsoUnder
  return save(tree, path)
}

/**
 * Before a `rehome` is made as a move to `parent`: why it cannot be, or null after setting the moving node's list to
 * what it will be at its new home (the old home parent in place of the new one). Root as the old home is no listing.
 */
export function rehomed(view: readonly SpaceNode[], tree: HeldNode[], path: readonly string[], parent: readonly string[]): string | null {
  const node = nodeAt(tree, path) as HeldNode | null
  if (!node || !nodeAt(view, path)) return null
  const id = parent.at(-1)
  const listed = alsoUnderOf(node)
  if (!id || !listed.includes(id) || spaceIdsById(view, id)?.join('/') !== parent.join('/')) {
    return `${saidOf(view, parent) || 'Root'} is not one of the parents ${saidOf(view, path)} is also listed under, so it cannot become its home. List it there first (addParent), or move it.`
  }
  const home = path.slice(0, -1)
  const next = listed.filter((one) => one !== id)
  if (home.length) next.push(home.at(-1)!)
  if (next.length) node.alsoUnder = [...new Set(next)]
  else delete node.alsoUnder
  return null
}

/**
 * A node's `alsoUnder` as an answer says it (`spaces.tree`, the Map's): only the ids that name a parent space of the
 * shown tree (`alsoParentsOf`), present only when there are some. Pure.
 */
export function alsoUnderSaid(tree: readonly SpaceNode[], node: SpaceNode, path: readonly string[]): { alsoUnder?: string[] } {
  const ids = alsoParentsOf(tree, node, path).map((one) => one.at(-1)!)
  return ids.length ? { alsoUnder: ids } : {}
}

/** After any move of `node` under `parent`: an entry naming its new home parent is no other parent any more. */
export function droppedHomeListing(node: HeldNode, parent: readonly string[]): void {
  const id = parent.at(-1)
  if (!id || !node.alsoUnder) return
  const rest = node.alsoUnder.filter((one) => one !== id)
  if (rest.length) node.alsoUnder = rest
  else delete node.alsoUnder
}

/** After spaces are deleted for good: listings that named one of them, and now name no space, are dropped. */
export function droppedGoneListings(tree: HeldNode[], gone: ReadonlySet<string>): void {
  const walk = (nodes: HeldNode[]): void => {
    for (const node of nodes) {
      if (node.alsoUnder) {
        const rest = node.alsoUnder.filter((id) => !gone.has(id) || spaceIdsById(tree, id) !== null)
        if (rest.length) node.alsoUnder = rest
        else delete node.alsoUnder
      }
      walk(node.children)
    }
  }
  walk(tree)
}
