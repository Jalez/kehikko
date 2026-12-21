import {
  HOLDINGS_FILE, HOST_FOLDER, LEGACY_HOST_FOLDER, LIMITS, MODULE_FOLDER, PLAN_FILE, SPACE_ID,
  TREE_MODULES, TREE_SPACES,
} from 'kehikot-module-protocol'
import { flatKept, key, smallOf } from './treeReading.ts'
import { type Answer, type Flat, type ProjectRead, type StoredSpace } from './treeReading.ts'
import { EPIC_FILE, SPACE_FILE } from './treeRecords.ts'

/**
 * THE tree of spaces of each project, in memory, kept up to date on every change and read by every reader (#611).
 *
 * The tree used to be read off the disk on every ask, synchronously: every `space.json`, every epic record, every
 * module's `parts.json` and `steps.json` in every space. A listing of the epics asked for it once per epic, the
 * orchestrator's view once per line, and a project with a few hundred spaces held the loop 15 s at a time. Two
 * stopgaps (a walk kept 500 ms, a memo per synchronous reading) are replaced by this.
 *
 * ## What is kept
 *
 * Per project, every space folder of the tree (the protocol's walk: `spaces/<id>/…` under `.kehikot/`, Root
 * included), each with the text of its `space.json` and its `epic.json`, and every module folder in it with what its
 * `parts.json` and `steps.json` say. The `.kehikot` files stay the truth (portable, tracked by git, edited by hand):
 * nothing here is written anywhere, and nothing is copied to a database.
 *
 * ## How it stays true
 *
 * - **Loaded once, asynchronously.** On the first ask (`load`; the server loads every known project at start), with
 *   `fs/promises` and a bounded number of reads at once, never on the loop. Concurrent first asks share one load.
 * - **This host's writes patch it in place** (`wrote`, `moved`, `removed`), from the text the writer has in hand:
 *   seen at once, with no read.
 * - **Everything else is heard** (`kehikotEvents.ts`, the same watch the content watcher hears): an event names one
 *   file, and that one file is read again (asynchronously); a folder that came or went is read again under it. An
 *   event that names nothing, or a storm of them (a branch switch, a pull), reads the whole project again, and
 *   readers keep the version they had until the new one is ready.
 * - **Every change counts** (`version`), and every derived view is kept per version (`derive`): the tree, the epic
 *   listing, what every module holds and plans. One computation per version, however many readers ask.
 *
 * ## A project that is not loaded
 *
 * A reader asking about a project that is not loaded (a test's scratch project, a project asked about before its
 * load finished) gets the same answer from a snapshot read there and then, kept for that one computation only
 * (`derive` pins it): every nested read of the computation reads the same snapshot, so a listing is one read of the
 * tree, never one per epic. With `autoLoad` (the server) that ask also starts the project's load.
 */

/** What a snapshot holds: every space folder by its key, and the flat files. */
export interface Held {
  spaces: Map<string, StoredSpace>
  flat: Flat
}

/** A whole read of a project (`readProject`), as a snapshot holds it. */
export const heldOf = (read: ProjectRead): Held => ({ spaces: new Map(read.spaces.map((one) => [key(one.ids), one])), flat: read.flat })

/** One project's tree, as kept (or read for one computation). */
export class Snapshot {
  version = 0
  readonly memo = new Map<string, { version: number; value: unknown }>()
  #held: Held | null
  #read: (() => Held) | null
  constructor(
    readonly root: string,
    /** The project folder, resolved: what a module's file must stay inside. */
    readonly real: string,
    /** What it holds, or how to read it on first use (a computation that never looks at the project reads nothing). */
    held: Held | (() => Held),
    /** Kept by the store (true), or read for one computation (false). */
    readonly kept: boolean,
  ) {
    this.#held = typeof held === 'function' ? null : held
    this.#read = typeof held === 'function' ? held : null
  }

  #now(): Held {
    if (!this.#held) {
      this.#held = this.#read!()
      this.#read = null
    }
    return this.#held
  }

  get spaces(): Map<string, StoredSpace> {
    return this.#now().spaces
  }

  /** The flat files at the top of `.kehikot/` (`Flat`). */
  get flat(): Flat {
    return this.#now().flat
  }

  set held(next: Held) {
    this.#held = next
    this.#read = null
  }

  /** Whether the project is on the tree: Root's `space.json` is there. */
  get switched(): boolean {
    return this.spaces.get('')?.record != null
  }
}

/* ---------- where a path is ---------- */

/** What a path under `.kehikot/` is to the store: a kept file of a space, a space folder (or a folder in one), or neither. */
export type Place =
  | { kind: 'file'; ids: string[]; module: string; file: string }
  | { kind: 'space'; ids: string[] }
  | { kind: 'other' }
  | { kind: 'unread' }
  | { kind: 'ignored' }

const KEPT_MODULE_FILES = new Set([`${HOLDINGS_FILE}.json`, `${PLAN_FILE}.json`])
const KEPT_HOST_FILES = new Set([SPACE_FILE, EPIC_FILE])

/*
 * Besides the tree's folders, the store keeps the flat files (`Flat`): a module folder's `parts.json` and `steps.json`
 * at the top of `.kehikot/`, the Journeys record (`.kehikot/journeys/journeys.json`) and the links file. The host's
 * other files (`spaces.json`, epics and state of the layout before the tree, in any of the host's folders) are not
 * kept, but a change to any of them moves the version too (`other`), so a view reading them is made again.
 *
 * Everything else under `.kehikot/` is no input of any derived view and moves nothing (`unread`): the tracker reading,
 * rewritten whole on every refresh, and a module's own files (a paper's chapters, notes, history, a module's state).
 * Each such write used to make every view again (the epic listing, the tree, the holdings, the refs) for every reader
 * after it: on a project of ~400 spaces whose modules write every few seconds, all of the time (#611).
 */
/** The host's folders: today's, the one before protocol 2.2.0, and the one before the rename. Read whole. */
const HOST_FOLDERS = new Set([HOST_FOLDER, LEGACY_HOST_FOLDER, 'roadmap'])
/**
 * The host's own files that are no input of a derived view: the tracker reading, its shelf folder of shards
 * (`server/trackers/shelf.ts`) and the single file it was before. Any path naming one of them, at any depth.
 */
export const READING_SHELF = 'tracker-reading'
const UNREAD_HOST_FILES = new Set([READING_SHELF, `${READING_SHELF}.json`])

/** Whether a module's own folder is one a derived view reads nothing of but its kept files. */
const modulesOwn = (folder: string): boolean => MODULE_FOLDER.test(folder) && !HOST_FOLDERS.has(folder)

/** Where a path relative to `.kehikot/` is. A dot-file, a temporary file or an editor's leaving is ignored: its rename follows. */
export function placeOf(rel: string): Place {
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  const leaf = parts.at(-1) ?? ''
  if (!parts.length || parts.some((one) => one.startsWith('.')) || leaf.endsWith('~') || /\.tmp(-|$)|\.swp$|\.\d+\.tmp$/.test(leaf)) return { kind: 'ignored' }
  if (parts.some((one) => UNREAD_HOST_FILES.has(one))) return { kind: 'unread' }
  /* A file in a module's folder at the top (the folder itself, made or removed, still counts). */
  if (parts.length > 1 && parts[0] !== TREE_SPACES && parts[0] !== TREE_MODULES && modulesOwn(parts[0]!)) {
    return flatKept(parts.join('/')) ? { kind: 'other' } : { kind: 'unread' }
  }
  const ids: string[] = []
  let at = 0
  while (parts[at] === TREE_SPACES) {
    const id = parts[at + 1]
    if (id === undefined) return { kind: 'space', ids }
    if (!SPACE_ID.test(id) || ids.length >= LIMITS.SPACE_DEPTH) return { kind: 'other' }
    ids.push(id)
    at += 2
  }
  if (at === parts.length) return ids.length ? { kind: 'space', ids } : { kind: 'other' }
  if (parts[at] !== TREE_MODULES) return { kind: 'other' }
  const module = parts[at + 1]
  const file = parts[at + 2]
  if (module === undefined || file === undefined) return { kind: 'space', ids }
  /* In a module's folder of a space (or Root), a module's file other than the two kept is nobody's input; the host's are. */
  const unkept: Place = modulesOwn(module) ? { kind: 'unread' } : { kind: 'other' }
  if (parts.length !== at + 3) return unkept
  if (module === HOST_FOLDER ? KEPT_HOST_FILES.has(file) : MODULE_FOLDER.test(module) && KEPT_MODULE_FILES.has(file)) return { kind: 'file', ids, module, file }
  return unkept
}

/* ---------- changes, applied to a snapshot's spaces ---------- */

export type Change = (spaces: Map<string, StoredSpace>, flat: Flat) => void

/** A flat file now says this (`undefined` or null: there is none). */
export function flatChange(rel: string, said: Answer | undefined): Change {
  return (_spaces, flat) => {
    if (said == null) flat.delete(rel)
    else flat.set(rel, said)
  }
}

export function spaceIn(spaces: Map<string, StoredSpace>, ids: readonly string[]): StoredSpace {
  /* A file written in a space means its folder, and every folder above it, is there. */
  for (let n = 0; n <= ids.length; n += 1) {
    const k = key(ids.slice(0, n))
    if (!spaces.has(k)) spaces.set(k, { ids: ids.slice(0, n), record: null, epic: null, modules: new Map() })
  }
  return spaces.get(key(ids))!
}

/** A kept file now says this: a host file's text, a module file's text or what reading it found (null: none). */
export function fileChange(place: Extract<Place, { kind: 'file' }>, said: Answer): Change {
  return (spaces) => {
    if (said === null && !spaces.has(key(place.ids))) return
    const space = spaceIn(spaces, place.ids)
    if (place.module === HOST_FOLDER) {
      const text = typeof said === 'string' ? said : null
      if (place.file === SPACE_FILE) space.record = text
      else space.epic = text
      return
    }
    const was = space.modules.get(place.module) ?? { parts: null, steps: null }
    const value = typeof said === 'string' ? (said.length <= LIMITS.HOLDINGS_BYTES ? smallOf(said) : null) : said && typeof said === 'object' && !Array.isArray(said) ? said : null
    space.modules.set(place.module, place.file === `${HOLDINGS_FILE}.json` ? { ...was, parts: value } : { ...was, steps: value })
  }
}

export function underKey(k: string, ids: readonly string[]): boolean {
  const top = key(ids)
  return top === '' ? true : k === top || k.startsWith(`${top}/`)
}

export function subtreeChange(ids: readonly string[], found: readonly StoredSpace[]): Change {
  return (spaces) => {
    for (const k of [...spaces.keys()]) if (underKey(k, ids)) spaces.delete(k)
    for (const one of found) spaces.set(key(one.ids), one)
  }
}

export function moveChange(from: readonly string[], to: readonly string[]): Change {
  return (spaces) => {
    const moving = [...spaces.values()].filter((one) => underKey(key(one.ids), from))
    if (!moving.length) return
    for (const one of moving) spaces.delete(key(one.ids))
    for (const k of [...spaces.keys()]) if (underKey(k, to)) spaces.delete(k)
    for (const one of moving) {
      const ids = [...to, ...one.ids.slice(from.length)]
      spaces.set(key(ids), { ...one, ids })
    }
  }
}
