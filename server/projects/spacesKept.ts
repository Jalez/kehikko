import { copyFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { KEHIKOT_DIR, type SpaceSection } from 'kehikot-module-protocol'

import { epicsDir, hostPath } from '../base/hostData.ts'
import { rootRecord, treeSwitched } from '../base/hostTree.ts'
import { makeUnderRoot } from '../base/projectRoot.ts'
import { readSpaces, SPACES_FILE } from './spacesFile.ts'

/**
 * What the tree's writer (`spaces.ts`) keeps beside the tree: the copy made before the first move across the top two
 * levels, and Root's sections (protocol 2.157.0), which are Root's record and no node's. Leaves: neither writes the tree.
 */

/** Where `spaces.json` and the epic files are copied before the first move across the top two levels. */
export const MOVES_BACKUP = 'spaces-before-moves'

/**
 * Before the first move across the top two levels: `spaces.json` and every epic file copied into
 * `MOVES_BACKUP`, once. Never moves or deletes one. False when the copy could not be made.
 */
export function backupBeforeMoves(root: string): boolean {
  /* On the tree a move is a folder rename, logged in `moves.json`, and the old files are kept as they were: nothing to copy. */
  if (treeSwitched(root)) return true
  const backup = hostPath(root, MOVES_BACKUP)
  if (!backup) return false
  if (existsSync(backup)) return true
  try {
    if (!makeUnderRoot(root, backup)) return false
    const spaces = hostPath(root, SPACES_FILE)
    if (spaces && existsSync(spaces)) copyFileSync(spaces, join(backup, SPACES_FILE))
    let files: string[] = []
    try {
      files = readdirSync(epicsDir(root)).filter((file) => file.endsWith('.json'))
    } catch {
      /* No epics folder: nothing more to copy. */
    }
    for (const file of files) copyFileSync(join(epicsDir(root), file), join(backup, file))
    return true
  } catch {
    return false
  }
}

/** Protocol 2.157.0: Root's sections, as the file says them (`[]` for none, no project or a file that will not read). Never throws. */
export function rootSections(root: string | null | undefined): SpaceSection[] {
  if (!root) return []
  try {
    /* On the tree, Root's record from the store, not the whole tree copied out of it. */
    if (treeSwitched(root)) return rootRecord(join(root, KEHIKOT_DIR)).sections
    const read = readSpaces(root)
    return read.state === 'read' ? (read.file.sections ?? []).map((one) => ({ ...one })) : []
  } catch {
    return []
  }
}
