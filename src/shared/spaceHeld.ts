import { alsoUnderOf, epicPartsOf, nodeAt, spaceFromEpicParts, type SpaceNode, type SpaceSection } from 'kehikot-module-protocol'

/**
 * Where a space's material is HELD, at any depth, after any move.
 *
 * Older modules, and the host's own epic files, file what they keep under an epic id and a part id: the
 * protocol's compatibility mapping (`epicPartsOf`) reads those off a space's POSITION — the top-level
 * space is the epic, its child the part. That holds while spaces stay where they were made. Once a space
 * can move under any other (or to the top), position no longer says where its material is: a top-level
 * space moved under another would be told as a part of it, and everything filed under its own epic id
 * would vanish from view.
 *
 * So each space has a HOLDING KEY, and it is what older modules are told and what a stored epic/parts
 * place resolves by:
 *
 *  - its `held` stamp, when it has one: the key it had before it was moved across the top two levels;
 *  - else, at the top level, `{ epic: id }`;
 *  - else, under a space whose key names no part (an epic), `{ epic: that epic, part: id }`;
 *  - else its parent's key (a space below a part is in that part, as the protocol says).
 *
 * With no stamps this IS `epicPartsOf`. A move stamps only the moved space (`stampMoved`); what is under
 * it keeps its key by construction, because a key is made from the parent's key and never from depth
 * below the top. Pure: no `window`, no `node:fs`.
 */

/** A holding key: an epic id, and the part id inside it (absent for the epic itself). */
export interface Held {
  epic: string
  part?: string
  /**
   * On a stamp only: the space was INSIDE that part (below it, inheriting its key) when it was moved, and
   * is not the part itself. Such a space holds what it held but never stands for the part.
   */
  inside?: true
}

/** A node as `spaces.json` keeps it: a space, and its stamp when it was moved across the top two levels. */
export interface HeldNode extends SpaceNode {
  held?: Held
  /**
   * When the space was marked deleted (ms): out of the tree and the picker, its id, files and kehikko kept, until it is
   * restored or deleted for good (`server/projects/spaces.ts`). Absent: it is not.
   */
  deleted?: number
  /** Protocol 2.158.0: the sections it groups its children in, in order (`space-sections.ts`). Absent: none. */
  sections?: SpaceSection[]
  /** Protocol 2.158.0: the id of its parent's section it is in. Absent: none. */
  section?: string
  /** Protocol 2.159.0: what it provides, in at most 10 words (`space-summary.ts`). Absent: none (a space made before summaries). */
  summary?: string
  /**
   * Protocol 2.160.0 (#675): the ids of the other parents it is listed under, besides its home (the parent it is a
   * child of here). Kept on its own record; edited only by `addParent`, `removeParent` and `rehome`. Absent: none.
   */
  alsoUnder?: string[]
  children: HeldNode[]
}

/** The marks a space's own record keeps beside its name: its sections, the section it is in, its summary, its other parents. */
export type OwnMarks = Pick<HeldNode, 'sections' | 'section' | 'summary' | 'alsoUnder'>

/**
 * A node's own marks as a record keeps them — sections, section (protocol 2.158.0), summary (2.159.0) and the other
 * parents it is listed under (`alsoUnder`, 2.160.0, #675): present only when it has them, each the caller's own copy.
 * The one list of what a space's record carries for itself. Pure.
 */
export function ownMarksOf(node: { sections?: readonly SpaceSection[]; section?: string | null; summary?: string | null; alsoUnder?: readonly unknown[] | null }): OwnMarks {
  const alsoUnder = alsoUnderOf(node)
  return {
    ...(node.sections?.length ? { sections: node.sections.map((one) => ({ ...one })) } : {}),
    ...(node.section ? { section: node.section } : {}),
    ...(node.summary ? { summary: node.summary } : {}),
    ...(alsoUnder.length ? { alsoUnder } : {}),
  }
}

const same = (a: Held | null | undefined, b: Held | null | undefined): boolean => !!a && !!b && a.epic === b.epic && (a.part ?? null) === (b.part ?? null)

/** The key a node has at its place with no stamp: from its parent's key (null at the top). Pure. */
export function positionalHeld(id: string, parent: Held | null): Held {
  if (!parent) return { epic: id }
  return parent.part === undefined ? { epic: parent.epic, part: id } : { epic: parent.epic, part: parent.part }
}

const keyOf = (node: SpaceNode, parent: Held | null): Held => (node as HeldNode).held ?? positionalHeld(node.id, parent)

/** Whether a node with this key under that parent is the one the key belongs to (not inside it). */
const owning = (node: SpaceNode, held: Held, parent: Held | null): boolean => !(node as HeldNode).held?.inside && (!parent || !same(parent, held))

/** The holding key of every space on a path, root first; null when the tree has no such space. Pure. */
export function heldAlong(tree: readonly SpaceNode[], ids: readonly string[]): Held[] | null {
  if (!ids.length) return null
  const out: Held[] = []
  let level: readonly SpaceNode[] = tree
  let parent: Held | null = null
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    if (!node) return null
    parent = keyOf(node, parent)
    out.push(parent)
    level = node.children
  }
  return out
}

/** The holding key of the space at a path; null when the tree has no such space. Pure. */
export function heldAt(tree: readonly SpaceNode[], ids: readonly string[]): Held | null {
  return heldAlong(tree, ids)?.at(-1) ?? null
}

/** The key of the space at a path when it is the one that key belongs to (an epic's space, a part's space), else null. Pure. */
export function ownsHeld(tree: readonly SpaceNode[], ids: readonly string[]): Held | null {
  if (!ids.length) return null
  let level: readonly SpaceNode[] = tree
  let parent: Held | null = null
  let owns = false
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    if (!node) return null
    const held = keyOf(node, parent)
    owns = owning(node, held, parent)
    parent = held
    level = node.children
  }
  return owns && parent ? { epic: parent.epic, ...(parent.part !== undefined ? { part: parent.part } : {}) } : null
}

/**
 * The epic and parts an older module is told for a space (and the subject's columns): the space's key,
 * and for a space holding an epic with children picked, those children's parts. Falls back to the
 * protocol's positional rule for a path the tree does not have. Pure.
 */
export function heldPlace(tree: readonly SpaceNode[], ids: readonly string[], picked: readonly string[] = []): { epic: string | null; parts: string[] } {
  if (!ids.length) return { epic: null, parts: [] }
  const key = heldAt(tree, ids)
  if (!key) return epicPartsOf({ path: ids.map((id) => ({ id })), picked: [...picked] })
  if (key.part !== undefined) return { epic: key.epic, parts: [key.part] }
  const node = nodeAt(tree, ids)!
  const parts = picked.flatMap((id) => {
    const child = node.children.find((one) => one.id === id)
    const held = child ? keyOf(child, key) : null
    return held && held.epic === key.epic && held.part !== undefined ? [held.part] : []
  })
  return { epic: key.epic, parts }
}

/** Whether the protocol's positional rule says the same as the tree for this space: nothing to keep beside epic and parts. */
export function positional(tree: readonly SpaceNode[], ids: readonly string[], picked: readonly string[] = []): boolean {
  const told = heldPlace(tree, ids, picked)
  const plain = epicPartsOf({ path: ids.map((id) => ({ id })), picked: [...picked] })
  return told.epic === plain.epic && told.parts.join('+') === plain.parts.join('+')
}

/** Every space of a tree with its path and key, top-down. */
function walk(tree: readonly SpaceNode[]): { ids: string[]; held: Held; owns: boolean }[] {
  const out: { ids: string[]; held: Held; owns: boolean }[] = []
  const go = (nodes: readonly SpaceNode[], above: string[], parent: Held | null): void => {
    for (const node of nodes) {
      const held = keyOf(node, parent)
      const ids = [...above, node.id]
      out.push({ ids, held, owns: owning(node, held, parent) })
      go(node.children, ids, held)
    }
  }
  go(tree, [], null)
  return out
}

/** The path of the space a key belongs to (its owner), shallowest first; null when none holds it. Pure. */
export function pathOfHeld(tree: readonly SpaceNode[], key: Held): string[] | null {
  const found = walk(tree).filter((one) => one.owns && same(one.held, key))
  if (!found.length) return null
  /* A stamped node wins over an unstamped one with the same key (an older host put a copy back). */
  const stamped = found.find((one) => !!(nodeAt(tree, one.ids) as HeldNode | null)?.held)
  return (stamped ?? found.sort((a, b) => a.ids.length - b.ids.length)[0]!).ids
}

/**
 * The space an older place (epic and parts) names, by the tree: the space holding that epic, the space
 * holding that one part, or the epic's space with those parts' children picked. Falls back to the
 * positional rule when the tree holds no such key. Pure.
 */
export function placeOfHeld(tree: readonly SpaceNode[], epic: string | null | undefined, parts: readonly string[] = []): { ids: string[]; picked: string[] } | null {
  const plain = spaceFromEpicParts(epic, parts)
  if (!plain || typeof epic !== 'string') return plain
  if (parts.length === 1) {
    const ids = pathOfHeld(tree, { epic, part: parts[0]! })
    return ids ? { ids, picked: [] } : plain
  }
  const ids = pathOfHeld(tree, { epic })
  if (!ids) return plain
  const node = nodeAt(tree, ids)!
  const picked = parts.flatMap((part) => node.children.filter((child) => same(keyOf(child, { epic }), { epic, part })).map((child) => child.id))
  return { ids, picked }
}

/** Every path in the tree whose last id is `id`. */
function pathsEndingIn(tree: readonly SpaceNode[], id: string): string[][] {
  return walk(tree).filter((one) => one.ids.at(-1) === id).map((one) => one.ids)
}

/**
 * A stored place, as it stands in the tree NOW (any depth, after any move): its own path while the tree
 * has it and it says the same epic/parts; else its last id when that names exactly one space (ids are
 * unique across a project); else the space holding its epic/parts. Null for a place naming no space. Pure.
 */
export function relocate(
  tree: readonly SpaceNode[],
  place: { epic?: string | null; parts?: readonly string[]; space?: readonly string[] | null },
): { ids: string[]; picked: string[] } | null {
  const parts = place.parts ?? []
  const space = place.space && place.space.length ? [...place.space] : null
  /* A space kept beside epic and parts is believed while it says what they say: an older host that moved the record left it behind. */
  const agrees = (ids: readonly string[]): boolean => {
    if (place.epic === undefined) return true
    const told = heldPlace(tree, ids)
    const plain = epicPartsOf({ path: space!.map((id) => ({ id })) })
    const says = (one: { epic: string | null; parts: string[] }) => one.epic === (place.epic ?? null) && [...one.parts].sort().join('+') === [...parts].sort().join('+')
    return says(told) || says(plain)
  }
  if (space) {
    const found = nodeAt(tree, space) ? space : (() => {
      const last = pathsEndingIn(tree, space.at(-1)!)
      return last.length === 1 ? last[0]! : null
    })()
    if (found && agrees(found)) return { ids: found, picked: [] }
  }
  const held = placeOfHeld(tree, place.epic ?? null, parts)
  /* The epic and parts as positions are a guess the tree can refuse: a space it does not hold (removed) is no place. */
  if (held && tree.length && (!nodeAt(tree, held.ids) || held.picked.some((id) => !nodeAt(tree, [...held.ids, id])))) return null
  return held
}

/**
 * The stamp a moved space keeps: the key it had before (`before`), unless its new place gives it that
 * key anyway (then none). `parent` is the key of the space it moved under (null: the top). Pure.
 */
export function stampFor(id: string, before: Held, parent: Held | null, owned: boolean): Held | undefined {
  const there = positionalHeld(id, parent)
  /* Its new place gives it the same key, and it is the key's own there exactly when it was before. */
  if (same(there, before) && owned === (!parent || !same(parent, there))) return undefined
  return { epic: before.epic, ...(before.part !== undefined ? { part: before.part } : {}), ...(owned ? {} : { inside: true as const }) }
}
