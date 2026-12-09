import { realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'

import {
  HOLDINGS_FILE,
  HOST_FOLDER,
  KEHIKOT_DIR,
  LEGACY_HOST_FOLDER,
  LIMITS,
  MODULE_FOLDER,
  PLAN_FILE,
  SPACE_ID,
  TREE_MODULES,
  TREE_SPACES,
  moduleFolder,
  partDocument,
  planIn,
  spaceDirUnder,
  spaceOwnIn,
  type PartHoldings,
} from 'kehikot-module-protocol'
import type { SpaceHoldings, SpacePlan } from 'kehikot-module-protocol/serve'

import type { HeldNode } from '../../src/shared/spaceHeld.ts'
import { hearKehikot } from './kehikotEvents.ts'
import { key, readLater, readNow, readUnder, realOf, smallOf, storeReads, type Answer, type Ask, type StoredSpace } from './treeReading.ts'
import { EPIC_FILE, SPACE_FILE, epicPaths, recordOf, treeOfRecords } from './treeRecords.ts'

export { storeReads, type StoredModule, type StoredSpace } from './treeReading.ts'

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

/** One project's tree, as kept (or read for one computation). */
export class Snapshot {
  version = 0
  readonly memo = new Map<string, { version: number; value: unknown }>()
  #spaces: Map<string, StoredSpace> | null
  #read: (() => Map<string, StoredSpace>) | null
  constructor(
    readonly root: string,
    /** The project folder, resolved: what a module's file must stay inside. */
    readonly real: string,
    /** What it holds, or how to read it on first use (a computation that never looks at the tree reads nothing). */
    spaces: Map<string, StoredSpace> | (() => Map<string, StoredSpace>),
    /** Kept by the store (true), or read for one computation (false). */
    readonly kept: boolean,
  ) {
    this.#spaces = typeof spaces === 'function' ? null : spaces
    this.#read = typeof spaces === 'function' ? spaces : null
  }

  get spaces(): Map<string, StoredSpace> {
    if (!this.#spaces) {
      this.#spaces = this.#read!()
      this.#read = null
    }
    return this.#spaces
  }

  set spaces(next: Map<string, StoredSpace>) {
    this.#spaces = next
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
 * What a view derived per version (`derive`) reads besides what the store keeps: a module folder's `parts.json` and
 * `steps.json` at the top of `.kehikot/` (`readHoldings`, `readPlans`), the Journeys record
 * (`.kehikot/journeys/journeys.json`, `readJourneys`), and the host's own files (`spaces.json`, `space-links.json`,
 * epics and state, in any of the host's folders). A change to any of those moves the version, so a view reading them
 * is made again.
 *
 * Everything else under `.kehikot/` is no input of any derived view and moves nothing (`unread`): the tracker reading,
 * rewritten whole on every refresh, and a module's own files (a paper's chapters, notes, history, a module's state).
 * Each such write used to make every view again (the epic listing, the tree, the holdings, the refs) for every reader
 * after it: on a project of ~400 spaces whose modules write every few seconds, all of the time (#611).
 */
const READ_MODULE_FILES = new Set([`${HOLDINGS_FILE}.json`, `${PLAN_FILE}.json`])
const JOURNEYS_FOLDER = 'journeys'
const JOURNEYS_RECORD = 'journeys.json'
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

/** Whether a path in a module's folder at the top of `.kehikot/` (`rest`, under the folder) is read by a derived view. */
function flatModuleRead(folder: string, rest: readonly string[]): boolean {
  if (rest.length !== 1) return false
  return READ_MODULE_FILES.has(rest[0]!) || (folder === JOURNEYS_FOLDER && rest[0] === JOURNEYS_RECORD)
}

/** Where a path relative to `.kehikot/` is. A dot-file, a temporary file or an editor's leaving is ignored: its rename follows. */
export function placeOf(rel: string): Place {
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  const leaf = parts.at(-1) ?? ''
  if (!parts.length || parts.some((one) => one.startsWith('.')) || leaf.endsWith('~') || /\.tmp(-|$)|\.swp$|\.\d+\.tmp$/.test(leaf)) return { kind: 'ignored' }
  if (parts.some((one) => UNREAD_HOST_FILES.has(one))) return { kind: 'unread' }
  /* A file in a module's folder at the top (the folder itself, made or removed, still counts). */
  if (parts.length > 1 && parts[0] !== TREE_SPACES && parts[0] !== TREE_MODULES && modulesOwn(parts[0]!)) {
    return flatModuleRead(parts[0]!, parts.slice(1)) ? { kind: 'other' } : { kind: 'unread' }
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

type Change = (spaces: Map<string, StoredSpace>) => void

function spaceIn(spaces: Map<string, StoredSpace>, ids: readonly string[]): StoredSpace {
  /* A file written in a space means its folder, and every folder above it, is there. */
  for (let n = 0; n <= ids.length; n += 1) {
    const k = key(ids.slice(0, n))
    if (!spaces.has(k)) spaces.set(k, { ids: ids.slice(0, n), record: null, epic: null, modules: new Map() })
  }
  return spaces.get(key(ids))!
}

/** A kept file now says this: a host file's text, a module file's text or what reading it found (null: none). */
function fileChange(place: Extract<Place, { kind: 'file' }>, said: Answer): Change {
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

/** What of a walk-ordered list is of the space at `from` or a space under it, in the same order. */
function under<T extends { ids: readonly string[] }>(all: readonly T[], from: readonly string[]): T[] {
  return all.filter((one) => one.ids.length >= from.length && from.every((id, at) => one.ids[at] === id))
}

function underKey(k: string, ids: readonly string[]): boolean {
  const top = key(ids)
  return top === '' ? true : k === top || k.startsWith(`${top}/`)
}

function subtreeChange(ids: readonly string[], found: readonly StoredSpace[]): Change {
  return (spaces) => {
    for (const k of [...spaces.keys()]) if (underKey(k, ids)) spaces.delete(k)
    for (const one of found) spaces.set(key(one.ids), one)
  }
}

function moveChange(from: readonly string[], to: readonly string[]): Change {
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

/* ---------- what is derived, per version ---------- */

/** The space folders in the protocol's walk order (depth first, by name), bounded by `LIMITS.SPACES` as the walk is. */
function found(snap: Snapshot): StoredSpace[] {
  const children = new Map<string, StoredSpace[]>()
  for (const one of snap.spaces.values()) {
    if (!one.ids.length) continue
    const parent = key(one.ids.slice(0, -1))
    const list = children.get(parent)
    if (list) list.push(one)
    else children.set(parent, [one])
  }
  const top = snap.spaces.get('')
  if (!top) return []
  const out: StoredSpace[] = [top]
  const walk = (k: string): void => {
    const list = (children.get(k) ?? []).sort((a, b) => (a.ids.at(-1)! < b.ids.at(-1)! ? -1 : 1))
    for (const one of list) {
      if (out.length > LIMITS.SPACES) continue
      out.push(one)
      walk(key(one.ids))
    }
  }
  walk('')
  return out
}

/** The module folders of one space as the protocol's walk takes them: by name, at most `LIMITS.HOLDINGS_MODULES`. */
const moduleNames = (space: StoredSpace): string[] => [...space.modules.keys()].sort().slice(0, LIMITS.HOLDINGS_MODULES)

function listed(raw: unknown, one: (entry: unknown) => string | null, most: number): string[] {
  const into: string[] = []
  if (!Array.isArray(raw)) return into
  for (const entry of raw) {
    if (into.length >= most) break
    const said = one(entry)
    if (said !== null && !into.includes(said)) into.push(said)
  }
  return into
}

const refOf = (entry: unknown): string | null => {
  if (typeof entry !== 'string') return null
  const ref = entry.trim()
  return ref && ref.length <= LIMITS.REF ? ref : null
}

/**
 * What one space's `parts.json` holds, as the protocol's `partHoldings` reads it (not exported by the protocol; held
 * to the protocol's reader by `test/space-store.test.ts`, which compares this store with `readSpaceHoldings`).
 */
function partHoldingsOf(raw: Record<string, unknown> | null): PartHoldings | null {
  if (!raw) return null
  const held = { documents: listed(raw.documents, partDocument, LIMITS.PART_DOCUMENTS), refs: listed(raw.refs, refOf, LIMITS.PART_REFS) }
  return held.documents.length + held.refs.length > 0 ? held : null
}

/** Every space's holdings, as `readSpaceHoldings` says them. */
function holdingsOf(snap: Snapshot): SpaceHoldings[] {
  const out: SpaceHoldings[] = []
  for (const space of found(snap)) {
    for (const folder of moduleNames(space)) {
      const holdings = partHoldingsOf(space.modules.get(folder)!.parts)
      if (holdings) out.push({ ids: space.ids, folder, holdings })
    }
  }
  return out
}

/** Every space's plans, as `readSpacePlans` says them. */
function plansOf(snap: Snapshot): SpacePlan[] {
  const out: SpacePlan[] = []
  for (const space of found(snap)) {
    for (const folder of moduleNames(space)) {
      const raw = space.modules.get(folder)!.steps
      const own = raw ? spaceOwnIn(raw.own) : null
      const plan = raw ? (planIn(raw.plan) ?? (own ? { phases: [], steps: [] } : null)) : null
      if (!raw || !plan) continue
      let module: string | null = null
      try {
        if (typeof raw.module === 'string' && moduleFolder(raw.module) === folder) module = raw.module
      } catch {
        /* Not a module id: the file names no module. */
      }
      out.push({ ids: space.ids, folder, module, plan, own })
    }
  }
  return out
}

/* ---------- the store ---------- */

/** How long the events of one burst are gathered before they are read. */
export const EVENTS_QUIET_MS = 20
/** More paths than this in one burst (a pull, a branch switch) read the whole project again. */
export const EVENTS_STORM = 256
/** How many projects are kept at most; the one asked about longest ago goes first. */
export const PROJECTS_KEPT = 32
/** The longest a request waits on a load under way (`loading`). */
export const LOAD_WAIT_MS = 2_000

interface Kept {
  snap: Snapshot | null
  loading: Promise<void> | null
  /** This host's own changes made while a read was under way, replayed onto what it read. */
  journal: { seq: number; change: Change; shape?: boolean }[]
  reading: number
  queue: Promise<void>
  pending: Set<string>
  whole: boolean
  timer: ReturnType<typeof setTimeout> | null
  stop: (() => void) | null
  asked: number
  loadMs: number | null
}

export class SpaceStore {
  /** Start a project's load on its first ask (the server). Off in tests, whose scratch projects are read as asked. */
  autoLoad = false
  /** What was said about a read made before a project was loaded, or a load that failed. */
  log: (line: string) => void = () => {}

  readonly #kept = new Map<string, Kept>()
  readonly #pinned = new Map<string, Snapshot>()
  #seq = 0
  #asked = 0

  /** The snapshot readers of a project read now: the one a computation pinned, else the kept one, else null. */
  snapshot(root: string): Snapshot | null {
    return this.#pinned.get(root) ?? this.#kept.get(root)?.snap ?? null
  }

  /** A project's version: it moves on every change the store sees. Null when it is not kept. */
  version(root: string): number | null {
    return this.#kept.get(root)?.snap?.version ?? null
  }

  /** How long a project's last whole read took (ms), or null. */
  loadMs(root: string): number | null {
    return this.#kept.get(root)?.loadMs ?? null
  }

  /** The projects kept. */
  get roots(): string[] {
    return [...this.#kept.keys()].filter((root) => this.#kept.get(root)!.snap)
  }

  /**
   * A view of a project's tree, computed once per version (`key` names it) and shared by every reader of that
   * version: never change what this returns. A project that is not kept is read for this computation alone, and
   * every read nested inside it reads that same snapshot.
   */
  derive<T>(root: string, name: string, compute: (snap: Snapshot) => T): T {
    return this.#within(root, (snap) => this.#computed(snap, name, compute))
  }

  /** `work` with one snapshot of a project pinned for every read nested in it, its result not kept (a computation of its own inputs). */
  reading<T>(root: string, work: () => T): T {
    return this.#within(root, () => work())
  }

  #within<T>(root: string, work: (snap: Snapshot) => T): T {
    const pinned = this.#pinned.get(root)
    if (pinned) return work(pinned)
    const kept = this.#kept.get(root)
    if (kept) kept.asked = ++this.#asked
    let snap = kept?.snap ?? null
    if (!snap) {
      if (this.autoLoad && root) void this.load(root)
      snap = new Snapshot(
        root,
        root,
        () => {
          storeReads.snapshots += 1
          return new Map(readNow(readUnder(join(root, KEHIKOT_DIR), []), realOf(root)).map((one) => [key(one.ids), one]))
        },
        false,
      )
    }
    const mine = snap
    return this.#pin(mine, () => work(mine))
  }

  /** A view of one snapshot, once per version (a snapshot read for one computation keeps its views for that computation). */
  #computed<T>(snap: Snapshot, name: string, compute: (snap: Snapshot) => T): T {
    const version = snap.version
    const had = snap.memo.get(name)
    if (had && had.version === version) return had.value as T
    const value = compute(snap)
    if (snap.version === version) snap.memo.set(name, { version, value })
    return value
  }

  #pin<T>(snap: Snapshot, work: () => T): T {
    this.#pinned.set(snap.root, snap)
    try {
      return work()
    } finally {
      if (this.#pinned.get(snap.root) === snap) this.#pinned.delete(snap.root)
    }
  }

  /** Every space folder of the tree, as the protocol's walk finds them. */
  found(root: string): StoredSpace[] {
    return this.derive(root, 'found', found)
  }

  /** The whole tree as the folders keep it (`readTreeFolders`): shared, never change it. */
  folders(root: string): HeldNode[] {
    return this.derive(root, 'folders', (snap) => treeOfRecords(found(snap).map((one) => ({ ids: one.ids, raw: recordOf(one.record) }))))
  }

  /** Every epic a space holds as its own, with its record: slug → the path of that space. Shared. */
  epicPaths(root: string): Map<string, string[]> {
    return this.derive(root, 'epicPaths', (snap) => epicPaths(this.folders(root), (path) => snap.spaces.get(key(path))?.epic != null))
  }

  /** Every space's holdings (`readSpaceHoldings`). Shared. */
  holdings(root: string): SpaceHoldings[] {
    return this.derive(root, 'holdings', holdingsOf)
  }

  /** Every space's plans (`readSpacePlans`). Shared. */
  plans(root: string): SpacePlan[] {
    return this.derive(root, 'plans', plansOf)
  }

  /**
   * The plans of the space at `from` and every space under it, in walk order: `readSpacePlans(root, from)` without the
   * disk. That reader walks the subtree synchronously on every call, and the spaces' states asked it per child and per
   * read: at Root, every space of the project, several times per read (#611). Shared: never change what it returns.
   */
  plansUnder(root: string, from: readonly string[]): SpacePlan[] {
    if (!from.length) return this.plans(root)
    return this.derive(root, `plans under ${from.join('/')}`, () => under(this.plans(root), from))
  }

  /** The holdings of the space at `from` and every space under it: `readSpaceHoldings(root, from)` without the disk. Shared. */
  holdingsUnder(root: string, from: readonly string[]): SpaceHoldings[] {
    if (!from.length) return this.holdings(root)
    return this.derive(root, `holdings under ${from.join('/')}`, () => under(this.holdings(root), from))
  }

  /**
   * What a kept file under a project's `.kehikot/` holds, when the store keeps it: `{ text }` (null: no such file).
   * Undefined when the store does not keep it, and the caller reads the disk.
   */
  textAt(path: string): { text: string | null } | undefined {
    for (const snap of this.#snapshots()) {
      const base = join(snap.root, KEHIKOT_DIR)
      if (!path.startsWith(base + sep)) continue
      const place = placeOf(path.slice(base.length + 1))
      if (place.kind !== 'file' || place.module !== HOST_FOLDER) return undefined
      const space = snap.spaces.get(key(place.ids))
      return { text: space ? (place.file === SPACE_FILE ? space.record : space.epic) : null }
    }
    return undefined
  }

  /** Whether a project is on the tree as the store has it, or undefined when it has no snapshot. */
  switched(root: string): boolean | undefined {
    return this.snapshot(root)?.switched
  }

  #snapshots(): Snapshot[] {
    const out = new Set<Snapshot>(this.#pinned.values())
    for (const one of this.#kept.values()) if (one.snap) out.add(one.snap)
    return [...out]
  }

  /* ---- loading ---- */

  /** Load a project (once; a load under way is shared). Resolves when it is kept. Never rejects. */
  load(root: string): Promise<void> {
    let kept = this.#kept.get(root)
    if (kept?.snap) return Promise.resolve()
    if (kept?.loading) return kept.loading
    if (!kept) {
      kept = { snap: null, loading: null, journal: [], reading: 0, queue: Promise.resolve(), pending: new Set(), whole: false, timer: null, stop: null, asked: ++this.#asked, loadMs: null }
      this.#kept.set(root, kept)
      this.#evict()
    }
    const mine = kept
    /* Listen first, so nothing that moves while it reads is missed. */
    this.#listen(root, mine)
    mine.loading = this.#task(mine, async () => {
      const started = performance.now()
      storeReads.loads += 1
      const real = await realpath(root).catch(() => root)
      const seq = this.#seq
      const spaces = new Map((await readLater(readUnder(join(root, KEHIKOT_DIR), []), real)).map((one) => [key(one.ids), one]))
      if (this.#kept.get(root) !== mine) return
      this.#replay(mine, seq, spaces)
      mine.snap = new Snapshot(root, real, spaces, true)
      mine.loadMs = performance.now() - started
    })
      .catch((error: unknown) => this.log(`kehikko: the tree of ${root} could not be read: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        mine.loading = null
      })
    return mine.loading
  }

  /** Load these projects, a few at a time. */
  async loadAll(roots: readonly string[], atOnce = 4): Promise<void> {
    const list = [...new Set(roots)]
    let next = 0
    await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => {
      while (next < list.length) await this.load(list[next++]!)
    }))
  }

  /**
   * A load under way, for a request to wait on before it reads; null when none is. Never longer than `LOAD_WAIT_MS`:
   * a project on a slow disk is then read for each computation, as one not kept is, until its load lands.
   */
  loading(): Promise<void> | null {
    const under = [...this.#kept.values()].flatMap((one) => (one.loading && !one.snap ? [one.loading] : []))
    if (!under.length) return null
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([Promise.all(under).then(() => {}), new Promise<void>((done) => (timer = setTimeout(done, LOAD_WAIT_MS)))]).finally(() => clearTimeout(timer))
  }

  /** Drop a project: it is read again on its next ask (`load`). A move to the tree, a project removed. */
  forget(root: string): void {
    const kept = this.#kept.get(root)
    if (!kept) return
    this.#kept.delete(root)
    if (kept.timer) clearTimeout(kept.timer)
    kept.stop?.()
  }

  /** Forget every project. For tests. */
  clear(): void {
    for (const root of [...this.#kept.keys()]) this.forget(root)
  }

  /** Resolves when everything heard about a project so far has been read (and any load). For tests. */
  async settled(root: string): Promise<void> {
    const kept = this.#kept.get(root)
    if (!kept) return
    if (kept.timer) {
      clearTimeout(kept.timer)
      kept.timer = null
      this.#flush(root, kept)
    }
    await kept.queue
  }

  #evict(): void {
    if (this.#kept.size <= PROJECTS_KEPT) return
    const oldest = [...this.#kept].sort(([, a], [, b]) => a.asked - b.asked)[0]
    if (oldest) this.forget(oldest[0])
  }

  #listen(root: string, kept: Kept): void {
    if (kept.stop) return
    kept.stop = hearKehikot(root, {
      heard: (name) => this.#heard(root, kept, name),
      lost: () => {
        kept.stop = null
        this.#heard(root, kept, null)
      },
    })
  }

  /** Run one read of a project after the ones before it; this host's changes meanwhile are journaled. */
  #task(kept: Kept, work: () => Promise<void>): Promise<void> {
    const run = kept.queue.then(async () => {
      kept.reading += 1
      try {
        await work()
      } finally {
        kept.reading -= 1
        if (!kept.reading) kept.journal = []
      }
    })
    kept.queue = run.catch(() => {})
    return run
  }

  /** This host's changes made since `seq`, applied again onto what a read found. */
  #replay(kept: Kept, seq: number, spaces: Map<string, StoredSpace>): void {
    for (const one of kept.journal) if (one.seq > seq) one.change(spaces)
  }

  /* ---- what is heard ---- */

  #heard(root: string, kept: Kept, name: string | null): void {
    if (this.#kept.get(root) !== kept) return
    if (name === null) kept.whole = true
    else {
      const place = placeOf(name)
      /* No input of any derived view (`unread`): nothing moves, and no reader makes its view again. */
      if (place.kind === 'ignored' || place.kind === 'unread') return
      kept.pending.add(name)
    }
    if (kept.pending.size > EVENTS_STORM) kept.whole = true
    if (!kept.timer) kept.timer = setTimeout(() => {
      kept.timer = null
      this.#flush(root, kept)
    }, EVENTS_QUIET_MS)
  }

  #flush(root: string, kept: Kept): void {
    const names = [...kept.pending]
    const whole = kept.whole
    kept.pending.clear()
    kept.whole = false
    void this.#task(kept, async () => {
      if (this.#kept.get(root) !== kept) return
      if (!kept.snap) await kept.loading
      const snap = kept.snap
      if (!snap) return
      const base = join(root, KEHIKOT_DIR)
      const seq = this.#seq
      const changes: Change[] = []
      if (whole) {
        /* Nothing says what moved: the whole project read again, and readers keep the version they had until it is. */
        const started = performance.now()
        storeReads.reloads += 1
        const spaces = new Map((await readLater(readUnder(base, []), snap.real)).map((one) => [key(one.ids), one]))
        kept.loadMs = performance.now() - started
        changes.push((into) => {
          into.clear()
          for (const [k, one] of spaces) into.set(k, one)
        })
      } else {
        const subtrees: string[][] = []
        const files: Extract<Place, { kind: 'file' }>[] = []
        for (const name of names) {
          const place = placeOf(name)
          if (place.kind === 'other' || place.kind === 'ignored' || place.kind === 'unread') continue
          /* A path in a space this store does not have yet: read from the first folder it lacks. */
          const missing = place.ids.findIndex((_, n) => !snap.spaces.has(key(place.ids.slice(0, n + 1))))
          if (missing >= 0) subtrees.push(place.ids.slice(0, missing + 1))
          else if (place.kind === 'space') subtrees.push(place.ids)
          else files.push(place)
        }
        /* One read per folder, the highest: a folder read again is read with everything under it. */
        const tops: string[][] = []
        for (const ids of subtrees.sort((a, b) => a.length - b.length)) if (!tops.some((top) => underKey(key(ids), top))) tops.push(ids)
        const reread = files.filter((one) => !tops.some((ids) => underKey(key(one.ids), ids)))
        const [trees, texts] = await Promise.all([
          Promise.all(tops.map((ids) => readLater(readUnder(base, ids), snap.real))),
          readLater(
            (function* (): Generator<Ask[], Answer[], Answer[]> {
              return yield reread.map((one) => ({ op: one.module === HOST_FOLDER ? ('text' as const) : ('small' as const), path: `${spaceDirUnder(base, one.ids)}/${TREE_MODULES}/${one.module}/${one.file}` }))
            })(),
            snap.real,
          ),
        ])
        storeReads.patches += tops.length + reread.length
        tops.forEach((ids, n) => changes.push(subtreeChange(ids, trees[n]!)))
        reread.forEach((one, n) => changes.push(fileChange(one, texts[n] ?? null)))
      }
      if (this.#kept.get(root) !== kept) return
      if (this.#readAcrossShape(root, kept, seq, names, whole)) return
      /* What was read, then this host's own changes made while it was read (newer than what was read). */
      const next = whole ? new Map<string, StoredSpace>() : new Map(snap.spaces)
      for (const change of changes) change(next)
      this.#replay(kept, seq, next)
      snap.spaces = next
      snap.version += 1
    })
  }

  /**
   * This host moved or removed a space's folder while a read was under way: the read may have listed a folder before
   * and read its record after, and a space found with no record is named by its id. What it read is dropped, the
   * snapshot keeps this host's own change (patched in at once), and the same paths are read again a moment later.
   */
  #readAcrossShape(root: string, kept: Kept, seq: number, names: readonly string[], whole: boolean): boolean {
    if (!kept.journal.some((one) => one.seq > seq && one.shape)) return false
    if (whole) kept.whole = true
    for (const name of names) kept.pending.add(name)
    if (!kept.timer) kept.timer = setTimeout(() => {
      kept.timer = null
      this.#flush(root, kept)
    }, EVENTS_QUIET_MS)
    return true
  }

  /* ---- this host's own writes ---- */

  /** This host changed something under a project's `.kehikot/`: every snapshot holding that project moves on at once. `shape`: a folder moved or removed. */
  #changed(root: string, change: Change | null, shape = false): void {
    const seq = ++this.#seq
    const kept = this.#kept.get(root)
    if (kept?.reading && change) kept.journal.push({ seq, change, shape })
    /* A project kept before it had a `.kehikot/` to watch is watched once this host makes one. */
    if (kept && !kept.stop) this.#listen(root, kept)
    const snaps = new Set<Snapshot>()
    if (kept?.snap) snaps.add(kept.snap)
    const pinned = this.#pinned.get(root)
    if (pinned) snaps.add(pinned)
    for (const snap of snaps) {
      if (change) change(snap.spaces)
      snap.version += 1
    }
  }

  #rootOf(path: string): { root: string; rel: string } | null {
    const roots = new Set([...this.#kept.keys(), ...this.#pinned.keys()])
    for (const root of roots) {
      const base = join(root, KEHIKOT_DIR)
      if (path === base || path.startsWith(base + sep)) return { root, rel: path.slice(base.length + 1) }
    }
    return null
  }

  /** This host wrote a file (`text`) or removed it (null). A kept file is patched from the text in hand: no read. */
  wrote(path: string, text: string | null): void {
    const at = this.#rootOf(path)
    if (!at) return
    const place = placeOf(at.rel)
    if (place.kind === 'unread') return
    this.#changed(at.root, place.kind === 'file' ? fileChange(place, text) : null)
  }

  /** This host renamed a space's folder (`.kehikot` = `base`) from one path of ids to another. */
  moved(base: string, from: readonly string[], to: readonly string[]): void {
    const at = this.#rootOf(base)
    if (at && at.rel === '') this.#changed(at.root, moveChange([...from], [...to]), true)
  }

  /** This host removed a space's folder, and everything under it. */
  removed(base: string, ids: readonly string[]): void {
    const at = this.#rootOf(base)
    if (at && at.rel === '') this.#changed(at.root, subtreeChange([...ids], []), true)
  }

  /** This host made a space's folder (renamed into place, with its record). */
  made(base: string, ids: readonly string[], record: string): void {
    const at = this.#rootOf(base)
    if (!at || at.rel !== '') return
    this.#changed(at.root, (spaces) => {
      spaceIn(spaces, ids).record = record
    })
  }
}

/** THE store, one per host. */
export const spaceStore = new SpaceStore()
