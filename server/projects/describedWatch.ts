import { statSync, type Stats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

import { KEHIKOT_DIR } from 'kehikot-module-protocol'

import { askOriginAgain, onSettingsWritten, settingsFile } from '../git/baseBranch.ts'
import { folderWatch, hearKehikot } from '../base/kehikotEvents.ts'
import { placeOf } from '../base/spaceStore.ts'

/*
 * What `described` (`projects.ts`) read of the disk, kept until the folder says it changed (#611, #625). Every project
 * lookup describes the project — its path, its place, its notices, each Inbox entry, every parent the orchestrator watch
 * looks at — and each description read the folder synchronously: a stat, a listing (the ghost check), a walk up for
 * `.git`, the `.gitignore`, a realpath, the settings. On the person's machine that was a third of the time frozen, in
 * stalls of one to two seconds every ten.
 *
 * So a description is kept per project folder and dropped when what it read may have changed: the store's watch of the
 * project's `.kehikot/` hears a file a description reads (`hearKehikot`, the one recursive watch the store and the
 * content watcher share: the settings, the tree; not a module's own files), a watch of the folder hears a file or folder
 * at its top made, removed or renamed (`.git`, `.gitignore`, `.kehikot`), its parent's watch hears the folder itself
 * removed, renamed or made again, the store's version of the project moves (a space made or removed: `epics`), or a
 * writer changes what it read (`forgetDescribed`: the `.gitignore`, the base branch). A folder whose parent cannot be
 * watched is described on every ask.
 *
 * The watches are opened BEFORE the folder is read (`watched`, then the read), so a change made while it is read is
 * seen by the read or heard by a watch; and since a watch listens only a moment after it is opened, what the read found
 * is compared with the disk once it does (`LISTENING_MS`). They stay open while the folder is there: a drop forgets what was read, never
 * the watches. They were closed on each drop and opened again on the next ask, and each open was a moment in which the
 * folder was not heard, and in which every other watch of the process heard nothing either (`folderWatch` in
 * `kehikotEvents.ts`). They are closed when the folder is no longer there (its parent says so), when its project is
 * removed, and when one fails; the folder is watched again on its next ask.
 */

/** What is kept of one folder: what was read and what it was read for (null once dropped), and how to stop watching. */
export interface Held<T> {
  key: string | null
  value: T | null
  close: () => void
}

/**
 * How long after a folder's watches open they are taken to be listening. `fs.watch` gives no sign of it (`folderWatch`):
 * on a Mac the stream starts on another thread a moment later, a few milliseconds with the watches a host holds. What
 * the read found is compared with the disk once this long after, so a change made before the watches listened is not
 * kept unheard; one made after is heard.
 */
export const LISTENING_MS = 250

/** The files and folders a description reads at a folder's top and in its settings, as one stamp: changed, it differs. */
function stampPaths(path: string): string[] {
  const settings = settingsFile(path)
  return [path, join(path, '.gitignore'), join(path, KEHIKOT_DIR), ...(settings ? [dirname(settings), settings] : [])]
}

const said = (one: Stats | null | undefined): string => (one ? `${one.ino}:${one.mtimeMs}:${one.size}` : '-')

/** What the stamp is now, read without holding the loop. */
const stampLater = (path: string): Promise<string> => Promise.all(stampPaths(path).map((one) => stat(one).then(said, () => '-'))).then((all) => all.join('|'))

/** What the stamp is now, read at once: once per folder, as its watches open, beside the description's own read. */
const stampNow = (path: string): string => stampPaths(path).map((one) => said(statSync(one, { throwIfNoEntry: false }))).join('|')

/** What the store's watch hears that no description reads: a module's own files, the tracker reading, a temporary file. */
const UNDESCRIBED = new Set(['unread', 'ignored'])

const every = new Set<DescribedWatch<unknown>>()

/**
 * Close every folder's watches. For tests (`test/setup.ts`, after each): a test's folders are removed with it, often
 * with their parent, so no watch hears them go, and a whole run's would pile up into hundreds of watches on folders
 * that are gone, the range in which a Mac's watches hear nothing (`folderWatch`).
 */
export function unwatchEveryFolder(): void {
  for (const one of every) one.unwatchAll()
}

/** Told a watched folder is no longer where it was (its parent heard it go, or its watch failed): a project moved or removed. */
const goneListeners = new Set<(path: string) => void>()

/** Be told each time a folder any description watches is no longer where it was: the moment to follow a moved project
 * (`followProjects`), not a clock. Call what comes back to stop. */
export function whenFolderGone(listen: (path: string) => void): () => void {
  goneListeners.add(listen)
  return () => void goneListeners.delete(listen)
}

export class DescribedWatch<T> {
  readonly #held = new Map<string, Held<T>>()

  constructor() {
    onSettingsWritten((root) => this.forget(root))
    every.add(this as DescribedWatch<unknown>)
  }

  /** Stop watching every folder. */
  unwatchAll(): void {
    for (const path of [...this.#held.keys()]) this.unwatch(path)
  }

  /** What is kept of a folder, without watching it. */
  of(path: string): Held<T> | undefined {
    return this.#held.get(path)
  }

  /** What was read of a folder, forgotten: it is read again on its next ask. Its watches stay. */
  forget(path: string): void {
    const held = this.#held.get(path)
    if (held) Object.assign(held, { key: null, value: null })
  }

  /** Every folder's, forgotten. */
  forgetAll(): void {
    for (const path of this.#held.keys()) this.forget(path)
  }

  /** Stop watching a folder (see above). */
  unwatch(path: string): void {
    const held = this.#held.get(path)
    if (!held) return
    this.#held.delete(path)
    held.close()
  }

  /** A folder's watches (see above), opened on its first ask and kept: null when its parent cannot be watched. */
  watched(path: string): Held<T> | null {
    const known = this.#held.get(path)
    if (known) return known
    const closes: (() => void)[] = []
    const drop = () => this.forget(path)
    const gone = () => {
      if (this.#held.get(path) !== held) return
      this.unwatch(path)
      for (const listen of [...goneListeners]) listen(path)
    }
    const watchOf = (dir: string, heard: (name: string | null) => void): boolean => {
      try {
        const watcher = folderWatch.start(dir, heard, gone, false)
        closes.push(() => watcher.close())
        return true
      } catch {
        return false
      }
    }
    /* The store's watch, once the folder has a `.kehikot/`: made after the first ask, it is heard at the top. */
    let store: (() => void) | null = null
    const hearStore = () => {
      store ??= hearKehikot(path, {
        heard: (rel) => (rel === null || !UNDESCRIBED.has(placeOf(rel).kind)) && drop(),
        lost: () => {
          store = null
          drop()
        },
      })
    }
    /* A watch of a folder says nothing when the folder itself is removed or renamed: its parent's does (and names it
       for many a change inside it too). A folder no longer there has nothing to watch, and one made again was not
       watched: either way its watches are closed, and opened again on its next ask. */
    const name = basename(path)
    let watching = false
    const parentHeard = (changed: string | null) => {
      if (changed !== null && changed !== name) return
      drop()
      stat(path).then(() => watching || gone(), gone)
    }
    if (!watchOf(dirname(path), parentHeard)) return null
    /* A folder made at the top may be a clone: origin's default branch is asked again, without holding the loop. */
    watching = watchOf(path, (changed) => {
      drop()
      if (changed === null || changed === KEHIKOT_DIR) hearStore()
      void askOriginAgain(path).then((moved) => moved && drop())
    })
    hearStore()
    /* Opened: the read comes next. What it reads is stamped now and compared once the watches listen (`LISTENING_MS`). */
    const opened = stampNow(path)
    const listening = setTimeout(() => {
      void stampLater(path).then((now) => now !== opened && this.#held.get(path) === held && drop())
    }, LISTENING_MS)
    listening.unref?.()
    const held: Held<T> = {
      key: null,
      value: null,
      close: () => {
        clearTimeout(listening)
        for (const close of closes) close()
        store?.()
        store = null
      },
    }
    this.#held.set(path, held)
    return held
  }
}
