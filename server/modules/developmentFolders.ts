import type { Database } from 'bun:sqlite'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'

import { readBundleInfo } from 'kehikot-module-protocol/bundle'

import { isUnder } from './moduleBuilds.ts'
import type { Official } from './official.ts'
import { splitRemote } from '../trackers/sources.ts'

/**
 * "Kehikko development": where the official modules run from — Kehikot's releases, or the person's
 * own folders — and the one path that moves a module from one to the other. The words and the
 * shapes are `src/shared/development.ts`.
 *
 * ## The rule
 *
 * Every official module has a place it should run from (`wantsOf`): its development folder when
 * development is on, it has one, and the person has not said "use the release for this one";
 * otherwise its release, `installed/<id>/`. Only official modules that are registered on this
 * computer are ever moved; a module on no list is the person's own business and is never offered.
 *
 * ## Moving a module (`moveOne`)
 *
 *  1. To its release: a release copy is put at `installed/<id>/` when none is there (the install
 *     path: the ready-built bundle, or git when the release has none). To a folder: the folder must
 *     still be there and still be this module's.
 *  2. The registration is pointed at the new folder and the module is started from it (`move`,
 *     the server's: the old one stopped first, as a restart stops it). It must answer.
 *  3. If it does not, the old registration goes back word for word, the old one is started again
 *     when it was running, and the sentence says so.
 *
 * A person's folder is only ever READ here: its `package.json`, its git config, whether `run.sh`
 * is there. Nothing in it is written, moved or removed. Kehikot stops using it, and the summary
 * says which folders it no longer uses, for the person to remove when they want.
 *
 * ## A module set to keep running
 *
 * Kehikot never stops a module whose registration says `keep` (it holds live work), so a move that
 * needs it stopped cannot happen under it. That is not a failure and not forever: the move is
 * DEFERRED (`later`: the summary names the module and says so, and its row in Settings › Development
 * says "Moves at its next restart"), and it happens by itself the next time the module restarts for
 * any reason — an app restart, an update, Restart (`beforeStart`, called by the host just before it
 * starts a module). A person who does not want to wait presses "Move now" (`now`), which restarts
 * the module through the same path as "Restart anyway" and moves it; the page warns first.
 * What was deferred is never stored: it is a `keep` registration that runs from somewhere other
 * than where it should, which a restart of the host finds again by itself.
 *
 * ## Where it is kept
 *
 * Machine-level, in the frame database's `settings` table (`development`): the switch, each
 * module's development folder, and "use the release for this one". Never in a project.
 *
 * ## The first start on a machine
 *
 * No setting yet: every official module registered from a folder outside `installed/` has that
 * folder as its development folder, and development starts ON when there is any — so nothing moves
 * under the person — with one Inbox line saying why and how to turn it off. With none, it is off.
 */

const KEY = 'development'

/** What is kept. */
export interface DevStore {
  on: boolean
  folders: Record<string, { dir: string; release?: true; always?: true }>
  /** The folder each module's registration named when it was last read: a folder is learned from a registration only when that changes. */
  seen?: Record<string, string>
  /** Folders Kehikot stopped using when a module moved to its release, until the person clears them (`unusedFolders.ts`). */
  freed?: string[]
}

export function readDevelopment(db: Database): DevStore | null {
  try {
    const row = db.query<{ value: string }, [string]>('select value from settings where key = ?').get(KEY)
    if (!row) return null
    const stored = JSON.parse(row.value) as unknown
    if (typeof stored !== 'object' || stored === null || typeof (stored as { on?: unknown }).on !== 'boolean') return null
    const raw = (stored as { folders?: unknown }).folders
    const folders: DevStore['folders'] = {}
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, one] of Object.entries(raw as Record<string, unknown>)) {
        const dir = (one as { dir?: unknown } | null)?.dir
        if (typeof dir === 'string' && isAbsolute(dir)) folders[id] = { dir, ...((one as { release?: unknown }).release === true ? { release: true as const } : (one as { always?: unknown }).always === true ? { always: true as const } : {}) }
      }
    }
    const rawSeen = (stored as { seen?: unknown }).seen
    const seen: Record<string, string> = {}
    if (rawSeen && typeof rawSeen === 'object' && !Array.isArray(rawSeen)) for (const [id, dir] of Object.entries(rawSeen as Record<string, unknown>)) if (typeof dir === 'string') seen[id] = dir
    const rawFreed = (stored as { freed?: unknown }).freed
    const freed = Array.isArray(rawFreed) ? rawFreed.filter((dir): dir is string => typeof dir === 'string' && isAbsolute(dir)) : []
    return { on: (stored as { on: boolean }).on, folders, seen, ...(freed.length ? { freed } : {}) }
  } catch {
    return null
  }
}

export function writeDevelopment(db: Database, store: DevStore): void {
  db.exec('create table if not exists settings (key text primary key, value text not null)')
  db.query('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(KEY, JSON.stringify(store))
}

/** One registration, as much as this reads. */
export interface Registered {
  id: string
  dir?: string
  /** The registration says to keep it running: Kehikot does not stop it. */
  keep?: boolean
}

/** `later`: not moved because it is set to keep running and runs now; it moves at its next restart. */
export type Moved = { ok: true } | { ok: false; why: string; restored: boolean; later?: true }

export interface DevelopmentDeps {
  db: Database
  official(): readonly Official[]
  /** `installsDir()`. */
  installsRoot: string
  registrations(): Promise<Registered[]>
  nameOf?(id: string): string | null
  /** Put a release copy of the entry at `installed/<id>/`, when none is there. */
  copy(entry: Official): Promise<{ ok: true } | { ok: false; why: string }>
  /**
   * Point the registration at `dir` and start the module from there; put the old one back when it does not answer.
   * A module set to keep running that is running is not stopped (`later`), unless `now`: a person pressed "Move now".
   */
  move(id: string, dir: string, how?: { now?: boolean }): Promise<Moved>
  /** Point the registration at `dir` and nothing else: the host is about to start the module, and starts it from there. */
  point?(id: string, dir: string): Promise<{ ok: true } | { ok: false; why: string }>
  /** One line in every project's Inbox, by the host. */
  tell(message: string): void
  /** Something a page reads changed. */
  changed?(): void
  /** The home folder: to say paths as `~/…` and to look for checkouts under. */
  home?: string | null
  log?(line: string): void
}

/** Two spellings of one folder. */
export function same(a: string, b: string): boolean {
  const real = (path: string) => {
    try {
      return realpathSync(path)
    } catch {
      return resolve(path)
    }
  }
  return real(a) === real(b)
}

/** The repository a folder's git config names as `origin`, `owner/repo`, lower case; null when there is none to read. Read, never run. */
function originOf(dir: string): string | null {
  try {
    const config = readFileSync(join(dir, '.git', 'config'), 'utf8')
    const block = /\[remote "origin"\]([^[]*)/.exec(config)?.[1] ?? ''
    const url = /^\s*url\s*=\s*(.+)$/m.exec(block)?.[1]?.trim()
    const found = url ? splitRemote(url) : null
    return found ? found.repo.toLowerCase() : null
  } catch {
    return null
  }
}

/** The name in a folder's `package.json`, or null. */
function packageName(dir: string): string | null {
  try {
    const name = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: unknown }).name
    return typeof name === 'string' ? name : null
  } catch {
    return null
  }
}

/**
 * Why `dir` cannot be this module's development folder, or null when it can: a full path to a
 * folder with a `run.sh`, not one of Kehikot's own copies, and this module's — its git `origin` is
 * the entry's repository, or its `package.json` is named as the repository is.
 */
export function folderRefused(entry: Pick<Official, 'name' | 'repo'>, dir: string, installsRoot: string): string | null {
  if (!isAbsolute(dir)) return `${dir} is not a full path.`
  try {
    if (!statSync(dir).isDirectory()) return `${dir} is not a folder.`
  } catch {
    return `${dir} is not there.`
  }
  if (isUnder(dir, installsRoot)) return `${dir} is one of Kehikot’s own copies, not your folder.`
  if (!existsSync(join(dir, 'run.sh'))) return `${dir} has no run.sh, so it is not a module Kehikot can start.`
  const repo = entry.repo.toLowerCase()
  const ofRepo = originOf(dir) === repo || packageName(dir)?.toLowerCase() === basename(repo)
  return ofRepo ? null : `${dir} is not a copy of ${entry.repo}, so it is not ${entry.name}.`
}

/** The release a copy is: its bundle's version, or its `package.json` version; null when neither says. */
export function releaseOf(dir: string): string | null {
  const info = readBundleInfo(dir)
  if (info) return info.version
  try {
    const version = (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version?: unknown }).version
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}

/** How many folders a look for checkouts reads in one parent, at most. */
const LOOK_LIMIT = 400

/**
 * Folders under `~/Projects` (and `~/projects`) that look like a checkout of each entry: named as
 * its repository is, there or one folder down (`~/Projects/kehikko-modules/kehikko-notes`), and
 * passing `folderRefused`. Only offered; never taken without a press.
 */
export function lookForCheckouts(home: string, entries: readonly Pick<Official, 'id' | 'name' | 'repo'>[], installsRoot: string): Map<string, string> {
  const found = new Map<string, string>()
  const wanted = new Map(entries.map((entry) => [basename(entry.repo).toLowerCase(), entry]))
  const seen = new Set<string>()
  const list = (dir: string): string[] => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((one) => one.isDirectory() && !one.name.startsWith('.'))
        .slice(0, LOOK_LIMIT)
        .map((one) => one.name)
    } catch {
      return []
    }
  }
  const consider = (dir: string, name: string) => {
    const entry = wanted.get(name.toLowerCase())
    if (!entry || found.has(entry.id)) return
    if (folderRefused(entry, dir, installsRoot) === null) found.set(entry.id, dir)
  }
  let parents: string[] = []
  try {
    parents = readdirSync(home).filter((name) => /^projects$/i.test(name))
  } catch {
    return found
  }
  for (const parent of parents) {
    const root = join(home, parent)
    let real: string
    try {
      real = realpathSync(root)
    } catch {
      continue
    }
    if (seen.has(real)) continue
    seen.add(real)
    for (const name of list(root)) {
      const dir = join(root, name)
      consider(dir, name)
      if (!wanted.has(name.toLowerCase())) for (const inner of list(dir)) consider(join(dir, inner), inner)
    }
  }
  return found
}
