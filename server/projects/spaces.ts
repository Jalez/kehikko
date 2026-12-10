import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { LIMITS, eachSpace, nodeAt, reaches, spaceIdFor, type SpaceNode } from 'kehikot-module-protocol'

import { heldAt, marksOfNode, ownsHeld, positionalHeld, stampFor, type Held, type HeldNode } from '../../src/shared/spaceHeld.ts'
import { editSectionsOf } from './spaceSections.ts'
import type { MoveTools, SpaceEdited, SpaceSectionsEdit } from './spaceEdit.ts'
import { MOVES_BACKUP, backupBeforeMoves } from './spacesKept.ts'
import { createEpic, deleteEpic, editParts, listEpics, readParts, retitleEpic, type EpicSummary } from './holdings.ts'
import { epicsDir, hostPath } from '../base/hostData.ts'
import { treeSwitched, treeSync, writeTree, type TreeWrite } from '../base/hostTree.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { isReadOnlyRoot, makeUnderRoot, MISSING_SAID, projectRootExists, READ_ONLY_SAID } from '../base/projectRoot.ts'
import { spaceChanged, type SpaceChange } from './spaceChanges.ts'
import { readSpaces, SPACES_FILE, unreadSaid, type SpacesFile } from './spacesFile.ts'
import { PARENT_OPS, droppedGoneListings, droppedHomeListing, editParentsOf, homeEdit, homeRemovalRefusal, parentEditIn, rehomed, type SpaceParentEdit } from './spaceParents.ts'

export { SPACES_FILE }

/**
 * A project's spaces: one tree, to any depth, in place of the two fixed levels epic → parts.
 *
 * ## Whose is what
 *
 * `.kehikot/host/spaces.json` is the truth for the tree's SHAPE at every depth: which space is under
 * which, in what order, and the names of spaces no epic file names. Any space can move under any other,
 * or to the top, and what was filed under it goes with it.
 *
 * The epic files are HOLDINGS: `.kehikot/host/epics/<slug>.json` is what is filed under an epic id —
 * its title, its list of parts (ids and names), its refs — wherever the space holding it now sits. Which
 * epic and part a space holds is its holding key (`src/shared/spaceHeld.ts`): by position as the
 * protocol's mapping says, until it is moved across the top two levels; then the moved space keeps the
 * key it had, as a `held` stamp on its node. So everything the host and its modules read off an epic or
 * a part — refs, steps, documents, what modules filed under an id — is read exactly as before, and an
 * older module standing in a moved space is told the epic and part it was always told.
 *
 * The files still say what is THERE: a space holding an epic shows while that file exists (named by its
 * title); one holding a part where it was made shows while its epic lists it (named as listed), in the
 * file's order among the epic's other listed parts; an epic or a listed part no space holds — made by an
 * older host, or by hand — is added (at the top, or under its epic's space). A node whose file went
 * stays in `spaces.json`, unshown, so what was under it comes back with it.
 *
 * A move across the top two levels never rewrites an epic file: a moved epic is still an epic and a
 * moved part is still listed in its epic, so `epics.list` loses nothing. A host from before this reads
 * the top two levels off the files and shows them where the files put them.
 *
 * ## The one writer
 *
 * `editSpaces` is the only function that writes the tree. What an epic file says it writes through the
 * epic writers (`createEpic`, `retitleEpic`, `deleteEpic`, `editParts`), so an epic or a part is made
 * one way whoever asks; everything else is `spaces.json`. The older words come here too: `create_epic`, `set_parts`
 * and a module's `parts.set` are translated into one of these edits (`partsAsSpaces.ts`), so removing a part is
 * the same restorable mark as removing any space. The file is read in one place, `spacesFile.ts`, and a file that
 * is there but will not read is never written over.
 *
 * ## The migrations
 *
 * `migrateSpaces`, on every start and whenever a project is added: once per project, when there is no
 * `spaces.json` and there are epics, it copies every epic file into `.kehikot/host/epics-before-spaces/`
 * (never moving or deleting one), writes `spaces.json` from the epics and their parts, and reads it back.
 * A second run finds the file and does nothing.
 *
 * The first move across the top two levels in a project copies `spaces.json` and every epic file into
 * `.kehikot/host/spaces-before-moves/` first (once; never moving or deleting one), and every such move is
 * read back: when a moved space, or one under it, would not hold what it held, the file is put back as
 * it was and the move refused.
 */

/** Where the epic files are copied before the first `spaces.json` is written, under the host's folder. */
export const SPACES_BACKUP = 'epics-before-spaces'

/* The copy before the first move, and Root's sections: kept beside the tree (`spacesKept.ts`). */
export { MOVES_BACKUP, rootSections } from './spacesKept.ts'

/** The epics with their parts, as the files say them. */
function epicLevels(root: string, epics?: readonly EpicSummary[]): SpaceNode[] {
  return (epics ?? listEpics(root)).map((epic) => ({
    id: epic.slug,
    name: epic.title ?? epic.slug,
    children: (epic.parts ?? []).map((part) => ({ id: part.id, name: part.heading || part.id, children: [] })),
  }))
}

const heldKey = (held: Held): string => (held.part === undefined ? held.epic : `${held.epic}\u0000${held.part}`)

/** `list` with the nodes that are an epic's listed parts put in the file's order, in the places they already take. */
function inFileOrder(list: HeldNode[], listed: (node: HeldNode) => number | null): HeldNode[] {
  const slots: number[] = []
  const nodes: HeldNode[] = []
  list.forEach((node, at) => {
    if (listed(node) === null) return
    slots.push(at)
    nodes.push(node)
  })
  nodes.sort((a, b) => listed(a)! - listed(b)!)
  const out = [...list]
  slots.forEach((slot, at) => (out[slot] = nodes[at]!))
  return out
}

/** The keys moved (stamped) nodes hold as their own: an unstamped node holding the same is a copy an older host put back. */
function stampedKeys(nodes: readonly HeldNode[], into = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (node.held && !node.held.inside) into.add(heldKey(node.held))
    stampedKeys(node.children, into)
  }
  return into
}

type Files = ReadonlyMap<string, SpaceNode>

/**
 * Whether a node holding a key as its own is shown, and what it is called: an epic's space while its file exists
 * (its title); a part's space where it was made while its epic lists it (as listed); a moved one always. A copy an
 * older host put back beside a moved one is not shown.
 */
function shownAs(node: HeldNode, key: Held, files: Files, stamped: ReadonlySet<string>): { shown: boolean; name: string } {
  const epic = files.get(key.epic)
  const copy = !node.held && stamped.has(heldKey(key))
  if (key.part === undefined) return epic ? { shown: !copy, name: epic.name } : { shown: false, name: node.name }
  const listed = epic?.children.find((part) => part.id === key.part) ?? null
  if (listed) return { shown: !copy, name: listed.name }
  return { shown: !!node.held, name: node.name }
}

/** The children under an epic's own space with its listed parts in the file's order, in the places they take. */
function epicOrder(list: HeldNode[], parent: Held | null, files: Files): HeldNode[] {
  if (!parent || parent.part !== undefined) return list
  const parts = files.get(parent.epic)?.children.map((part) => part.id) ?? []
  return inFileOrder(list, (node) => (node.held || parts.indexOf(node.id) < 0 ? null : parts.indexOf(node.id)))
}

/** The saved tree read against the files: what is shown and what is kept, and every key some node holds as its own. */
function visitSaved(nodes: readonly HeldNode[], parent: Held | null, files: Files, stamped: ReadonlySet<string>, placed: Set<string>): { view: HeldNode[]; kept: HeldNode[] } {
  const view: HeldNode[] = []
  const kept: HeldNode[] = []
  for (const node of nodes) {
    const key = node.held ?? positionalHeld(node.id, parent)
    const owns = !node.held?.inside && (!parent || heldKey(parent) !== heldKey(key))
    const as = owns ? shownAs(node, key, files, stamped) : { shown: true, name: node.name }
    if (owns) placed.add(heldKey(key))
    const below = visitSaved(node.children, key, files, stamped, placed)
    const one = (children: HeldNode[], deleted?: number): HeldNode => ({ id: node.id, name: as.name, ...(node.held ? { held: { ...node.held } } : {}), ...(deleted ? { deleted } : {}), ...marksOfNode(node), children })
    kept.push(one(below.kept, node.deleted))
    /* A space marked deleted is kept in the file, where it was, and shown nowhere, nor is anything under it. */
    if (as.shown && !node.deleted) view.push(one(below.view))
  }
  return { view: epicOrder(view, parent, files), kept: epicOrder(kept, parent, files) }
}

/** What the files have that no space holds: an epic at the top (in the order they list), a listed part under its epic's space. */
function addUnplaced(trees: HeldNode[][], levels: readonly SpaceNode[], files: Files, placed: Set<string>): void {
  for (const epic of levels) {
    if (placed.has(epic.id)) continue
    placed.add(epic.id)
    for (const tree of trees) tree.push({ id: epic.id, name: epic.name, children: [] })
  }
  for (const epic of levels) {
    const missing = epic.children.filter((part) => !placed.has(heldKey({ epic: epic.id, part: part.id })))
    if (!missing.length) continue
    for (const tree of trees) {
      const at = ownerOf(tree, { epic: epic.id })
      if (!at) continue
      for (const part of missing) if (!at.children.some((one) => one.id === part.id)) at.children.push({ id: part.id, name: part.name, children: [] })
      at.children = epicOrder(at.children, { epic: epic.id }, files)
    }
  }
}

/**
 * The tree as it stands, and the file it would be written as (see the essay at the top): `view`, what is
 * shown; `kept`, the same plus every node the files no longer have, for the file.
 */
function merged(root: string, file: Pick<SpacesFile, 'spaces'> | null, epics?: readonly EpicSummary[]): { view: HeldNode[]; kept: HeldNode[] } {
  const levels = epicLevels(root, epics)
  const files = new Map(levels.map((epic) => [epic.id, epic]))
  const saved = file?.spaces ?? []
  const placed = new Set<string>()
  const out = visitSaved(saved, null, files, stampedKeys(saved), placed)
  addUnplaced([out.view, out.kept], levels, files, placed)
  return out
}

/** The node holding an epic as its own (a stamped one first), in a tree. */
function ownerOf(tree: HeldNode[], key: Held): HeldNode | null {
  let found: HeldNode | null = null
  const walk = (nodes: HeldNode[], parent: Held | null): void => {
    for (const node of nodes) {
      const held = node.held ?? positionalHeld(node.id, parent)
      if (!node.held?.inside && (!parent || heldKey(parent) !== heldKey(held)) && heldKey(held) === heldKey(key) && (!found || (node.held && !found.held))) found = node
      walk(node.children, held)
    }
  }
  walk(tree, null)
  return found
}

/** A project's tree of spaces as it stands: `[]` for no project or none. Never throws. */
export function spaceTree(root: string | null | undefined, epics?: readonly EpicSummary[]): HeldNode[] {
  if (!root) return []
  /* Made once per version of the project's tree, out of the store (`spaceStore.ts`); each caller gets its own copy to change. */
  if (!epics) return structuredClone(spaceTreeView(root)) as HeldNode[]
  return spaceStore.reading(root, () => walkTree(root, epics))
}

/**
 * A project's tree of spaces as it stands, shared by every reader of this version of it: for a reader that only looks
 * (the orchestrator asks once per line). Never change what this returns; `spaceTree` is the caller's own copy.
 */
export function spaceTreeView(root: string | null | undefined): readonly HeldNode[] {
  if (!root) return []
  return spaceStore.derive(root, 'tree', () => walkTree(root))
}

/** The tree read from disk. Never throws. */
function walkTree(root: string, epics?: readonly EpicSummary[]): HeldNode[] {
  try {
    /* A file that will not read is no tree: not the one the epic files alone would make (`spacesFile.ts`). */
    const read = readSpaces(root)
    if (read.state === 'unreadable') return []
    return merged(root, read.state === 'read' ? read.file : null, epics).view
  } catch {
    return []
  }
}

/**
 * Write the file beside and rename it, so a reader never finds half. Throws on failure. On the tree (protocol 2.136.0)
 * the folders are made to say it instead (`writeTree`): a move is its folder renamed, a space deleted for good its
 * folder removed.
 */
function writeFile(root: string, file: SpacesFile, how: TreeWrite = {}): void {
  /* Each file and folder the write makes tells the store of the tree as it is made (`spaceStore.ts`), so a write that
     fails half way leaves the store saying what the disk says. */
  /* Root's sections (protocol 2.158.0) are what the file says: every caller passes the ones it read, or the edit's. */
  const sections = file.sections ?? []
  if (treeSwitched(root)) {
    writeTree(root, file.spaces, { ...how, migrated: file.migrated || undefined, sections }, (path) => treeWrites.noted?.(root, path))
    return
  }
  const { sections: _sections, ...rest } = file
  writeText(root, `${JSON.stringify(sections.length ? { ...rest, sections } : rest, null, 2)}\n`)
}

/* On the tree, an epic writer's change is written into the folders at once (`syncTree`), through the one writer here. */
treeSync.after = (root) => {
  const read = readSpaces(root)
  const file = read.state === 'read' ? read.file : null
  writeFile(root, { version: 1, migrated: file?.migrated ?? '', spaces: merged(root, file).kept, ...(file?.sections ? { sections: file.sections } : {}) })
}

/** Who is told of the files the tree writer touched, so the content watcher does not hear the host's own writes. Set by the server. */
export const treeWrites: { noted?: (root: string, path: string) => void } = {}

function writeText(root: string, text: string): void {
  const path = hostPath(root, SPACES_FILE)
  if (!path) throw new Error('There is no project.')
  const folder = join(path, '..')
  if (!existsSync(folder) && !makeUnderRoot(root, folder)) throw new Error('The host folder could not be made in this project.')
  const beside = `${path}.tmp-${process.pid}`
  try {
    writeFileSync(beside, text, 'utf8')
    renameSync(beside, path)
    spaceStore.wrote(path, text)
  } catch (error) {
    try {
      unlinkSync(beside)
    } catch {
      /* Never made. */
    }
    throw error
  }
}

export interface SpacesMigrated {
  /** Whether `spaces.json` was written by this run. */
  wrote: boolean
  /** How many epic files were copied into the backup. */
  backedUp: number
  /** Why nothing was written, when something stood in the way. */
  why?: string
}

/**
 * Make a project's epics spaces, once: see the essay at the top. Idempotent, never deletes or moves an
 * epic file, never throws. `today` is a parameter for tests.
 */
export function migrateSpaces(
  root: string,
  log: (line: string) => void = (line) => console.warn(line),
  today: string = new Date().toISOString().slice(0, 10),
): SpacesMigrated {
  try {
    if (!projectRootExists(root) || isReadOnlyRoot(root)) return { wrote: false, backedUp: 0 }
    /* On the tree the folders are the tree: nothing to make. */
    if (treeSwitched(root)) return { wrote: false, backedUp: 0 }
    const path = hostPath(root, SPACES_FILE)
    if (!path || existsSync(path)) return { wrote: false, backedUp: 0 }
    let files: string[]
    try {
      files = readdirSync(epicsDir(root)).filter((file) => file.endsWith('.json'))
    } catch {
      return { wrote: false, backedUp: 0 }
    }
    if (!files.length) return { wrote: false, backedUp: 0 }

    /* The backup first, and only once: a copy of every epic file as it was before spaces. */
    const backup = hostPath(root, SPACES_BACKUP)!
    let backedUp = 0
    if (!existsSync(backup)) {
      if (!makeUnderRoot(root, backup)) return { wrote: false, backedUp: 0, why: 'the backup folder could not be made' }
      for (const file of files) {
        copyFileSync(join(epicsDir(root), file), join(backup, file))
        backedUp += 1
      }
    }

    const tree = merged(root, null).kept
    writeFile(root, { version: 1, migrated: today, spaces: tree })
    /* Read it back: what was written must be the tree the epics make. */
    const read = readSpaces(root)
    const back = read.state === 'read' ? read.file : null
    if (!back || JSON.stringify(back.spaces) !== JSON.stringify(tree)) {
      log(`kehikko: ${path} did not read back as written; the epic files are unchanged and stay the truth`)
    } else {
      log(`kehikko: made ${tree.length} epic${tree.length === 1 ? '' : 's'} into spaces in ${path} (copies in ${backup})`)
    }
    return { wrote: true, backedUp }
  } catch (error) {
    log(`kehikko: could not make the epics of ${root} into spaces: ${(error as Error).message}`)
    return { wrote: false, backedUp: 0, why: (error as Error).message }
  }
}

/** One edit of the tree. A path is the ids from the top-level space down. */
export type SpaceEdit =
  | { create: { parent: string[]; name: string; id?: string; after?: string | null } }
  | { rename: { path: string[]; name: string } }
  | { move: { path: string[]; after?: string | null; parent?: string[] } }
  | { remove: { path: string[]; confirm?: boolean } }
  /* Protocol 2.159.0 (#675): where else a space is listed (`spaceParents.ts`). */
  | SpaceParentEdit

/** The page's alone, never in `spaceEditIn`: a deleted space back, and one deleted for good (`spaceLifecycle.ts`). */
export type SpaceLifeEdit = { restore: { path: string[] } } | { purge: { path: string[] } }

export type { MoveTools, SpaceEdited, SpaceSectionsEdit } from './spaceEdit.ts'

const NAME_OK = (raw: unknown): string | null => {
  const name = typeof raw === 'string' ? raw.trim() : ''
  return name && name.length <= LIMITS.TITLE && !/[\u0000-\u001f\u007f]/.test(name) ? name : null
}

const count = (nodes: readonly SpaceNode[]): number => nodes.reduce((sum, node) => sum + 1 + count(node.children), 0)

/** The edit in a request body or a tool's arguments that names exactly one, or null. */
export function spaceEditIn(raw: unknown): SpaceEdit | null {
  if (!raw || typeof raw !== 'object') return null
  const said = raw as Record<string, unknown>
  const named = ['create', 'rename', 'move', 'remove', ...PARENT_OPS].filter((key) => said[key] !== undefined && said[key] !== null)
  if (named.length !== 1) return null
  if ((PARENT_OPS as readonly string[]).includes(named[0]!)) return parentEditIn(said, named[0]!)
  const body = said[named[0]!]
  if (!body || typeof body !== 'object') return null
  const ids = (value: unknown): string[] | null =>
    Array.isArray(value) && value.every((one) => typeof one === 'string') ? (value as string[]) : null
  const b = body as Record<string, unknown>
  const after = b.after === null ? null : typeof b.after === 'string' ? b.after : undefined
  switch (named[0]) {
    case 'create': {
      const parent = b.parent === undefined ? [] : ids(b.parent)
      return parent ? { create: { parent, name: String(b.name ?? ''), id: typeof b.id === 'string' ? b.id : undefined, after } } : null
    }
    case 'rename': {
      const path = ids(b.path)
      return path?.length ? { rename: { path, name: String(b.name ?? '') } } : null
    }
    case 'move': {
      const path = ids(b.path)
      const parent = b.parent === undefined ? undefined : ids(b.parent)
      return path?.length && parent !== null ? { move: { path, after, parent: parent ?? undefined } } : null
    }
    default: {
      const path = ids(b.path)
      return path?.length ? { remove: { path, confirm: b.confirm === true } } : null
    }
  }
}

/** `list` with `node` placed by `after`: right after that id, first for null, last when absent. Null for an unknown `after`. */
function placed(list: readonly HeldNode[], node: HeldNode, after: string | null | undefined): HeldNode[] | null {
  if (after === undefined) return [...list, node]
  if (after === null) return [node, ...list]
  const at = list.findIndex((one) => one.id === after)
  return at < 0 ? null : [...list.slice(0, at + 1), node, ...list.slice(at + 1)]
}

/** The children list at a parent path inside a (mutable) tree, or null. `[]` is the top level. */
function childrenAt(tree: HeldNode[], parent: readonly string[]): HeldNode[] | null {
  if (!parent.length) return tree
  return (nodeAt(tree, parent) as HeldNode | null)?.children ?? null
}

function setChildren(tree: HeldNode[], parent: readonly string[], next: HeldNode[]): HeldNode[] {
  if (!parent.length) return next
  const node = nodeAt(tree, parent) as HeldNode | null
  if (node) node.children = next
  return tree
}

/** The ids an epic's file lists as its parts. */
function listedParts(root: string, epic: string): string[] {
  return (readParts(root, epic) ?? []).map((part) => part.id)
}

/**
 * Among `siblings` under an epic's own space, the listed part a node placed by `after` comes right after
 * in the epic's file: `undefined` (last) for no `after`, null for first or none before it.
 */
function listedAfter(root: string, epic: string, siblings: readonly HeldNode[], after: string | null | undefined, skip?: string): string | null | undefined {
  if (after === undefined) return undefined
  if (after === null) return null
  const listed = new Set(listedParts(root, epic))
  let last: string | null = null
  for (const one of siblings) {
    if (one.id !== skip && !one.held && listed.has(one.id)) last = one.id
    if (one.id === after) break
  }
  return last
}

/** Every space's key at and under a path, by its path below the moved space: what a move must leave as it was. */
function keysUnder(tree: readonly SpaceNode[], path: readonly string[]): Map<string, string> {
  const out = new Map<string, string>()
  const node = nodeAt(tree, path)
  if (!node) return out
  /* A space marked deleted under it is shown nowhere, so it is not one the read-back finds: left out here too. */
  const walk = (one: SpaceNode, ids: string[]): void => {
    const held = heldAt(tree, ids)
    out.set(ids.slice(path.length - 1).join('/'), held ? heldKey(held) : '')
    for (const child of one.children) if (!(child as HeldNode).deleted) walk(child, [...ids, child.id])
  }
  walk(node, [...path])
  return out
}

/**
 * THE writer of a project's spaces: create, rename, move (among siblings, or under any other space or to
 * the top, at any depth), and remove (only with `confirm`, which the answer asks for by saying what would
 * go). Never throws; every refusal is a sentence in `why`.
 */
export function editSpaces(root: string | null | undefined, asked: SpaceEdit | SpaceLifeEdit | SpaceSectionsEdit): SpaceEdited {
  const now = (): HeldNode[] => spaceTree(root)
  const refused = (outcome: SpaceEdited['outcome'], why: string): SpaceEdited => ({ outcome, why, path: null, tree: root ? now() : [] })
  if (!root) return refused('declined', 'There is no project open.')
  if (!projectRootExists(root)) return refused('declined', `${MISSING_SAID} The spaces were not changed.`)
  if (isReadOnlyRoot(root)) return refused('declined', `${READ_ONLY_SAID} The spaces were not changed.`)

  /* Never over a file that will not read: the tree would be made again from the epic files alone, and every deeper
     space, held stamp and deleted mark in it lost. */
  const read = readSpaces(root)
  if (read.state === 'unreadable') return refused('declined', unreadSaid(root, read.why))
  const file = read.state === 'read' ? read.file : null
  const migrated = file?.migrated || new Date().toISOString().slice(0, 10)
  const write = (tree: HeldNode[], how: TreeWrite = {}): string | null => {
    try {
      writeFile(root, { version: 1, migrated, spaces: merged(root, { spaces: tree }).kept, sections: [...(how.sections ?? file?.sections ?? [])] }, how)
      return null
    } catch (error) {
      return `The spaces could not be written: ${(error as Error).message}`
    }
  }
  const save = (tree: HeldNode[], path: string[] | null, how: TreeWrite = {}): SpaceEdited => {
    const failed = write(tree, how)
    if (failed) return refused('declined', failed)
    return { outcome: 'changed', why: '', path, tree: now() }
  }
  /* The file's tree with what the epic files say now, nodes they lost kept: what an edit is applied to. */
  const tree = merged(root, file).kept
  const view = now()
  const missing = (path: readonly string[]) => refused('no-such-space', `There is no space ${path.join('/')} in this project.`)
  /* A path through any parent a space is listed under names the one space: read as its home (#675). */
  const edit = homeEdit(view, asked)

  if ('create' in edit) {
    const { parent, after } = edit.create
    const name = NAME_OK(edit.create.name)
    if (name === null) return refused('declined', `A space is called something: one line, at most ${LIMITS.TITLE} characters.`)
    if (parent.length >= LIMITS.SPACE_DEPTH) return refused('declined', `Spaces nest at most ${LIMITS.SPACE_DEPTH} deep.`)
    if (parent.length === 0) {
      const made = createEpic(root, { title: name, slug: edit.create.id })
      if (!made.ok) return refused('declined', made.why.replace(/\bepic\b/g, 'space'))
      const top = tree.filter((node) => node.id !== made.epic.slug)
      const next = placed(top, { id: made.epic.slug, name, children: [] }, after) ?? [...top, { id: made.epic.slug, name, children: [] }]
      return save(next, [made.epic.slug])
    }
    if (!nodeAt(view, parent)) return missing(parent)
    const siblings = childrenAt(tree, parent)!
    if (after !== undefined && after !== null && !siblings.some((one) => one.id === after)) return refused('no-such-space', `There is no space ${after} beside it to put it after.`)
    const owner = ownsHeld(tree, parent)
    if (owner && owner.part === undefined) {
      /* Under the space holding an epic: a part of it, made by the epic's own writer, in its file. */
      const done = editParts(root, owner.epic, { add: { name, after: listedAfter(root, owner.epic, siblings, after) } })
      if (done.result.outcome !== 'changed' || !done.result.id) {
        return refused(done.result.outcome === 'no-such-part' ? 'no-such-space' : 'declined', done.result.why || 'The space was not added.')
      }
      const id = done.result.id
      const fresh = merged(root, { spaces: tree }).kept
      const list = (childrenAt(fresh, parent) ?? []).filter((one) => one.id !== id)
      const node = (childrenAt(fresh, parent) ?? []).find((one) => one.id === id) ?? { id, name, children: [] }
      return save(setChildren(fresh, parent, placed(list, node, after) ?? [...list, node]), [...parent, id])
    }
    if (count(tree) >= LIMITS.SPACES) return refused('declined', `A project holds at most ${LIMITS.SPACES} spaces.`)
    const id = spaceIdFor(name, tree)
    const next = placed(siblings, { id, name, children: [] }, after)!
    return save(setChildren(tree, parent, next), [...parent, id])
  }

  if ('rename' in edit) {
    const { path } = edit.rename
    const name = NAME_OK(edit.rename.name)
    if (name === null) return refused('declined', `A space is called something: one line, at most ${LIMITS.TITLE} characters.`)
    const node = nodeAt(view, path)
    if (!node) return missing(path)
    if (node.name === name) return { outcome: 'unchanged', why: '', path, tree: view }
    const owner = ownsHeld(tree, path)
    if (owner && owner.part === undefined) {
      const done = retitleEpic(root, owner.epic, name)
      if (!done.ok) return refused('declined', done.why.replace(/\bepic\b/g, 'space'))
    } else if (owner && owner.part !== undefined && listedParts(root, owner.epic).includes(owner.part)) {
      const done = editParts(root, owner.epic, { rename: { id: owner.part, name } })
      if (done.result.outcome !== 'changed' && done.result.outcome !== 'unchanged') return refused('declined', done.result.why || 'The space was not renamed.')
    }
    ;(nodeAt(tree, path) as HeldNode).name = name
    return save(tree, path)
  }

  return editWith(root, edit, { tree, view, file, refused, save, write, missing })
}

/** The edits that move, list, mark or drop a space already there: each through its own function, with the same tools. */
function editWith(root: string, edit: Exclude<SpaceEdit | SpaceLifeEdit | SpaceSectionsEdit, { create: unknown } | { rename: unknown }>, tools: MoveTools): SpaceEdited {
  if ('move' in edit) return moveSpace(root, edit.move, tools)
  if ('rehome' in edit) {
    /* One of its other parents becomes its home: a move there, its list set first so the one write says both. */
    const why = rehomed(tools.view, tools.tree, edit.rehome.path, edit.rehome.parent)
    return why ? tools.refused('declined', why) : moveSpace(root, edit.rehome, tools)
  }
  if ('addParent' in edit || 'removeParent' in edit) return editParentsOf(edit, tools)
  if ('sections' in edit) return editSectionsOf(edit.sections, tools)
  if ('restore' in edit) return restoreSpace(root, edit.restore.path, tools)
  if ('purge' in edit) return purgeSpace(root, edit.purge.path, tools)
  return markDeleted(edit.remove, tools)
}

/* Delete is a mark (`deleted` on the node): out of the tree and the picker, its id, files and kehikko kept, restored with one press. */
function markDeleted({ path, confirm }: { path: string[]; confirm?: boolean }, { tree, view, refused, save, missing }: MoveTools): SpaceEdited {
  const node = nodeAt(view, path)
  if (!node) return missing(path)
  /* Never from its home while another parent lists it, or a space under it: that parent would lose it (#675). */
  const listed = homeRemovalRefusal(view, path)
  if (listed) return refused('declined', listed)
  if (!confirm) {
    const under = count(node.children)
    return refused(
      'confirm',
      `Deleting ${node.name} takes ${under ? `it and the ${under} space${under === 1 ? '' : 's'} under it` : 'it'} out of the tree, under Deleted, where one press restores it; everything filed under it is kept. Ask again with confirm to delete it.`,
    )
  }
  ;(nodeAt(tree, path) as HeldNode).deleted = Date.now()
  return { ...save(tree, null), path: null }
}

/** One of a project's spaces marked deleted: its path in the file's tree, its name, when, and whether what held it is gone. */
export interface DeletedSpace {
  path: string[]
  name: string
  at: number
  /** The space it was in is gone or deleted too: Restore puts it under Root. */
  parentGone: boolean
  /** How many spaces are under it. */
  under: number
}

/** The file's tree: what is shown and every node kept, the deleted ones among them. `[]` for none. Never throws. */
export function keptTree(root: string | null | undefined): HeldNode[] {
  if (!root) return []
  try {
    const read = readSpaces(root)
    return read.state === 'read' ? merged(root, read.file).kept : read.state === 'absent' ? merged(root, null).kept : []
  } catch {
    return []
  }
}

/** Every space of a project marked deleted, newest first; one inside another deleted one is listed too. Never throws. */
export function deletedSpaces(root: string | null | undefined): DeletedSpace[] {
  const tree = keptTree(root)
  if (!tree.length) return []
  const view = spaceTree(root)
  const out: DeletedSpace[] = []
  const walk = (nodes: readonly HeldNode[], above: string[]): void => {
    for (const node of nodes) {
      const ids = [...above, node.id]
      if (node.deleted) out.push({ path: ids, name: node.name, at: node.deleted, parentGone: above.length > 0 && !nodeAt(view, above), under: count(node.children) })
      walk(node.children, ids)
    }
  }
  walk(tree, [])
  return out.sort((a, b) => b.at - a.at)
}

/** The node at a path of the file's tree when it is marked deleted, else null. */
const deletedAt = (tree: readonly HeldNode[], path: readonly string[]): HeldNode | null => {
  const node = nodeAt(tree, path) as HeldNode | null
  return node?.deleted ? node : null
}

const notDeleted = (path: readonly string[]): string => `There is no deleted space ${path.join('/')} in this project.`

/**
 * Restore: the mark taken off, so the space is back where it was with everything under it. When the space it was in is
 * gone (deleted for good, or deleted itself), it comes back under Root, keeping what it holds, as a move to the top does.
 */
function restoreSpace(root: string, path: string[], { tree, view, refused, save, write }: MoveTools): SpaceEdited {
  const node = deletedAt(tree, path)
  if (!node) return refused('no-such-space', notDeleted(path))
  const from = path.slice(0, -1)
  const id = path[path.length - 1]!
  if (!from.length || nodeAt(view, from)) {
    delete node.deleted
    return save(tree, path)
  }
  /* Its parent is not in the tree: under Root, as a move to the top, read back. */
  if (view.some((one) => one.id === id) || tree.some((one) => one.id === id)) return refused('declined', `Root already holds a space ${id}, so ${node.name} was left under Deleted. Rename or move that one first.`)
  const held = heldAt(tree, path)!
  const stamp = stampFor(id, held, null, ownsHeld(tree, path) !== null)
  if (stamp && !backupBeforeMoves(root)) return refused('declined', 'The copy of the spaces kept before the first such move could not be made, so nothing was restored.')
  const before = keysUnder(tree, path)
  const parent = nodeAt(tree, from) as HeldNode
  parent.children = parent.children.filter((one) => one !== node)
  delete node.deleted
  delete node.section
  if (stamp) node.held = stamp
  else delete node.held
  const failed = write([...tree, node], { moved: { from: path, to: [id] } })
  if (failed) return refused('declined', failed)
  const back = spaceTree(root)
  const after = keysUnder(back, [id])
  const same = before.size === after.size && [...before].every(([key, value]) => after.get(key) === value)
  if (!same) return refused('declined', `${node.name} was restored under Root, but a space under it does not read what it held; the copy in ${MOVES_BACKUP} has the tree as it was.`)
  return told(root, { outcome: 'changed', why: '', path: [id], tree: back, moved: { from: [...path], to: [id] } }, { moved: { from: path, to: [id] } })
}

/**
 * Delete permanently, the person's only and only from Deleted: the space and everything under it leave the file, every epic
 * and listed part they hold goes out of its file (as removing a space always did), and whatever keeps something of them
 * by path is told. What modules filed under their ids is theirs: the caller asks them.
 */
function purgeSpace(root: string, path: string[], { tree, refused, save }: MoveTools): SpaceEdited {
  if (!deletedAt(tree, path)) return refused('no-such-space', notDeleted(path))
  const epics: string[] = []
  const parts: Held[] = []
  for (const { path: ids } of eachSpace([nodeAt(tree, path) as HeldNode], path.slice(0, -1))) {
    const owner = ownsHeld(tree, ids)
    if (owner) (owner.part === undefined ? epics.push(owner.epic) : parts.push(owner))
  }
  for (const epic of epics) {
    const done = deleteEpic(root, epic)
    if (!done.ok && done.status !== 404) return refused('declined', done.why.replace(/\bepic\b/g, 'space'))
  }
  for (const part of parts) {
    if (epics.includes(part.epic) || !listedParts(root, part.epic).includes(part.part!)) continue
    const done = editParts(root, part.epic, { remove: { id: part.part! } })
    if (done.result.outcome !== 'changed') return refused('declined', done.result.why || 'The space was not deleted.')
  }
  const from = path.slice(0, -1)
  const list = childrenAt(tree, from) ?? []
  const gone = new Set(eachSpace([nodeAt(tree, path) as HeldNode]).map(({ node }) => node.id))
  const next = setChildren(tree, from, list.filter((one) => one.id !== path[path.length - 1]))
  /* A listing under a space now gone for good names no parent any more (#675). */
  droppedGoneListings(next, gone)
  /* On the tree, its folder goes too: everything any module filed for it and the spaces under it (protocol 2.136.0). */
  return { ...told(root, save(next, null, { removed: path }), { removed: path }), path: null }
}

/**
 * How to put a move back when its read-back fails, taken before the move: the file's text, or on the tree the
 * folders' tree as it was (moved back with one rename). Never throws: what could not be put back is in MOVES_BACKUP.
 */
function undoOfMove(root: string, onTree: boolean): (now: string[], was: string[]) => void {
  if (onTree) {
    const read = readSpaces(root)
    const previousTree = JSON.parse(JSON.stringify(read.state === 'read' ? read.file.spaces : [])) as HeldNode[]
    return (now, was) => {
      try {
        writeTree(root, previousTree, { moved: { from: now, to: was } })
      } catch {
        /* Not put back; the copy in MOVES_BACKUP has it. */
      }
    }
  }
  let previous: string | null = null
  try {
    previous = readFileSync(hostPath(root, SPACES_FILE)!, 'utf8')
  } catch {
    previous = null
  }
  return () => {
    try {
      if (previous === null) {
        unlinkSync(hostPath(root, SPACES_FILE)!)
        spaceStore.wrote(hostPath(root, SPACES_FILE)!, null)
      } else writeText(root, previous)
    } catch {
      /* Not put back; the copy in MOVES_BACKUP has it. */
    }
  }
}

/**
 * A move: among its siblings, or under any other space (`parent`, `[]` for the top), at any depth. The
 * moved space keeps what it holds (`stampFor`); what is under it keeps its own by construction. Read back
 * after the write: when a space would not hold what it held, the file is put back and the move refused.
 */
function moveSpace(root: string, move: { path: string[]; after?: string | null; parent?: string[] }, { tree, view, refused, save, write, missing }: MoveTools): SpaceEdited {
  const { path, after } = move
  const from = path.slice(0, -1)
  const to = move.parent ?? from
  const id = path[path.length - 1]!
  if (!nodeAt(view, path)) return missing(path)
  if (to.join('/') !== from.join('/')) {
    if (to.length && !nodeAt(view, to)) return missing(to)
    if (to.length >= path.length && path.every((one, at) => to[at] === one)) return refused('declined', 'A space cannot move into itself or a space under it.')
    /* Nor under a space it holds through another parent it is listed under: no space is its own ancestor by any path (#675). */
    if (to.length && reaches(view, path, to)) return refused('declined', `${to.join('/')} is under ${id} by another parent it is listed under, so ${id} cannot move into it: a space cannot be its own ancestor by any path.`)
    const target = childrenAt(tree, to)!
    if (target.some((one) => one.id === id)) return refused('declined', `${to.length ? to.join('/') : 'The top level'} already holds a space ${id}.`)
    const node = nodeAt(tree, path) as HeldNode
    if (to.length + depthOf(node) > LIMITS.SPACE_DEPTH) return refused('declined', `Spaces nest at most ${LIMITS.SPACE_DEPTH} deep.`)
    if (after !== undefined && after !== null && !target.some((one) => one.id === after)) return refused('no-such-space', `There is no space ${after} there to put it after.`)

    const before = keysUnder(view, path)
    const held = heldAt(tree, path)!
    const stamp = stampFor(id, held, to.length ? heldAt(tree, to) : null, ownsHeld(tree, path) !== null)
    if (stamp && !backupBeforeMoves(root)) return refused('declined', 'The copy of the spaces kept before the first such move could not be made, so nothing was moved.')
    const onTree = treeSwitched(root)
    const undo = undoOfMove(root, onTree)
    const source = childrenAt(tree, from)!
    const without = setChildren(tree, from, source.filter((one) => one !== node))
    if (stamp) node.held = stamp
    else delete node.held
    /* Its section was one of its old parent's: under another it is in none until someone places it. */
    delete node.section
    droppedHomeListing(node, to)
    const next = placed(childrenAt(without, to)!, node, after)!
    const failed = write(setChildren(without, to, next), onTree ? { moved: { from: path, to: [...to, id] } } : {})
    if (failed) return refused('declined', failed)

    /* Read back: the moved space and every space under it hold what they held, and are shown. */
    const back = spaceTree(root)
    const after_ = keysUnder(back, [...to, id])
    const same = before.size === after_.size && [...before].every(([key, value]) => after_.get(key) === value)
    if (!same) {
      undo([...to, id], path)
      return refused('declined', `${id} could not be moved there without a space losing what is filed under it, so it was left where it was.`)
    }
    const done: SpaceEdited = { outcome: 'changed', why: '', path: [...to, id], tree: back, moved: { from: [...path], to: [...to, id] } }
    return told(root, done, { moved: { from: path, to: [...to, id] } })
  }

  if (after === id) return { outcome: 'unchanged', why: '', path, tree: view }
  const list = childrenAt(tree, from)!
  const node = list.find((one) => one.id === id)!
  const next = placed(list.filter((one) => one !== node), node, after)
  if (!next) return refused('no-such-space', `There is no space ${after} beside it to put it after.`)
  if (next.every((one, index) => one === list[index])) return { outcome: 'unchanged', why: '', path, tree: view }
  /* An epic's own listed part keeps its file's order too, for whatever reads the file. */
  const owner = from.length ? ownsHeld(tree, from) : null
  if (owner && owner.part === undefined && !node.held && listedParts(root, owner.epic).includes(id)) {
    const at = next.indexOf(node)
    const done = editParts(root, owner.epic, { move: { id, after: listedAfter(root, owner.epic, next, at === 0 ? null : next[at - 1]!.id, id) ?? null } })
    if (done.result.outcome !== 'changed' && done.result.outcome !== 'unchanged') return refused('declined', done.result.why || 'The space was not moved.')
  }
  return save(setChildren(tree, from, next), path)
}

/** An edit that was written, said to what keeps something of a space by its path. */
function told(root: string, done: SpaceEdited, change: SpaceChange): SpaceEdited {
  if (done.outcome === 'changed') spaceChanged(root, change)
  return done
}

const depthOf = (node: SpaceNode): number => 1 + Math.max(0, ...node.children.map(depthOf))
