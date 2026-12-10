import { existsSync, watch } from 'node:fs'
import { join } from 'node:path'

import { KEHIKOT_DIR } from 'kehikot-module-protocol'

/**
 * One watch of a project's `.kehikot/` shared by everything that listens to it.
 *
 * The content watcher (`server/projects/content.ts`) tells pages and modules what moved; the store of the tree of
 * spaces (`spaceStore.ts`) patches what it holds. Both hear the same folder, so both hear it through here: one
 * recursive `fs.watch` per project however many listen, closed when the last one stops. A watch that fails
 * (`error`) is closed and every listener is told (`lost`), so each can say what it no longer hears.
 */

/** What a listener is told: a path relative to `.kehikot/` that moved, or null when the event named none. */
export interface Hearing {
  heard: (name: string | null) => void
  lost?: () => void
}

/** How a folder is watched. The default is `fs.watch`, recursive; tests give their own. */
export interface FolderWatcher {
  close(): void
}

export const folderWatch: { start: (dir: string, heard: (name: string | null) => void, failed: () => void) => FolderWatcher } = {
  start: (dir, heard, failed) => {
    /* Not persistent: a watch never keeps a process alive by itself (a script that reads a project, then ends). */
    const watcher = watch(dir, { recursive: true, persistent: false }, (_event, name) => heard(typeof name === 'string' ? name : null))
    watcher.on('error', failed)
    return watcher
  },
}

interface Shared {
  watcher: FolderWatcher
  listeners: Set<Hearing>
}

const shared = new Map<string, Shared>()

/* Told of every event of every watched project while a performance recording runs (`perfRecorder.ts`); null otherwise. */
let tap: ((name: string | null) => void) | null = null

/** Have `heard` told every event heard on any project's `.kehikot/`; null: nobody. One at a time: the recorder. */
export function tapKehikot(heard: ((name: string | null) => void) | null): void {
  tap = heard
}

/** Whether a recording is told the events now: false whenever none runs. */
export const tapping = (): boolean => tap !== null

/**
 * Listen to a project's `.kehikot/`: returns how to stop, or null when it has no `.kehikot/` to watch (or the watch
 * could not start). Never throws.
 */
export function hearKehikot(root: string, listener: Hearing): (() => void) | null {
  let held = shared.get(root)
  if (!held) {
    const dir = join(root, KEHIKOT_DIR)
    if (!existsSync(dir)) return null
    try {
      const listeners = new Set<Hearing>()
      const watcher = folderWatch.start(
        dir,
        (name) => {
          tap?.(name)
          for (const one of [...listeners]) one.heard(name)
        },
        () => fail(root),
      )
      held = { watcher, listeners }
      shared.set(root, held)
    } catch {
      return null
    }
  }
  const mine = held
  mine.listeners.add(listener)
  return () => {
    mine.listeners.delete(listener)
    if (mine.listeners.size || shared.get(root) !== mine) return
    shared.delete(root)
    close(mine)
  }
}

/** Whether a project's `.kehikot/` is being watched now. For tests and for saying so. */
export function heardRoots(): string[] {
  return [...shared.keys()]
}

function fail(root: string): void {
  const held = shared.get(root)
  if (!held) return
  shared.delete(root)
  close(held)
  for (const one of [...held.listeners]) one.lost?.()
}

function close(held: Shared): void {
  try {
    held.watcher.close()
  } catch {
    /* Already closed. */
  }
}
