import { epicPartsOf, nodeOf, placeSpaceIds, spaceFromEpicParts, spaceIdsSchema, spaceOf, type ActivityItem, type Space, type SpaceNode } from 'kehikot-module-protocol'

import { heldPlace, positional, relocate } from './spaceHeld.ts'

/**
 * Spaces on the page and the server alike: the rules both halves must agree on (protocol 2.89.0).
 *
 * A project stands in one space (or none, or "All spaces"). What it stands in is kept as epic and
 * parts — the top-level space and its picked children — whenever those can say it, which is every
 * place a person could reach before spaces, and beside them as `space` (a path of ids and the children
 * picked in it) only when they cannot: deeper than a part. `epic` and `parts` are always filled, by
 * `epicPartsOf`, so everything that reads them goes on working.
 *
 * Pure: no `window`, no `node:fs`. The picker's own rules (which rows show in which space, where the
 * keyboard goes) are here too, so they are lines in a test.
 */

/** A space as the subject keeps it: a path of ids and the children picked in it. */
export interface HeldSpace {
  ids: string[]
  picked: string[]
}

/** Whether a space needs keeping beside epic and parts: deeper than a part, or children picked below the top. */
export function deepSpace(ids: readonly string[], picked: readonly string[] = []): boolean {
  return ids.length >= 3 || (ids.length === 2 && picked.length > 1)
}

/** The space a subject stands in: its kept space, else the one its epic and parts make. Null for none and for "All spaces". */
export function heldSpaceOf(subject: { epic: string | null; scope?: string; parts: readonly string[]; space?: HeldSpace }): HeldSpace | null {
  if (subject.scope === 'project') return null
  if (subject.space) return { ids: [...subject.space.ids], picked: [...subject.space.picked] }
  return spaceFromEpicParts(subject.epic, subject.parts)
}

/**
 * What standing in a space writes: the epic and parts it maps to, and the space itself when they
 * cannot say it. One picked child is standing in that child.
 */
export function standIn(ids: readonly string[], picked: readonly string[] = [], tree?: readonly SpaceNode[]): { epic: string | null; parts: string[]; space?: HeldSpace } {
  let path = [...ids]
  let chosen = [...picked]
  if (chosen.length === 1) {
    path = [...path, chosen[0]!]
    chosen = []
  }
  /* With the tree, what the space HOLDS (`heldPlace`): a space moved across the top two levels keeps its epic and part, and its path is kept beside them. */
  if (tree && tree.length && path.length && !positional(tree, path, chosen)) return { ...heldPlace(tree, path, chosen), space: { ids: path, picked: chosen } }
  const said = epicPartsOf({ path: path.map((id) => ({ id })), picked: chosen })
  return deepSpace(path, chosen) ? { ...said, space: { ids: path, picked: chosen } } : said
}

/** The space a subject stands in, with names, from the project's tree; null when the tree does not have it. */
export function spaceHere(tree: readonly SpaceNode[], subject: Parameters<typeof heldSpaceOf>[0]): Space | null {
  const held = heldSpaceOf(subject)
  return held ? spaceOf(tree, held.ids, held.picked) : null
}

/** A path's key, for sets of open branches and for React keys: ids joined by `/`. */
export const keyOf = (ids: readonly string[]): string => ids.join('/')

/**
 * A key read back into a path, from a request or a stored line: `''` is Root (no ids), anything else must be a
 * path the protocol accepts (`spaceIdsSchema`). Not one: null.
 */
export function idsOfKey(key: unknown): string[] | null {
  if (typeof key !== 'string') return null
  if (key === '') return []
  const read = spaceIdsSchema.safeParse(key.split('/'))
  return read.success ? read.data : null
}

/**
 * Where a space said by its path is NOW (#561), the one rule the Inbox's check on a report (`placeGone`) and its
 * Go to it (`planGo`) share: that space after any move (`relocate`), never the space above standing in for it.
 * Null when the tree no longer has it. Without a tree (not read yet), the path as said.
 */
export function spacePathNow(path: readonly string[], place: { epic?: string; parts?: readonly string[] }, tree?: readonly SpaceNode[] | null): string[] | null {
  if (!tree || !tree.length) return [...path]
  const held = relocate(tree, { ...place, space: path })
  return held && held.ids.at(-1) === path.at(-1) ? held.ids : null
}

/**
 * The ONE space (path) an Inbox item's place names: its `space` when it says one, else the space its epic and
 * parts make (`placeSpaceIds`: an epic alone is its top-level space, one part is that child, several parts are
 * the epic's space with them picked). Parts picked in a space are what the place looks at, never where it is: a
 * conversation in P with A picked is in P, and is never counted as in A (#672). Null for a place naming no space
 * (none, only a kehikko, or Root). With the project's `tree`, the space is read where it is now, after any move
 * (`relocate` in `spaceHeld.ts`). The spaces' states, the picker's dots, the parent's watch and the Inbox's check on
 * a place all read it.
 */
export function spaceOfPlace(place: ActivityItem['place'] | undefined, tree?: readonly SpaceNode[]): string[] | null {
  const ids = placeSpaceIds(place)
  if (!ids.length) return null
  if (!tree || !tree.length) return ids
  /* The space's own epic and parts, never the picks beside it: those are not where the place is. */
  return relocate(tree, { ...epicPartsOf({ path: ids.map((id) => ({ id })) }), space: ids })?.ids ?? null
}

/**
 * One row of the picker's list: a space, and how many spaces it holds directly. The list shows ONE space at a
 * time — the root space (the project) or any space under it — and the same rule holds at every depth: the
 * rows are that space's children (`levelRows`). Going into a row shows its children the same way.
 */
export interface LevelRow {
  ids: string[]
  name: string
  children: number
  /** For a row a filter found at any depth: the names of the spaces it sits in, from the top. Empty otherwise. */
  above: string[]
  /** The space the list shows, drawn above its children: where the list already is, so not gone into. */
  head?: true
  /**
   * Protocol 2.159.0 (#675): a space listed in this space from its home elsewhere: the names of its home parent's path
   * (`[]` for Root). Its `ids` are its home's. Absent for a space at its home.
   */
  home?: string[]
  /** Protocol 2.159.0: the other parents a space at its home is also listed under, each said as `A › B`. Absent for none. */
  alsoUnder?: string[]
}

/** The keys of every branch on the way to a space: the ones that get the "contains the current space" mark. */
export function branchesTo(ids: readonly string[]): string[] {
  const out: string[] = []
  for (let at = 1; at < ids.length; at += 1) out.push(keyOf(ids.slice(0, at)))
  return out
}

/** Whether a space's name matches a filter: every word, anywhere in the name or the id, case folded. */
function matches(node: SpaceNode, words: readonly string[]): boolean {
  const said = `${node.name} ${node.id}`.toLocaleLowerCase()
  return words.every((word) => said.includes(word))
}

/** The deepest space on a path that is still in the tree: where the list stays when the space it showed went away. */
export function deepestOf(tree: readonly SpaceNode[], ids: readonly string[]): string[] {
  let level: readonly SpaceNode[] = tree
  const out: string[] = []
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    if (!node) break
    out.push(id)
    level = node.children
  }
  return out
}

/**
 * The rows of one space, in the tree's order: its children. The root space — no ids — is the project, and its
 * children are the project's top-level spaces. Nothing else differs between the root and any depth. Protocol 2.159.0
 * (#675): its children are its own, then those listed under it from their homes elsewhere (the protocol's `rooted`),
 * each by its home ids and marked with its home; a space at its home says the other parents it is also under.
 */
export function levelRows(tree: readonly SpaceNode[], at: readonly string[]): LevelRow[] {
  const nodes = nodeOf(tree, at)?.children ?? []
  const said = (steps: readonly { id: string; name: string }[]): string => steps.map((step) => step.name || step.id).join(' › ')
  return nodes.map((node) => ({
    ids: [...node.ids],
    name: node.name,
    children: node.children.length,
    above: [],
    ...(node.also ? { home: node.path.slice(0, -1).map((step) => step.name || step.id) } : node.alsoUnder?.length ? { alsoUnder: node.alsoUnder.map(said) } : {}),
  }))
}

/**
 * What a filter finds: every space of the project at any depth that matches, in one flat list, each with the
 * names above it. A name starting with the first word comes first, then one holding it; A to Z within each.
 */
export function foundRows(tree: readonly SpaceNode[], filter: string): LevelRow[] {
  const words = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: Array<LevelRow & { score: number }> = []
  const walk = (nodes: readonly SpaceNode[], above: string[], names: string[]): void => {
    for (const node of nodes) {
      const ids = [...above, node.id]
      const name = node.name || node.id
      if (matches(node, words)) {
        out.push({ ids, name: node.name, children: node.children.length, above: names, score: name.toLocaleLowerCase().startsWith(words[0]!) ? 0 : 1 })
      }
      walk(node.children, ids, [...names, name])
    }
  }
  walk(tree, [], [])
  const byName = (a: LevelRow, b: LevelRow) => (a.name || a.ids.at(-1)!).localeCompare(b.name || b.ids.at(-1)!, undefined, { numeric: true, sensitivity: 'base' })
  return out.sort((a, b) => a.score - b.score || byName(a, b) || a.ids.length - b.ids.length).map(({ score: _, ...row }) => row)
}

/** What the root space is called, everywhere: the page, the pins, Go back and what agents are told. Not the project's name. */
export const ROOT_SPACE_NAME = 'Root'

/** The question in a space's header about who hands out its work (`src/canvas/WhoHandsOut.tsx`). Here, not with its other words: those are loaded with its panel. */
export const WHO_ASKS = 'Who hands out the work?'

/** One step of the way down to the space the list shows: its path (empty for the root) and its name. */
export interface Crumb {
  ids: string[]
  name: string
}

/**
 * The way from the root space down to the space the list shows. The root space is the project's own space, called
 * `ROOT_SPACE_NAME` (not the project's name; it is stored nowhere), and holds every space of it.
 */
export function crumbsTo(tree: readonly SpaceNode[], at: readonly string[]): Crumb[] {
  const out: Crumb[] = [{ ids: [], name: ROOT_SPACE_NAME }]
  let level: readonly SpaceNode[] = tree
  for (const id of at) {
    const node = level.find((one) => one.id === id)
    if (!node) break
    out.push({ ids: [...out[out.length - 1]!.ids, id], name: node.name || node.id })
    level = node.children
  }
  return out
}

/** What a key does in the list: where the focus goes, going into a row or up to the space above, or a pick. */
export type LevelMove = { focus: number } | { into: string[] } | { up: true } | { pick: string[] } | null

/**
 * The list's keyboard, the same in every space: Down and Up move, Home and End jump, Right goes into a row (any
 * space, one with nothing in it too, but not the space shown), Left goes up to the space above (not from the root), Enter picks. Null for any other key.
 */
export function levelKey(rows: readonly LevelRow[], at: number, key: string, deep: boolean): LevelMove {
  if (key === 'ArrowLeft') return deep ? { up: true } : null
  if (!rows.length) return null
  const index = Math.min(Math.max(at, 0), rows.length - 1)
  const here = rows[index]!
  switch (key) {
    case 'ArrowDown':
      return { focus: Math.min(index + 1, rows.length - 1) }
    case 'ArrowUp':
      return { focus: Math.max(index - 1, 0) }
    case 'Home':
      return { focus: 0 }
    case 'End':
      return { focus: rows.length - 1 }
    case 'ArrowRight':
      return here.head ? { focus: index } : { into: here.ids }
    case 'Enter':
      return { pick: here.ids }
    default:
      return null
  }
}

/**
 * Where the focus lands in a list just shown: on the space the person came up out of, else on the row that is or
 * holds the current space, else on the first.
 */
export function focusIn(rows: readonly LevelRow[], from: readonly string[] | null, here: readonly string[]): number {
  const at = (ids: readonly string[]) => rows.findIndex((row) => keyOf(row.ids) === keyOf(ids))
  if (from) {
    const back = at(from)
    if (back >= 0) return back
  }
  const holding = rows.findIndex((row) => row.ids.length <= here.length && keyOf(here.slice(0, row.ids.length)) === keyOf(row.ids))
  return holding >= 0 ? holding : 0
}

/** Type-ahead: the next row after `at` whose name starts with what was typed, wrapping; `at` when none does. */
export function typeAhead(rows: readonly { name: string }[], at: number, typed: string): number {
  const said = typed.toLocaleLowerCase()
  if (!said) return at
  for (let step = 1; step <= rows.length; step += 1) {
    const index = (at + step) % rows.length
    if (rows[index]!.name.toLocaleLowerCase().startsWith(said)) return index
  }
  return at
}

/** How many spaces a node holds below it, at every depth. */
export function spacesUnder(node: SpaceNode): number {
  return node.children.reduce((sum, child) => sum + 1 + spacesUnder(child), 0)
}

