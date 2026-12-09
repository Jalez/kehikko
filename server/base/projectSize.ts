import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { KEHIKOT_DIR } from 'kehikot-module-protocol'

/**
 * How big a project's `.kehikot/` is, for a performance recording: bytes and files under each top-level folder
 * (module ids, `spaces`, `modules`, `host`), how many spaces and epics it holds, and how big the tracker reading is.
 * Read asynchronously, after the recording's window, so it is not in the profile. Names nothing below the top
 * level: no space's folder, no file's name.
 */

export interface ProjectSize {
  files: number
  bytes: number
  /** Top-level folder of `.kehikot/` → its files and bytes. */
  byFolder: Record<string, { files: number; bytes: number }>
  /** Folders holding a space's own record (`modules/host/space.json`), Root included. */
  spaces: number
  /** Epic records: `epic.json` in a space, or a file in the old `host/epics/`. */
  epics: number
  /** The tracker reading's files (`tracker-reading*`), wherever the host keeps them. */
  trackerBytes: number
  trackerFiles: number
  /** True when the walk stopped at `MOST_ENTRIES`. */
  cut: boolean
}

/** A walk stops after this many entries: a size, not an inventory. */
export const MOST_ENTRIES = 300_000

export async function projectSize(root: string): Promise<ProjectSize | null> {
  const base = join(root, KEHIKOT_DIR)
  const size: ProjectSize = { files: 0, bytes: 0, byFolder: {}, spaces: 0, epics: 0, trackerBytes: 0, trackerFiles: 0, cut: false }
  let entries = 0
  try {
    await readdir(base)
  } catch {
    return null
  }
  /* Iterative, so a deep tree is no deep stack. `trail` is the folder names below `.kehikot/`, never reported. */
  const queue: string[][] = [[]]
  while (queue.length) {
    const trail = queue.pop()!
    const dir = join(base, ...trail)
    let listed: import('node:fs').Dirent[]
    try {
      listed = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of listed) {
      if (++entries > MOST_ENTRIES) {
        size.cut = true
        return size
      }
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        queue.push([...trail, entry.name])
        continue
      }
      if (!entry.isFile()) continue
      const top = trail[0] ?? '(top level)'
      let bytes = 0
      try {
        bytes = (await stat(join(dir, entry.name))).size
      } catch {
        continue
      }
      size.files++
      size.bytes += bytes
      const folder = (size.byFolder[top] ??= { files: 0, bytes: 0 })
      folder.files++
      folder.bytes += bytes
      const inHost = trail.at(-1) === 'host' && trail.at(-2) === 'modules'
      if (inHost && entry.name === 'space.json') size.spaces++
      if ((inHost && entry.name === 'epic.json') || (trail.length === 2 && trail[0] === 'host' && trail[1] === 'epics' && entry.name.endsWith('.json'))) size.epics++
      if (entry.name.startsWith('tracker-reading')) {
        size.trackerBytes += bytes
        size.trackerFiles++
      }
    }
  }
  return size
}
