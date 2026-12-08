import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'

import { HOST_FOLDER, KEHIKOT_DIR, LIMITS, MOVES_FILE, TREE_MODULES, TREE_SPACES, kehikotMovesSchema, moduleDir, moduleFolder, readKehikotMoves, spaceDirUnder, type KehikotMove } from 'kehikot-module-protocol'
import { spaceFoldersUnder } from 'kehikot-module-protocol/serve'
import { makeUnderRoot } from './projectRoot.ts'

import type { Held, HeldNode } from '../../src/shared/spaceHeld.ts'

/**
 * The host's side of `.kehikot/` mirroring the tree of spaces (protocol 2.136.0, `TREE_MODULES`).
 *
 * ## The layout
 *
 *     .kehikot/modules/host/space.json          Root's record: { version, migrated, order }  ← THE SWITCH
 *     .kehikot/modules/host/<project files>     kehikot.json, trackers.json, view.json, … (`hostPath`)
 *     .kehikot/spaces/<id>/modules/host/space.json   { version, name, order, held?, deleted? }
 *     .kehikot/spaces/<id>/modules/host/epic.json    the epic record this space holds, when it holds one
 *     .kehikot/spaces/<id>/modules/host/state.json   its tracker state from before, read only
 *     .kehikot/spaces/<id>/spaces/<id>/…
 *
 * A project is on the tree once Root's `space.json` is there (`treeSwitched`); it is written LAST by the
 * migration (`server/projects/treeMigration.ts`), so until then the project reads the old layout and a
 * crash part-way leaves it there. Nothing here ever writes the old `.kehikot/host/`.
 *
 * ## The tree is the folders
 *
 * A space exists because its folder does; its parent is the folder it is in; its name, marks and its
 * children's order are in its own `space.json`. A child folder its parent's `order` does not name comes
 * last (by name); an id in `order` with no folder is skipped, so a torn or hand-edited state still reads.
 * A move is one folder rename (`writeTree` with `moved`), logged in Root's `moves.json`; a rename edits
 * one `space.json`; a folder is never renamed for a name.
 *
 * ## Epic records stay whole
 *
 * What a person wrote for an epic (its title, its listed parts with their refs, its steps, its lede) is
 * one document the epic writers edit in place, keeping the person's formatting (`withMember` in
 * `holdings.ts`). It moves as one file, `epic.json`, into the folder of the space that HOLDS the epic
 * (`src/shared/spaceHeld.ts`), and goes wherever that space goes. A part's entry stays in its epic's
 * record while modules still file by epic and part; the part's own folder is where modules keep what
 * they file for it.
 *
 * `writeTree` is called only by `editSpaces` (through `spaces.ts`'s writer) and by the migration.
 */

/** The host's record file in every space folder. */
export const SPACE_FILE = 'space.json'
/** The epic record a space holds, beside its `space.json`. */
export const EPIC_FILE = 'epic.json'
/** The tracker state from before, beside it (read only; nothing writes it any more). */
export const STATE_FILE = 'state.json'

/** `.kehikot/modules/host`: Root's host folder in the tree. */
export function treeHostDir(root: string): string {
  return join(root, KEHIKOT_DIR, TREE_MODULES, HOST_FOLDER)
}

/** Whether a project's `.kehikot/` mirrors the tree: Root's `space.json` is there. */
export function treeSwitched(root: string | null | undefined): boolean {
  if (!root) return false
  try {
    return statSync(join(treeHostDir(root), SPACE_FILE)).isFile()
  } catch {
    return false
  }
}

/** A space's folder by its path of ids, under a base `.kehikot` (or a staging copy of one): the protocol's one rule. */
export const spaceFolderIn = (base: string, ids: readonly string[]): string => spaceDirUnder(base, ids)

/** The host's folder inside a space's folder. */
export const hostIn = (folder: string): string => join(folder, TREE_MODULES, HOST_FOLDER)

const isDir = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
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

/** Root's record of a base: when the project moved (`migrated`) and its top-level order. */
export function rootRecord(base: string): { migrated: string; order: string[] } {
  const raw = readJson(join(base, TREE_MODULES, HOST_FOLDER, SPACE_FILE))
  return {
    migrated: typeof raw?.migrated === 'string' ? raw.migrated : '',
    order: Array.isArray(raw?.order) ? (raw!.order as unknown[]).filter((one): one is string => typeof one === 'string') : [],
  }
}

/**
 * The whole tree as the folders keep it, every node (deleted ones too), with stamps and marks: what
 * `spaces.json` held in the old layout. Bounded by `LIMITS.SPACES` and `LIMITS.SPACE_DEPTH`. Never throws.
 */
export function readTreeFolders(base: string): HeldNode[] {
  /* The protocol's one walk of the folders, Root included; each space's record says its name, marks and children's order. */
  const found = spaceFoldersUnder(base, [])
  const nodes = new Map<string, HeldNode & { order: unknown }>()
  const childrenOf = new Map<string, string[]>()
  for (const one of found) {
    const key = one.ids.join('/')
    const raw = readJson(join(hostIn(one.dir), SPACE_FILE)) ?? {}
    const id = one.ids.at(-1) ?? ''
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : id
    const held = heldOf(raw.held)
    const deleted = typeof raw.deleted === 'number' && Number.isFinite(raw.deleted) && raw.deleted > 0 ? Math.floor(raw.deleted) : undefined
    nodes.set(key, { id, name, ...(held ? { held } : {}), ...(deleted ? { deleted } : {}), children: [], order: raw.order })
    if (one.ids.length) {
      const parent = one.ids.slice(0, -1).join('/')
      childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), key])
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

const sameHeld = (a: Held, b: Held): boolean => a.epic === b.epic && (a.part ?? null) === (b.part ?? null)
const positional = (id: string, parent: Held | null): Held => (!parent ? { epic: id } : parent.part === undefined ? { epic: parent.epic, part: id } : { epic: parent.epic, part: parent.part })

/**
 * The path of the space holding an epic as its own, a stamped one first (as `ownerOf` in `spaces.ts`), or
 * null. Deleted spaces count: a deleted space still holds what it held.
 */
export function epicOwnerPath(tree: readonly HeldNode[], epic: string): string[] | null {
  let found: { path: string[]; stamped: boolean } | null = null
  const walk = (nodes: readonly HeldNode[], parent: Held | null, above: string[]): void => {
    for (const node of nodes) {
      const key = node.held ?? positional(node.id, parent)
      const owns = !node.held?.inside && (!parent || !sameHeld(parent, key))
      const path = [...above, node.id]
      if (owns && key.part === undefined && key.epic === epic && (!found || (node.held && !found.stamped))) found = { path, stamped: !!node.held }
      walk(node.children, key, path)
    }
  }
  walk(tree, null, [])
  return (found as { path: string[] } | null)?.path ?? null
}

/** Every epic a tree's spaces hold as their own whose folder has its record, slug → folder. */
export function epicFolders(root: string): Map<string, string> {
  const base = join(root, KEHIKOT_DIR)
  const out = new Map<string, string>()
  const walk = (nodes: readonly HeldNode[], parent: Held | null, above: string[]): void => {
    for (const node of nodes) {
      const key = node.held ?? positional(node.id, parent)
      const owns = !node.held?.inside && (!parent || !sameHeld(parent, key))
      const path = [...above, node.id]
      if (owns && key.part === undefined) {
        const folder = hostIn(spaceFolderIn(base, path))
        /* A stamped owner wins over a copy an older layout left (as `ownerOf`). */
        if ((!out.has(key.epic) || node.held) && existsSync(join(folder, EPIC_FILE))) out.set(key.epic, folder)
      }
      walk(node.children, key, path)
    }
  }
  walk(readTreeFolders(base), null, [])
  return out
}

/** Write a text beside and rename it into place. */
export function writeAtomic(path: string, text: string): void {
  const beside = `${path}.tmp-${process.pid}`
  try {
    writeFileSync(beside, text, 'utf8')
    renameSync(beside, path)
  } catch (error) {
    try {
      unlinkSync(beside)
    } catch {
      /* Never made. */
    }
    throw error
  }
}

/** A space's record as it should read: what was there (keys this host does not know kept), with these said. */
function recordText(path: string, said: Record<string, unknown>, drop: readonly string[]): string {
  const was = readJson(path) ?? {}
  const next: Record<string, unknown> = { ...was, version: 1, ...said }
  for (const key of drop) if (said[key] === undefined) delete next[key]
  for (const [key, value] of Object.entries(said)) if (value === undefined) delete next[key]
  return `${JSON.stringify(next, null, 2)}\n`
}

const readText = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Write a record only when it changed. */
function writeRecord(path: string, said: Record<string, unknown>, drop: readonly string[] = []): void {
  const text = recordText(path, said, drop)
  if (readText(path) !== text) writeAtomic(path, text)
}

/** How long the longest folder of a tree would be, relative to `.kehikot/`. */
export function longestPath(tree: readonly HeldNode[]): number {
  let most = 0
  const walk = (nodes: readonly HeldNode[], at: number): void => {
    for (const node of nodes) {
      const here = at + TREE_SPACES.length + node.id.length + 2
      most = Math.max(most, here + `/${TREE_MODULES}/${HOST_FOLDER}/${SPACE_FILE}`.length)
      walk(node.children, here)
    }
  }
  walk(tree, 0)
  return most
}

/** The sentence a create or a move past the path budget is refused with. */
export const PATH_BUDGET_SAID = `That would make a folder in ${KEHIKOT_DIR}/ longer than ${LIMITS.SPACE_PATH} characters, more than some computers can open. Use shorter names or fewer levels.`

export interface TreeWrite {
  /** A space moved to another parent: its folder is renamed first, and the move logged. */
  moved?: { from: readonly string[]; to: readonly string[] }
  /** A space deleted for good: its folder, and everything modules filed in it, is removed after. */
  removed?: readonly string[]
  /** When the project moved, kept in Root's record. */
  migrated?: string
}

/** Root's moves log, oldest first, from Root's host folder (`treeHostDir`). */
export function readMovesLog(hostDir: string): KehikotMove[] {
  return readKehikotMoves(readJson(join(hostDir, `${MOVES_FILE}.json`)))
}

function writeMovesLog(hostDir: string, moves: readonly KehikotMove[]): void {
  const kept = moves.slice(-LIMITS.KEHIKOT_MOVES)
  writeAtomic(join(hostDir, `${MOVES_FILE}.json`), `${JSON.stringify(kehikotMovesSchema.parse({ version: 1, moves: kept }), null, 2)}\n`)
}

/** Every folder the tree writer touched, for the content watcher to take as its own (`ContentWatch.noted`). */
export type Touched = (file: string) => void

/**
 * Make the folders say this tree (`kept`, deleted nodes included): THE writer of the tree in a project on
 * the tree, called by `spaces.ts`'s writer and nothing else. A move is a folder rename first (the target
 * must not be there), logged as begun in Root's `moves.json` and marked done once the folder is at its
 * new path and gone from the old; then every space's record is made to say its name, marks and order,
 * written only where it changed; a space new to the tree gets its folder made beside and renamed into
 * place. A space removed for good has its folder removed last. Throws a sentence on a failure, and
 * refuses a tree whose longest folder passes the path budget before touching anything.
 */
export function writeTree(root: string, kept: readonly HeldNode[], options: TreeWrite = {}, touched: Touched = () => {}): void {
  writeTreeAt(join(root, KEHIKOT_DIR), kept, options, touched)
}

/**
 * `writeTree` under a base folder, `.kehikot` or a staging copy of it (the migration builds there). With
 * `rootFile: false` Root's record is not written: the migration writes it last, as the switch.
 */
export function writeTreeAt(base: string, kept: readonly HeldNode[], options: TreeWrite & { rootFile?: boolean } = {}, touched: Touched = () => {}): void {
  if (longestPath(kept) > LIMITS.SPACE_PATH) throw new Error(PATH_BUDGET_SAID)
  const hostDir = join(base, TREE_MODULES, HOST_FOLDER)
  makeDir(hostDir)

  let logged: KehikotMove | null = null
  if (options.moved) {
    const from = spaceFolderIn(base, options.moved.from)
    const to = spaceFolderIn(base, options.moved.to)
    if (!isDir(from)) throw new Error(`The folder of ${options.moved.from.join('/')} is not in ${KEHIKOT_DIR}/, so it was not moved.`)
    if (existsSync(to)) throw new Error(`${options.moved.to.join('/')} already has a folder in ${KEHIKOT_DIR}/, so nothing was moved.`)
    const parent = spaceFolderIn(base, options.moved.to.slice(0, -1))
    if (options.moved.to.length > 1 && !isDir(parent)) throw new Error(`The space ${options.moved.to.slice(0, -1).join('/')} has no folder, so nothing was moved.`)
    logged = { at: new Date().toISOString(), from: [...options.moved.from], to: [...options.moved.to], done: false }
    writeMovesLog(hostDir, [...readMovesLog(hostDir), logged])
    makeDir(join(parent, TREE_SPACES))
    renameSync(from, to)
    touched(to)
  }

  const visit = (nodes: readonly HeldNode[], above: string[]): void => {
    for (const node of nodes) {
      const path = [...above, node.id]
      const folder = spaceFolderIn(base, path)
      const said = { name: node.name, order: node.children.map((one) => one.id), held: node.held ? { ...node.held } : undefined, deleted: node.deleted ?? undefined }
      if (!isDir(folder)) {
        /* New: made beside, then renamed in, so no reader finds a space folder without its record. */
        const beside = join(spaceFolderIn(base, above), TREE_SPACES, `.${node.id}.new-${process.pid}`)
        rmSync(beside, { recursive: true, force: true })
        makeDir(hostIn(beside))
        writeFileSync(join(hostIn(beside), SPACE_FILE), recordText(join(hostIn(beside), SPACE_FILE), said, ['held', 'deleted']), 'utf8')
        renameSync(beside, folder)
      } else {
        makeDir(hostIn(folder))
        writeRecord(join(hostIn(folder), SPACE_FILE), said, ['held', 'deleted'])
      }
      touched(join(hostIn(folder), SPACE_FILE))
      visit(node.children, path)
    }
  }
  visit(kept, [])

  if (options.rootFile !== false) {
    const rootFile = join(hostDir, SPACE_FILE)
    const migrated = options.migrated ?? (rootRecord(base).migrated || new Date().toISOString().slice(0, 10))
    writeRecord(rootFile, { migrated, order: kept.map((one) => one.id) })
    touched(rootFile)
  }

  if (options.removed?.length) {
    const gone = spaceFolderIn(base, options.removed)
    if (gone.startsWith(join(base, TREE_SPACES)) && isDir(gone)) rmSync(gone, { recursive: true, force: true })
  }

  if (logged) {
    const there = isDir(spaceFolderIn(base, logged.to)) && !existsSync(spaceFolderIn(base, logged.from))
    if (there) writeMovesLog(hostDir, readMovesLog(hostDir).map((one) => (one.at === logged!.at && one.from.join('/') === logged!.from.join('/') ? { ...one, done: true } : one)))
  }
}

/**
 * After an epic's own writer changed what spaces it makes (a part added through `set_parts`, an epic made through
 * `create_epic`, a title), the folders are made to say it at once, so every space shown has its folder for modules to
 * write in. Set by `spaces.ts` (its one writer); the epic writers in `holdings.ts` call `syncTree`.
 */
export const treeSync: { after?: (root: string) => void } = {}

/** Bring the folders level with the epic records, in a project on the tree; nothing otherwise. Never throws. */
export function syncTree(root: string): void {
  if (!treeSwitched(root)) return
  try {
    treeSync.after?.(root)
  } catch {
    /* The next edit of the tree writes it; nothing an epic writer said is lost. */
  }
}

/** Where an epic's record is in a project on the tree, or null when no space holds it with one. */
export function treeEpicFile(root: string, slug: string): string | null {
  const folder = epicFolders(root).get(slug)
  return folder ? join(folder, EPIC_FILE) : null
}

/** Where an epic's tracker state from before is in a project on the tree, or null. */
export function treeStateFile(root: string, slug: string): string | null {
  const folder = epicFolders(root).get(slug)
  return folder ? join(folder, STATE_FILE) : null
}

/**
 * Where a NEW epic's record goes in a project on the tree: the folder of the space that holds that epic
 * (one whose record went, made again), else a new top-level space folder named by the slug, made beside
 * and renamed in, added last to Root's order. Throws a sentence when a top-level folder of that id is
 * there and holds something else.
 */
export function placeTreeEpic(root: string, slug: string, title: string): string {
  const base = join(root, KEHIKOT_DIR)
  const tree = readTreeFolders(base)
  const owner = epicOwnerPath(tree, slug)
  if (owner) return join(hostIn(spaceFolderIn(base, owner)), EPIC_FILE)
  const folder = spaceFolderIn(base, [slug])
  if (existsSync(folder)) throw new Error(`The top level already has a space ${slug} that holds something else.`)
  const beside = join(base, TREE_SPACES, `.${slug}.new-${process.pid}`)
  rmSync(beside, { recursive: true, force: true })
  makeDir(hostIn(beside))
  writeFileSync(join(hostIn(beside), SPACE_FILE), `${JSON.stringify({ version: 1, name: title, order: [] }, null, 2)}\n`, 'utf8')
  renameSync(beside, folder)
  const rootFile = join(treeHostDir(root), SPACE_FILE)
  const record = rootRecord(base)
  writeRecord(rootFile, { migrated: record.migrated, order: [...record.order.filter((one) => one !== slug), slug] })
  return join(hostIn(folder), EPIC_FILE)
}

/** What a space's folder and those under it hold per module (files), the host's own left out: what a permanent delete removes. */
export function filedUnder(root: string, path: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  const count = (dir: string): number => {
    let n = 0
    try {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name)
        const found = lstatSync(full)
        n += found.isDirectory() ? count(full) : found.isFile() ? 1 : 0
      }
    } catch {
      /* Gone between the listing and the look. */
    }
    return n
  }
  /* The protocol's one walk of a subtree's folders. */
  for (const space of spaceFoldersUnder(join(root, KEHIKOT_DIR), [...path])) {
    let names: string[] = []
    try {
      names = readdirSync(join(space.dir, TREE_MODULES))
    } catch {
      /* No modules here. */
    }
    for (const name of names) {
      if (name === HOST_FOLDER) continue
      const files = count(join(space.dir, TREE_MODULES, name))
      if (files) out.set(name, (out.get(name) ?? 0) + files)
    }
  }
  return out
}

/**
 * Make a folder under a project's `.kehikot` (or a staging copy of it) the one way the host makes folders in a
 * project (`makeUnderRoot`): never the project's own folder, never in a ghost. Throws when it cannot.
 */
export function makeDir(dir: string): void {
  const at = dir.indexOf(`${sep}${KEHIKOT_DIR}`)
  const root = at > 0 ? dir.slice(0, at) : null
  if (!root || !makeUnderRoot(root, dir)) throw new Error(`${dir} could not be made: its project folder is not there to write in.`)
}

/**
 * Every folder one module keeps in a project, as they are on disk: its flat `.kehikot/<m>/` from before the tree, and
 * its `modules/<m>/` in every space of the tree, Root included (the protocol's one walk). What uninstall removes,
 * what `projects.mine` asks about. Throws for an id that is no module's.
 */
export function moduleFolders(projectPath: string, moduleId: string, has: (dir: string) => boolean = existsSync): string[] {
  const flat = moduleDir(projectPath, moduleId)
  const folder = moduleFolder(moduleId)
  const out = flat && has(flat) ? [flat] : []
  for (const space of spaceFoldersUnder(join(projectPath, KEHIKOT_DIR), [])) {
    const dir = join(space.dir, TREE_MODULES, folder)
    if (has(dir)) out.push(dir)
  }
  return out
}
