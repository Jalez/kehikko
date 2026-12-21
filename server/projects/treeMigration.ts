import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { HOST_FOLDER, KEHIKOT_DIR, TREE_MODULES, TREE_SPACES } from 'kehikot-module-protocol'

import { epicFileSlugs, epicsDir, hostPath, hostRoot, migrateHostData, stateDir } from '../base/hostData.ts'
import {
  EPIC_FILE, SPACE_FILE, STATE_FILE, epicOwnerPath, hostIn, makeDir, readTreeFolders, spaceFolderIn,
  treeHostDir, treeSwitched, writeAtomic, writeTreeAt,
} from '../base/hostTree.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { kehikotInGit } from '../base/projectIdentity.ts'
import { isReadOnlyRoot, projectRootExists } from '../base/projectRoot.ts'
import { MOVES_BACKUP, SPACES_BACKUP, SPACES_FILE, keptTree, migrateSpaces } from './spaces.ts'
import { readSpaces } from './spacesFile.ts'
import { hashes, readBackFailure } from './treeReadBack.ts'

/**
 * A project's own data moved into the tree (protocol 2.136.0, `TREE_MODULES`): once per project, at start and
 * whenever a project is added, after `migrateHostData` and `migrateSpaces`.
 *
 *  1. The whole tree is built in `.kehikot/.tree-staging-<stamp>/` from the old one as this host reads it
 *     (`keptTree`: `spaces.json` with the epics, their stamps and marks): a folder per space with its
 *     `space.json`, Root's included (its top-level order, like every space's order of its children); each
 *     epic's record and old tracker state, byte for byte, in the folder of the space that holds it; every other
 *     file of `.kehikot/host/` (the project's files) in `modules/host/`.
 *  2. Read back (`treeReadBack.ts`): the staged tree is the same tree (ids, names, order at every level, stamps,
 *     marks) and every copied file has the bytes it had. Anything else and nothing moves; the refusal names the
 *     level or space that differs, or the copied file.
 *  3. `spaces/` and `modules/host/` are renamed into `.kehikot/` (Root's staged `space.json` held back),
 *     `migrated.json` (when, and a hash of every old file) is written, and Root's `space.json` — the one that
 *     read back — renamed in LAST: that file is the switch (`treeSwitched`), so a
 *     crash part-way leaves the project reading the old layout, and the next run starts again (what a
 *     crashed run left is put aside as `.kehikot/.tree-abandoned-<stamp>/`, never removed).
 *  0. Not moved by itself: a `.kehikot` git tracks (opening a project never changes what git tracks). It is read
 *     flat, as before, and the Inbox offers the move (`treeOffer.ts`); one press does this same move and leaves
 *     it as uncommitted changes for the person to commit. A `.kehikot` with no host data yet is put on the tree
 *     empty, so a new project is born there.
 *  4. `.kehikot/host/` is kept as it was and never written again. Module folders are not touched: each
 *     module moves its own (`adoptRootFolder` / `copyIntoTree` in the protocol's `/serve`).
 *
 * After the switch every run compares `.kehikot/host/` with the hashes: an older Kehikot (another computer,
 * a clone) that changed it is said once in the Inbox (`treeNotices.tell`), and nothing is merged.
 */

/** The record of a move, in Root's host folder. */
export const MIGRATED_FILE = 'migrated.json'

/**
 * What of `.kehikot/host/` is not carried as a project file: the epics and state go to their spaces, the tree is the
 * folders, the backups stay. Root's own `space.json` and `migrated.json` are what the move writes there, never a copy.
 */
const NOT_CARRIED = new Set(['epics', 'state', SPACES_FILE, SPACES_BACKUP, MOVES_BACKUP, SPACE_FILE, MIGRATED_FILE])

/** Files of the old folder a host rewrites on its own (a cache: the tracker reading, as one file or its shelf): changes there are no news. */
const NOT_WATCHED = { has: (rel: string) => rel === 'tracker-reading.json' || rel.startsWith('tracker-reading/') }

/** Who is told of an older Kehikot's changes after a project moved. Set by the server. */
export const treeNotices: {
  tell?: (root: string, sentence: string) => void
  /** Whether a project waits for its move (`treeWait`) may have changed: the server says its Inbox line again (`treeOffer.ts`). */
  waits?: (root: string) => void
} = {}

/* What a start met before anybody listened (the projects are settled before the Inbox exists), by project and kind:
   said once the server listens (`hearTreeNotices`), instead of moving every project a second time to say it. */
const unheard = new Map<string, () => void>()

/** Listen to what the moves say, and hear now what the start's moves met before anybody listened. */
export function hearTreeNotices(listen: { tell: NonNullable<typeof treeNotices.tell>; waits: NonNullable<typeof treeNotices.waits> }): void {
  treeNotices.tell = listen.tell
  treeNotices.waits = listen.waits
  const held = [...unheard.values()]
  unheard.clear()
  for (const replay of held) replay()
}

export interface TreeMigrated {
  outcome: 'moved' | 'already' | 'skipped' | 'refused'
  why?: string
  /** After the switch: the old files an older Kehikot changed since, relative to `.kehikot/host`. */
  olderChanged?: string[]
  /** Not moved because git tracks the `.kehikot`: the person is offered the move (`treeOffer.ts`). */
  tracked?: true
}

/** Why a project is still flat and waits for the person's word to move: git tracks its `.kehikot`, or its last move was refused (and why). */
export type TreeWait = { kind: 'tracked' } | { kind: 'refused'; why: string }

/* The last refusal of each project's move, this run: a refused move is tried again at every start, so it is known again then. */
const refusals = new Map<string, string>()

/**
 * Whether a project waits for the person's word to move, and why, or null: the ONE answer to "this project waits for
 * its move", read by its Inbox line (`treeOffer.ts`) and the door's `move_to_tree`.
 */
export function treeWait(root: string): TreeWait | null {
  if (treeSwitched(root) || !existsSync(join(root, KEHIKOT_DIR)) || !projectRootExists(root) || isReadOnlyRoot(root)) return null
  const why = refusals.get(root)
  if (why !== undefined) return { kind: 'refused', why }
  return kehikotInGit(root) ? { kind: 'tracked' } : null
}

/** The project's Inbox line may have changed: said now, or once the server listens. */
function sayWait(root: string): void {
  if (treeNotices.waits) treeNotices.waits(root)
  else unheard.set(`waits ${root}`, () => treeNotices.waits?.(root))
}

/** What a move met, kept as what the project waits for: a refusal (said when its reason is new), or none (said when one is cleared, and on a move). */
function noteOutcome(root: string, out: TreeMigrated): void {
  const was = refusals.get(root)
  if (out.outcome === 'refused') {
    refusals.set(root, out.why ?? 'it did not read back as it was')
    if (was !== refusals.get(root)) sayWait(root)
    return
  }
  refusals.delete(root)
  /* A move clears a line a run before this one raised; one known here is cleared when it goes. */
  if (out.outcome === 'moved' || was !== undefined) sayWait(root)
}

/** Projects already said to stay flat for a committed `.kehikot`, once per start. */
const committedSaid = new Set<string>()

function copyTree(from: string, to: string): void {
  const found = lstatSync(from, { throwIfNoEntry: false })
  if (found?.isDirectory()) {
    makeDir(to)
    for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name))
  } else if (found?.isFile()) {
    copyFileSync(from, to)
  }
}

const readJson = (path: string): Record<string, unknown> | null => {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The files of `.kehikot/host/` an older Kehikot changed since the move, against `migrated.json`; `[]` for none. */
export function olderHostChanges(root: string): string[] {
  const record = readJson(join(treeHostDir(root), MIGRATED_FILE))
  const was = record?.files && typeof record.files === 'object' ? (record.files as Record<string, string>) : null
  if (!was) return []
  const old = join(root, KEHIKOT_DIR, HOST_FOLDER)
  const skip = (rel: string) => NOT_WATCHED.has(rel)
  const now = hashes(old, skip)
  const changed = new Set<string>()
  for (const [rel, hash] of Object.entries(now)) if (was[rel] !== hash) changed.add(rel)
  for (const rel of Object.keys(was)) if (!skip(rel) && !(rel in now)) changed.add(rel)
  return [...changed].sort()
}

/** The sentence the Inbox says for an older Kehikot's changes. */
export function olderChangedSaid(files: readonly string[]): string {
  const shown = files.slice(0, 5).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '')
  return `An older Kehikot changed ${KEHIKOT_DIR}/${HOST_FOLDER}/ after this project's data moved to the tree of spaces (${shown}). Those changes are not shown here; the old files are kept as they are.`
}

/** Say an older Kehikot's changes once per set of changes (`told` in `migrated.json`). */
function tellOlderChanges(root: string, files: readonly string[]): void {
  if (!files.length) return
  if (!treeNotices.tell) {
    unheard.set(`tell ${root}`, () => tellOlderChanges(root, files))
    return
  }
  const path = join(treeHostDir(root), MIGRATED_FILE)
  const record = readJson(path)
  if (!record) return
  const told = createHash('sha1').update(files.join('\n')).digest('hex')
  if (record.told === told) return
  writeAtomic(path, `${JSON.stringify({ ...record, told }, null, 2)}\n`)
  treeNotices.tell?.(root, olderChangedSaid(files))
}

/**
 * The move asked for now (`move_to_tree`, the person's Move it): the same steps as at start and when a project is
 * added — the host folder brought to `.kehikot/host/` (`migrateHostData`), `spaces.json` made if there is none
 * (`migrateSpaces`), then `migrateTree` — so a project those steps had not reached moves too (#612).
 */
export function moveTreeNow(root: string, log: (line: string) => void, how: 'auto' | 'asked'): TreeMigrated {
  migrateHostData(root, log)
  migrateSpaces(root, log)
  return migrateTree(root, log, undefined, undefined, how)
}

/**
 * Move one project's own data into the tree: see the essay at the top. Idempotent; never deletes an old
 * file; never throws. `today` and `stamp` are parameters for tests. What it met is what the project waits for
 * (`treeWait`): a refused move raises the project's Inbox line with the reason, a later move clears it.
 */
export function migrateTree(
  root: string,
  log: (line: string) => void = (line) => console.warn(line),
  today: string = new Date().toISOString().slice(0, 10),
  stamp: string = String(Date.now()),
  /** `asked`: the person's press on the project's Inbox line (`treeOffer.ts`); the move then goes ahead even where git tracks the `.kehikot`. */
  how: 'auto' | 'asked' = 'auto',
): TreeMigrated {
  const out = moveTree(root, log, today, stamp, how)
  noteOutcome(root, out)
  return out
}

function moveTree(root: string, log: (line: string) => void, today: string, stamp: string, how: 'auto' | 'asked'): TreeMigrated {
  try {
    const source = migrationSource(root, log, how)
    if ('outcome' in source) return source
    const { base, old } = source
    /* A spaces.json that will not read is no tree to move: said as that, not as an epic no space holds (#612). */
    const spaces = readSpaces(root)
    if (spaces.state === 'unreadable') {
      return { outcome: 'refused', why: `${relative(root, hostPath(root, SPACES_FILE) ?? SPACES_FILE)} will not read (${spaces.why}), so which space holds each epic is not known; fix that file, or move it aside to have the tree made again from the epic files, then ask again` }
    }

    /* 1. Staging. */
    const kept = keptTree(root)
    const staging = join(base, `.tree-staging-${stamp}`)
    rmSync(staging, { recursive: true, force: true })
    /* The whole tree, Root's record with its top-level order included: read back like every other level, and the switch. */
    writeTreeAt(staging, kept, { migrated: today })
    const copied: [string, string][] = []
    for (const slug of epicFileSlugs(root) ?? []) {
      const owner = epicOwnerPath(kept, slug)
      if (!owner) {
        rmSync(staging, { recursive: true, force: true })
        return { outcome: 'refused', why: `no space holds the epic ${slug}` }
      }
      const folder = hostIn(spaceFolderIn(staging, owner))
      copied.push([join(epicsDir(root), `${slug}.json`), join(folder, EPIC_FILE)])
      const state = join(stateDir(root), `${slug}.json`)
      if (existsSync(state)) copied.push([state, join(folder, STATE_FILE)])
    }
    const host = join(staging, TREE_MODULES, HOST_FOLDER)
    let names: string[] = []
    try {
      names = readdirSync(old)
    } catch {
      /* No host folder yet: nothing to carry. */
    }
    for (const name of names) if (!NOT_CARRIED.has(name)) copied.push([join(old, name), join(host, name)])
    for (const [from, to] of copied) {
      makeDir(join(to, '..'))
      copyTree(from, to)
    }

    /* 2. Read back. */
    const failed = readBackFailure(kept, readTreeFolders(staging), copied, base)
    if (failed) {
      rmSync(staging, { recursive: true, force: true })
      log(`kehikko: the data of ${root} did not read back from the tree as it was (${failed}), so it stays where it was`)
      return { outcome: 'refused', why: failed }
    }

    /* 3. Into place: what a crashed run left goes aside first, then the switch last. */
    for (const leftover of [join(base, TREE_SPACES), join(base, TREE_MODULES, HOST_FOLDER)]) {
      if (!existsSync(leftover)) continue
      const aside = join(base, `.tree-abandoned-${stamp}`, relative(base, leftover))
      makeDir(join(aside, '..'))
      renameSync(leftover, aside)
      log(`kehikko: put aside ${leftover} a move to the tree left unfinished, as ${aside}`)
    }
    if (existsSync(join(staging, TREE_SPACES))) renameSync(join(staging, TREE_SPACES), join(base, TREE_SPACES))
    makeDir(join(base, TREE_MODULES))
    /* Root's record that read back is held out of the folder renamed in, to be renamed in last: the switch. */
    const switchFile = join(staging, SPACE_FILE)
    renameSync(join(host, SPACE_FILE), switchFile)
    renameSync(host, treeHostDir(root))
    const files = existsSync(join(base, HOST_FOLDER)) ? hashes(join(base, HOST_FOLDER), (rel) => NOT_WATCHED.has(rel)) : {}
    writeFileSync(join(treeHostDir(root), MIGRATED_FILE), `${JSON.stringify({ version: 1, at: new Date().toISOString(), from: `${KEHIKOT_DIR}/${HOST_FOLDER}`, files }, null, 2)}\n`)
    renameSync(switchFile, join(treeHostDir(root), SPACE_FILE))
    /* Whole folders were renamed into place: the store of the tree reads the project again on its next ask. */
    spaceStore.forget(root)
    rmSync(staging, { recursive: true, force: true })
    log(`kehikko: moved the data of ${root} to the tree of spaces (${kept.length} top-level space${kept.length === 1 ? '' : 's'}); ${KEHIKOT_DIR}/${HOST_FOLDER} is kept as it was`)
    return { outcome: 'moved' }
  } catch (error) {
    log(`kehikko: could not move the data of ${root} to the tree: ${(error as Error).message}`)
    return { outcome: 'refused', why: (error as Error).message }
  }
}

function migrationSource(root: string, log: (line: string) => void, how: 'auto' | 'asked'): TreeMigrated | { base: string; old: string } {
  if (!projectRootExists(root) || isReadOnlyRoot(root)) return { outcome: 'skipped' }
  const base = join(root, KEHIKOT_DIR)
  if (treeSwitched(root)) {
    const olderChanged = olderHostChanges(root)
    tellOlderChanges(root, olderChanged)
    return { outcome: 'already', olderChanged }
  }
  /* A folder with no `.kehikot` is not given one here. One with no host data yet is born on the tree. */
  if (!existsSync(base)) return { outcome: 'skipped' }
  const old = hostRoot(root)
  /* A committed `.kehikot` is not moved: that would change what git tracks in every worktree and clone at once, and
     opening a project never changes what git tracks. It keeps the flat layout until the person moves it in git. */
  if (how === 'auto' && kehikotInGit(root)) {
    if (!committedSaid.has(root)) {
      committedSaid.add(root)
      log(`kehikko: the data of ${root} stays in the layout from before the tree of spaces, because git tracks its ${KEHIKOT_DIR}`)
    }
    sayWait(root)
    return { outcome: 'skipped', why: `git tracks its ${KEHIKOT_DIR}`, tracked: true }
  }
  if (old !== join(base, HOST_FOLDER) && existsSync(old)) {
    return { outcome: 'skipped', why: `its host data is still in ${relative(root, old)}, the folder from before protocol 2.2.0, which could not be renamed to ${KEHIKOT_DIR}/${HOST_FOLDER}; rename it, then ask again` }
  }
  return { base, old }
}
