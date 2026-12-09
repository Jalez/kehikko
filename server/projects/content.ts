import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, watch, type FSWatcher } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import {
  CONTENT_HOST,
  CONTENT_MESSAGES,
  CONTENT_STEP_RECORD,
  CONTENT_STEP_STATUS,
  CONTENT_STEPS,
  EPIC_SLUG,
  JOURNEYS_MODULE,
  LIMITS,
  MODULE_ID,
  PLAN_FILE,
  TREE_MODULES,
  TREE_SPACES,
  kehikotDir,
  type ContentChange,
} from 'kehikot-module-protocol'
import { HOST_FOLDER, LEGACY_HOST_FOLDER, epicsDir, stateDir } from '../base/hostData.ts'
import { EPIC_FILE, STATE_FILE, epicFolders, treeSwitched } from '../base/hostTree.ts'
import { treeWritten } from '../base/treeMemo.ts'

/**
 * Telling every container that the material it shows for an epic has changed.
 *
 * ## What was missing
 *
 * A module loads an epic when it is opened and has no reason to ask again. So
 * a ref an agent added to a journey step, an epic somebody retitled, a file
 * edited in the project's `.kehikot/` — each stayed invisible on an open
 * canvas until the window was reloaded. The tracker reading had this problem
 * and got `context.tracker`; this is the same answer for the material itself,
 * and the protocol's `content.ts` has the essay on the shape.
 *
 * ## Three things move it
 *
 * 1. The host's own writes to an epic — a create, a retitle, a delete, from
 *    the page or from the door. Said by whatever wrote, as `epicsChanged` is.
 * 2. A module reporting its own write: `content.changed`, relayed through
 *    `/host/call`. The source is the module that asked, never a parameter.
 * 3. An edit to the project's `.kehikot/` by anything else — a module's
 *    server process answering its own MCP door, an agent editing a file, a
 *    person with an editor. Nothing tells the host about those, so it watches;
 *    see `ContentWatch` below.
 *
 * What is kept is the last instant per source and epic, per project, and it is
 * kept in memory only: a host that starts again says nothing has changed since
 * it started, which is true, and costs a module at most one re-read.
 *
 * ## A change to the journeys is a change to what this host answers
 *
 * This host reads an epic's steps out of the Journeys module's
 * file — `epicOf` in `holdings.ts` — so the day a step is saved there,
 * `steps.list`, `epic.get` and the row in `epics.list` all
 * answer differently, and nothing of this host's own was written. A module
 * listening for `CONTENT_HOST` — "the epics the host keeps changed" — would
 * hear nothing and go on showing the steps from before.
 *
 * (The parts are a different matter and need nothing here: what a part
 * holds may change with ANY module's write — each publishes its own
 * `parts.json` — so the page reads the project's epics again on every change
 * it is told of, whoever made it, and composes `context.parts` from that.)
 *
 * So a change by `JOURNEYS_MODULE` is announced twice in one telling: as that
 * module's, which is what it is, and as the host's for the same epic, which
 * is what it does to this host's answers. Here, in the one place every
 * announcement passes through, so that the module's own report
 * (`content.changed`) and the watcher's sighting of the file are covered
 * alike and neither can be the path that forgot. When the watcher is the one
 * that saw it the epic is null — it knows whose folder moved and not which
 * record — and a module takes a null as any epic of that source.
 *
 * ## Any steps provider (protocol 2.21.0)
 *
 * Steps are a holding now: any module publishes its own `steps.json`, and
 * `steps.list` answers the union (`server/projects/plans.ts`). A reader showing that
 * union cannot name every module that might provide steps, so a change by any
 * of them is announced a third time, as `CONTENT_STEPS`: whoever says it
 * provides steps (`providesSteps`, from its manifest), and whatever the
 * watcher sees rewrite a module's `steps.json`. Journeys is a steps provider
 * the same way, by its manifest or, from before 2.21.0, by the host's table.
 */

export interface ContentsOptions {
  /**
   * Whether a source's material is an epic's steps: a module that provides them (protocol 2.21.0).
   * Absent: the Journeys module only, as before.
   */
  providesSteps?: (source: string) => boolean
  /** Told a project's whole list whenever one entry moved. */
  told?: (projectPath: string, changes: ContentChange[]) => void
  /** Told whenever an epic's steps moved (`CONTENT_STEPS`) or the host's own epics did: what `steps.status` answers may have too (protocol 2.119.0). */
  stepsMoved?: (projectPath: string, epic: string | null) => void
  now?: () => Date
}

export class Contents {
  #held = new Map<string, ContentChange[]>()
  #told: (projectPath: string, changes: ContentChange[]) => void
  #now: () => Date
  #providesSteps: (source: string) => boolean
  #stepsMoved: (projectPath: string, epic: string | null) => void

  constructor(options: ContentsOptions = {}) {
    this.#providesSteps = options.providesSteps ?? stepsAreKeptBy
    this.#told = options.told ?? (() => {})
    this.#stepsMoved = options.stepsMoved ?? (() => {})
    this.#now = options.now ?? (() => new Date())
  }

  /** What has changed in a project since this host began keeping count, newest last. */
  of(root: string): ContentChange[] {
    return [...(this.#held.get(root) ?? [])]
  }

  /**
   * One source's material changed, for one epic or for no one epic in
   * particular.
   *
   * The instant always moves forward for its `(source, epic)`, even when two
   * changes land inside one millisecond: a module compares instants to decide
   * whether to re-read, and a second change stamped the same as the first
   * would be a change nobody heard.
   */
  announce(root: string, source: string, epic: string | null = null, said: { steps?: boolean } = {}): ContentChange[] {
    /* A module's write or a file the watcher saw may be what a kept walk of the tree read (`treeMemo.ts`); the host's
       own news of turns, records and messages is not. */
    if (source !== CONTENT_STEP_STATUS && source !== CONTENT_STEP_RECORD && source !== CONTENT_MESSAGES) treeWritten()
    /* The steps this host answers with are every provider's: see the head of
       this file. One telling for all three, so a container is woken once.
       `said.steps`: the watcher saw the module's `steps.json` move. */
    const sources = said.steps || this.#providesSteps(source) ? [source, CONTENT_HOST, CONTENT_STEPS] : [source]
    let held = this.#held.get(root) ?? []
    for (const one of sources) held = this.#moved(held, one, epic)
    /* Newest kept. One dropped moves the stamp of a module that was showing it
       and costs that module a re-read; see `contentSignalSchema`. */
    const kept = held.slice(-LIMITS.CONTENT)
    this.#held.set(root, kept)
    this.#told(root, [...kept])
    /* An epic's steps, or the host's own record of it, moved: whose turn a step is may have too (protocol 2.119.0). */
    if (sources.includes(CONTENT_STEPS) || source === CONTENT_HOST) this.#stepsMoved(root, epic)
    return [...kept]
  }

  /** The list with one `(source, epic)` moved to now, and to the end. */
  #moved(held: ContentChange[], source: string, epic: string | null): ContentChange[] {
    const before = held.find((one) => one.source === source && one.epic === epic)
    let at = this.#now().getTime()
    if (before && at <= Date.parse(before.at)) at = Date.parse(before.at) + 1
    const rest = held.filter((one) => one !== before)
    rest.push({ source, epic, at: new Date(at).toISOString() })
    return rest
  }
}

/**
 * Whether a source is the module this host read an epic's steps from before
 * protocol 2.21.0: the default for `providesSteps`, for a `Contents` given no
 * manifests to read. The server passes its own, which reads `declares.provides`.
 */
export function stepsAreKeptBy(source: string): boolean {
  try {
    return source === JOURNEYS_MODULE
  } catch {
    return false
  }
}

/**
 * How long a folder has to be quiet before its change is announced.
 *
 * A save is rarely one event: an editor writes a temporary file and renames
 * it, a module rewrites two files for one edit. Long enough to fold those into
 * one announcement, short enough that a person watching an agent work sees the
 * step appear as the tool call returns.
 */
export const CONTENT_QUIET_MS = 150

/**
 * How long after a module reported its own write the watcher stays quiet about
 * that module's folder.
 *
 * The report and the file event are two accounts of one write, and they arrive
 * in either order a few milliseconds apart. Announcing both would have every
 * container re-read twice for one press.
 */
export const CONTENT_REPORTED_MS = 2000

export interface ContentWatchOptions {
  /**
   * A source's material changed under `root`, from outside this host. `said.steps` when the file
   * that moved was the module's `steps.json` (protocol 2.21.0): its steps changed, whatever it says.
   */
  changed: (root: string, source: string, epic: string | null, said?: { steps?: boolean }) => void
  /** A project's `state/` was rewritten from outside: the `live.get` view is not what it was. */
  stateChanged?: (root: string) => void
  /**
   * Which module keeps the folder of this name under `.kehikot/`, or null for
   * a folder that is nobody's. Asked rather than derived, because the folder
   * name drops the id's prefix and only the registry knows which id it was.
   */
  sourceOf?: (folder: string) => string | null
  quietMs?: number
  reportedMs?: number
  log?: (line: string) => void
}

interface Watched {
  watcher: FSWatcher
  /** What each of the host's own files held when it was last looked at. */
  seen: Map<string, string>
  pending: Map<string, ReturnType<typeof setTimeout>>
  /** When each source last reported its own write. */
  reported: Map<string, number>
  /** The sources whose `steps.json` moved in the burst not yet announced. */
  steps: Set<string>
}

/**
 * Watching the `.kehikot/` of every project somebody has open.
 *
 * ## Why this host watches after saying it would not
 *
 * `epicsChanged` in `wake.ts` refuses a watcher, and for a reason that still
 * holds: something rewrites `.kehikot/host/` under a running host, and a
 * page re-reading on every one of those is the tick-driven read this host
 * refuses everywhere. What changed is not the reason but the cost of the
 * alternative. Modules write from their own server processes now — an agent at
 * a module's MCP door — and "what this host wrote, this host says" leaves all
 * of that unsaid, with a person watching the canvas for exactly that write.
 *
 * So it watches, and pays for the objection three ways:
 *
 * - **Only open projects.** `watching` is given the folders a screen is
 *   standing in; a project nobody is looking at is not watched at all.
 * - **Quiet first.** A burst is one announcement per source, after
 *   `CONTENT_QUIET_MS` of silence.
 * - **Nothing for nothing.** The host's own epics and state are compared by
 *   what they hold, so a file rewritten with the bytes it already had — a
 *   refresher run twice, an editor saving without a change — announces
 *   nothing. The host's own writes are `noted` as they are made, for the same
 *   comparison, so it does not hear itself.
 *
 * ## What a path means
 *
 * `host/epics/<slug>.json` is the host's epic of that slug. `host/state/…`
 * is what an outside refresher read, which is the tracker's business and goes
 * to `stateChanged`. Anything else under `host/` is the host's own
 * bookkeeping — the reading, the marks, the arrangement — and each of those
 * already has its own news. Every other folder is the module's whose folder it
 * is, for no epic in particular: the host does not read a module's files and
 * cannot say which epic a line in one of them was about.
 */
export class ContentWatch {
  #watched = new Map<string, Watched>()
  #options: ContentWatchOptions
  #quietMs: number
  #reportedMs: number

  constructor(options: ContentWatchOptions) {
    this.#options = options
    this.#quietMs = options.quietMs ?? CONTENT_QUIET_MS
    this.#reportedMs = options.reportedMs ?? CONTENT_REPORTED_MS
  }

  /** The folders being watched. For tests, and for saying so. */
  get roots(): string[] {
    return [...this.#watched.keys()]
  }

  /** Whether this project's `.kehikot/` is watched now: only then is a walk of its tree kept (`treeMemo.ts`). */
  watches(root: string): boolean {
    return this.#watched.has(root)
  }

  /**
   * Watch exactly these projects: start on the ones that are new, stop on the
   * ones that are gone. A project with no `.kehikot/` yet is tried again the
   * next time this is called, which is whenever a screen opens or closes.
   */
  watching(roots: readonly string[]): void {
    const wanted = new Set(roots)
    for (const root of [...this.#watched.keys()]) {
      if (!wanted.has(root)) this.#stop(root)
    }
    for (const root of wanted) {
      if (!this.#watched.has(root)) this.#start(root)
    }
  }

  /** Stop everything. */
  close(): void {
    for (const root of [...this.#watched.keys()]) this.#stop(root)
  }

  /**
   * The host wrote this file itself and has said so already. Remembered as it
   * now is, so the event the write causes compares equal and says nothing.
   */
  noted(root: string, file: string): void {
    const held = this.#watched.get(root)
    if (held) held.seen.set(file, signature(file))
  }

  /** A module reported its own write; its folder's events for a moment are that write. */
  reported(root: string, source: string): void {
    this.#watched.get(root)?.reported.set(source, Date.now())
  }

  #start(root: string): void {
    const dir = kehikotDir(root)
    if (!dir || !existsSync(dir)) return
    const seen = new Map<string, string>()
    for (const own of [epicsDir(root), stateDir(root)]) {
      for (const file of jsonIn(own)) seen.set(file, signature(file))
    }
    /* On the tree (protocol 2.136.0): each epic's record and state, in the folder of the space holding it. */
    if (treeSwitched(root)) {
      for (const folder of epicFolders(root).values()) for (const file of [join(folder, EPIC_FILE), join(folder, STATE_FILE)]) seen.set(file, signature(file))
    }
    try {
      const watcher = watch(dir, { recursive: true }, (_event, name) => {
        /* Whatever moved may be what a kept walk of the tree read: dropped at once, before the quiet (`treeMemo.ts`). */
        treeWritten()
        if (typeof name === 'string') this.#heard(root, dir, name)
      })
      watcher.on('error', () => this.#stop(root))
      this.#watched.set(root, { watcher, seen, pending: new Map(), reported: new Map(), steps: new Set() })
    } catch (error) {
      this.#options.log?.(`kehikko: could not watch ${dir}: ${(error as Error).message}`)
    }
  }

  #stop(root: string): void {
    const held = this.#watched.get(root)
    if (!held) return
    this.#watched.delete(root)
    for (const timer of held.pending.values()) clearTimeout(timer)
    try {
      held.watcher.close()
    } catch {
      /* Already closed. */
    }
  }

  #heard(root: string, dir: string, name: string): void {
    const parts = name.split(sep)
    const folder = parts[0]
    /* Dot-files and editors' leavings: a `.tmp` beside the real file is half
       of a write whose other half is the rename that follows. */
    const leaf = parts[parts.length - 1] ?? ''
    if (!folder || parts.length < 2 || leaf.startsWith('.') || leaf.endsWith('~') || /\.tmp(-|$)|\.swp$/.test(leaf)) return

    const full = join(dir, name)
    /* Protocol 2.136.0, the tree: `modules/<m>/…` at Root or `spaces/…/modules/<m>/…` in a space. */
    if (folder === TREE_MODULES || folder === TREE_SPACES) {
      const place = treePlace(parts)
      if (!place) return
      if (place.module === HOST_FOLDER) {
        /* The host's own: an epic's record or its state, in the space holding it; the rest is bookkeeping with its own news. */
        if (place.rest.length !== 1 || (leaf !== EPIC_FILE && leaf !== STATE_FILE)) return
        const at = dirname(full)
        const slug = [...epicFolders(root)].find(([, one]) => one === at)?.[0]
        if (!slug) return
        if (leaf === EPIC_FILE) this.#soon(root, `epic ${slug}`, () => this.#own(root, full, () => this.#options.changed(root, CONTENT_HOST, slug)))
        else this.#soon(root, `state ${slug}`, () => this.#own(root, full, () => this.#options.stateChanged?.(root)))
        return
      }
      this.#module(root, place.module, place.rest.length === 1 && leaf === `${PLAN_FILE}.json`)
      return
    }

    /* The host's own folder, or — in a project it could not be moved in — the
       one it had before protocol 2.2.0. Never a module's either way. */
    if (folder === HOST_FOLDER || folder === LEGACY_HOST_FOLDER) {
      if (!leaf.endsWith('.json')) return
      const slug = leaf.slice(0, -'.json'.length)
      if (!EPIC_SLUG.test(slug)) return
      const within = dirname(full)
      if (within === epicsDir(root)) {
        this.#soon(root, `epic ${slug}`, () => this.#own(root, full, () => this.#options.changed(root, CONTENT_HOST, slug)))
      } else if (within === stateDir(root)) {
        this.#soon(root, `state ${slug}`, () => this.#own(root, full, () => this.#options.stateChanged?.(root)))
      }
      return
    }

    this.#module(root, folder, parts.length === 2 && leaf === `${PLAN_FILE}.json`)
  }

  /** A module's folder changed (flat, or one of its folders in the tree); `plan` when it was its plan. */
  #module(root: string, folder: string, plan: boolean): void {
    const source = (this.#options.sourceOf ?? folderSource)(folder)
    if (!source) return
    /* A module's plan (protocol 2.21.0), directly in its folder: its steps moved. Kept across the
       burst, so a quiet write of another file in the same moment does not lose it. */
    const held = this.#watched.get(root)
    if (held && plan) held.steps.add(source)
    this.#soon(root, `module ${source}`, () => {
      const now = this.#watched.get(root)
      const steps = now?.steps.delete(source) === true
      const last = now?.reported.get(source) ?? 0
      if (Date.now() - last < this.#reportedMs) return
      this.#options.changed(root, source, null, steps ? { steps } : undefined)
    })
  }

  /** Say it only if the file does not hold what it held when last looked at. */
  #own(root: string, file: string, say: () => void): void {
    const held = this.#watched.get(root)
    if (!held) return
    const now = signature(file)
    if (held.seen.get(file) === now) return
    held.seen.set(file, now)
    say()
  }

  #soon(root: string, key: string, act: () => void): void {
    const held = this.#watched.get(root)
    if (!held) return
    const before = held.pending.get(key)
    if (before) clearTimeout(before)
    const timer = setTimeout(() => {
      held.pending.delete(key)
      if (this.#watched.get(root) !== held) return
      try {
        act()
      } catch (error) {
        this.#options.log?.(`kehikko: a change under ${root} was not announced: ${(error as Error).message}`)
      }
    }, this.#quietMs)
    timer.unref?.()
    held.pending.set(key, timer)
  }
}

/**
 * Where a path under `.kehikot/` is in the tree (protocol 2.136.0): the module folder it is in and the rest
 * of the path below it, at Root (`modules/<m>/…`) or in a space at any depth (`spaces/<id>/…/modules/<m>/…`);
 * null for anything else (a space's folder itself, a sub-space list).
 */
export function treePlace(parts: readonly string[]): { module: string; rest: string[] } | null {
  let at = 0
  while (parts[at] === TREE_SPACES && parts[at + 1] !== undefined) at += 2
  if (parts[at] !== TREE_MODULES || parts[at + 1] === undefined || parts.length < at + 3) return null
  return { module: parts[at + 1]!, rest: parts.slice(at + 2) }
}

/** `kehikot.<folder>`, where that is a module id at all. The registry knows better; see `sourceOf`. */
export function folderSource(folder: string): string | null {
  const id = `kehikot.${folder}`
  return MODULE_ID.test(id) ? id : null
}

/** What a file holds, as a short word to compare; `gone` when it is not there. */
function signature(file: string): string {
  try {
    return createHash('sha1').update(readFileSync(file)).digest('hex')
  } catch {
    return 'gone'
  }
}

function jsonIn(dir: string): string[] {
  try {
    if (!statSync(dir).isDirectory()) return []
    return readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => join(dir, name))
  } catch {
    return []
  }
}
