import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { isUnder } from './moduleBuilds.ts'
import type { Official } from './official.ts'
import { startedOnSaid, summaryLines, summarySaid, type DevModule, type Development, type MoveStep, type Tally } from '../../src/shared/development.ts'
import {
  type DevStore, readDevelopment, writeDevelopment, type Registered, type Moved, type DevelopmentDeps,
  same, folderRefused, releaseOf, lookForCheckouts,
} from './developmentFolders.ts'
export {
  type DevStore, readDevelopment, writeDevelopment, type Registered, type Moved, type DevelopmentDeps,
  folderRefused, releaseOf, lookForCheckouts,
} from './developmentFolders.ts'

export function developmentDesk(deps: DevelopmentDeps) {
  const moves = new Map<string, { step: MoveStep; why: string | null }>()
  const queue: string[] = []
  let moving: Promise<void> | null = null
  let summary: string | null = null
  /** What the run under way has done so far. */
  let tally: Tally = { toRelease: 0, toFolder: 0, failed: [], freed: [] }
  /** Modules a person pressed "Move now" on, until their move is done. */
  const nowFor = new Set<string>()
  /** Modules whose move at a restart did not take, so the next start does not try again by itself. */
  const tried = new Set<string>()
  /** The setting as last read: what `owes` answers from, being asked where nothing can wait. */
  let lastStore: DevStore | null = null
  const home = deps.home ?? null
  const log = deps.log ?? (() => {})

  const nameOf = (id: string) => deps.nameOf?.(id) ?? deps.official().find((one) => one.id === id)?.name ?? id
  const entryOf = (id: string) => deps.official().find((one) => one.id === id) ?? null
  const fromFolder = (dir: string | undefined): dir is string => !!dir && !isUnder(dir, deps.installsRoot)
  const releaseDir = (id: string) => join(deps.installsRoot, id)

  /** Remember folders Kehikot no longer uses, for "Move unused folders to the Trash". */
  function rememberFreed(dirs: readonly string[]): void {
    if (!dirs.length) return
    const store = readDevelopment(deps.db) ?? { on: false, folders: {} }
    const freed = [...(store.freed ?? [])]
    for (const dir of dirs) if (!freed.some((one) => same(one, dir))) freed.push(dir)
    writeDevelopment(deps.db, { ...store, freed })
  }

  /** The official modules registered here, with where each is registered from. */
  async function officialRegistered(): Promise<(Registered & { entry: Official })[]> {
    const out: (Registered & { entry: Official })[] = []
    for (const one of await deps.registrations()) {
      const entry = entryOf(one.id)
      if (entry) out.push({ ...one, entry })
    }
    return out
  }

  /**
   * The setting as it stands, learning what the registrations say: a module registered from a
   * folder has that folder as its development folder. The first time on a machine, the setting is
   * made — on when any module runs from a folder, with one Inbox line — and kept.
   */
  async function current(): Promise<{ store: DevStore; registered: (Registered & { entry: Official })[] }> {
    const registered = await officialRegistered()
    const kept = readDevelopment(deps.db)
    const store: DevStore = kept ?? { on: false, folders: {} }
    lastStore = store
    let changed = kept === null
    store.seen ??= {}
    for (const one of registered) {
      /* Learned once per registration: a folder the person forgot here is not learned again from the registration still naming it. */
      if (!one.dir || store.seen[one.id] === one.dir) continue
      store.seen[one.id] = one.dir
      changed = true
      if (!fromFolder(one.dir)) continue
      const had = store.folders[one.id]
      if (had && same(had.dir, one.dir)) continue
      store.folders[one.id] = { dir: one.dir, ...(had?.release ? { release: true as const } : had?.always ? { always: true as const } : {}) }
    }
    if (kept === null) {
      const onFolders = registered.filter((one) => fromFolder(one.dir)).length
      store.on = onFolders > 0
      writeDevelopment(deps.db, store)
      if (store.on) {
        deps.tell(startedOnSaid(onFolders))
        log(`kehikko: ${onFolders} official module${onFolders === 1 ? '' : 's'} run from your own folders, so Kehikko development starts on`)
      }
    } else if (changed) writeDevelopment(deps.db, store)
    return { store, registered }
  }

  /** Where a module should run from, by the switch and its own choice. */
  function wantsOf(store: DevStore, id: string): 'release' | 'folder' {
    const folder = store.folders[id]
    if (!folder || folder.release) return 'release'
    /* An exemption: "always my folder" holds whatever the switch says. */
    return store.on || folder.always ? 'folder' : 'release'
  }

  /** What a module set to keep running says while it has not moved. */
  const laterWhy = 'It is set to keep running, so Kehikot did not stop it. It moves at its next restart, or press Move now.'

  /** The folders freed and still there. */
  async function unusedCandidates(): Promise<string[]> {
    const store = readDevelopment(deps.db)
    return (store?.freed ?? []).filter((dir) => existsSync(dir))
  }

  /** Who still uses `dir`: a registration naming it, or a module set to run from it. */
  async function usedBy(dir: string): Promise<string | null> {
    const registered = await deps.registrations()
    const named = registered.find((one) => one.dir && same(one.dir, dir))
    if (named) return nameOf(named.id)
    const store = readDevelopment(deps.db)
    if (store) for (const [id, folder] of Object.entries(store.folders)) if (same(folder.dir, dir) && wantsOf(store, id) === 'folder') return nameOf(id)
    return null
  }

  /** Folders cleared: no longer freed, and no longer anyone's development folder. */
  function cleared(dirs: readonly string[]): void {
    const store = readDevelopment(deps.db)
    if (!store) return
    const folders = Object.fromEntries(Object.entries(store.folders).filter(([, one]) => !dirs.some((dir) => same(dir, one.dir))))
    const freed = (store.freed ?? []).filter((one) => !dirs.some((dir) => same(dir, one)))
    writeDevelopment(deps.db, { ...store, folders, freed })
    deps.changed?.()
  }

  async function state(): Promise<Development> {
    const { store, registered } = await current()
    const lacking = store.on && home ? registered.filter((one) => !store.folders[one.id]).map((one) => one.entry) : []
    const found = lacking.length && home ? lookForCheckouts(home, lacking, deps.installsRoot) : new Map<string, string>()
    const modules: DevModule[] = registered
      .filter((one) => !!one.dir)
      .map((one) => {
        const dir = one.dir!
        const folder = store.folders[one.id] ?? null
        const wants = wantsOf(store, one.id)
        const target = wants === 'folder' ? folder?.dir : releaseDir(one.id)
        /* Kept running and not where it should be: it moves at its next restart, whatever a restart of the host forgot. */
        const owed = one.keep === true && !!target && !same(dir, target)
        return {
          id: one.id,
          name: nameOf(one.id),
          runs: fromFolder(dir) ? { from: 'folder' as const, dir } : { from: 'release' as const, version: releaseOf(dir) },
          folder: folder?.dir ?? null,
          release: folder?.release === true,
          mode: folder?.release ? ('release' as const) : folder?.always ? ('folder' as const) : ('follow' as const),
          keeps: one.keep === true,
          wants,
          found: found.get(one.id) ?? null,
          move: moves.get(one.id) ?? (owed ? { step: 'later' as const, why: laterWhy } : null),
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name))
    return { on: store.on, home, modules, moving: moving !== null, summary, unused: (await unusedCandidates()).length }
  }

  /** Move one module to where it should run from, when it is not there. */
  async function moveOne(id: string): Promise<void> {
    const { store, registered } = await current()
    const one = registered.find((r) => r.id === id)
    if (!one?.dir) return void moves.delete(id)
    const name = nameOf(id)
    const wants = wantsOf(store, id)
    const target = wants === 'folder' ? store.folders[id]!.dir : releaseDir(id)
    if (same(one.dir, target)) return void moves.delete(id)
    const said = (step: MoveStep, why: string | null = null) => {
      moves.set(id, { step, why })
      deps.changed?.()
    }
    const failed = (why: string, step: MoveStep = 'failed') => {
      said(step, why)
      tally.failed.push({ name, why })
      log(`kehikko: ${id} was not moved to ${target}: ${why}`)
    }
    if (wants === 'release') {
      said('installing')
      const copied = await deps.copy(one.entry).catch((error: unknown) => ({ ok: false as const, why: error instanceof Error ? error.message : String(error) }))
      if (!copied.ok) return failed(`${name}’s release could not be put in place, so it still runs from your folder: ${copied.why}`)
    } else {
      const refused = folderRefused(one.entry, target, deps.installsRoot)
      if (refused) return failed(`${name} still runs from its release: ${refused}`)
    }
    said('starting')
    const now = nowFor.delete(id)
    const moved = await deps.move(id, target, { now }).catch((error: unknown): Moved => ({ ok: false, why: error instanceof Error ? error.message : String(error), restored: false }))
    if (!moved.ok && moved.later) {
      said('later', laterWhy)
      tally.failed.push({ name, why: moved.why, later: true })
      log(`kehikko: ${id} keeps running, so it was not moved to ${target} now; it moves at its next restart`)
      return
    }
    if (!moved.ok) return failed(moved.why, moved.restored ? 'restored' : 'failed')
    said('done')
    log(`kehikko: ${id} now runs from ${target} (was ${one.dir})`)
    if (wants === 'release') {
      tally.toRelease += 1
      /* A folder no other registration names any more is one Kehikot no longer uses. */
      const others = (await deps.registrations()).some((r) => r.id !== id && r.dir && same(r.dir, one.dir!))
      if (fromFolder(one.dir) && !others && !tally.freed.some((dir) => same(dir, one.dir!))) tally.freed.push(one.dir)
    } else {
      tally.toFolder += 1
      tally.freed = tally.freed.filter((dir) => !same(dir, target))
    }
  }

  /** Move these modules (all the official ones registered here when not given), one at a time. */
  async function apply(ids?: readonly string[], how: { now?: boolean } = {}): Promise<void> {
    const names = ids ?? (await officialRegistered()).map((one) => one.id)
    const { store, registered } = await current()
    for (const id of names) {
      const one = registered.find((r) => r.id === id)
      if (!one?.dir) continue
      const target = wantsOf(store, id) === 'folder' ? store.folders[id]!.dir : releaseDir(id)
      if (same(one.dir, target) || queue.includes(id)) continue
      queue.push(id)
      if (how.now) nowFor.add(id)
      moves.set(id, { step: 'waiting', why: null })
    }
    if (moving || !queue.length) return
    if (!moving) {
      tally = { toRelease: 0, toFolder: 0, failed: [], freed: [] }
      /* The exemptions: modules that stay on their own folder whatever the switch says. */
      tally.kept = store.on ? [] : registered.filter((one) => store.folders[one.id]?.always && fromFolder(one.dir) && same(one.dir!, store.folders[one.id]!.dir)).map((one) => nameOf(one.id))
      summary = null
    }
    moving = (async () => {
      try {
        while (queue.length) {
          const id = queue.shift()!
          await moveOne(id).catch((error: unknown) => {
            /* Whatever went wrong, the module is in the summary: nothing that did not move goes unsaid. */
            log(`kehikko: moving ${id} failed: ${String(error)}`)
            const why = error instanceof Error ? error.message : String(error)
            moves.set(id, { step: 'failed', why })
            if (!tally.failed.some((one) => one.name === nameOf(id))) tally.failed.push({ name: nameOf(id), why })
          })
        }
      } finally {
        rememberFreed(tally.freed)
        summary = summarySaid(tally, home)
        moving = null
        /* One Inbox line each, the first the one a person reads first: the Inbox keeps a line only so long (`SUMMARY_LINE_MAX`). */
        for (const line of summaryLines(tally, home).reverse()) deps.tell(line)
        deps.changed?.()
      }
    })()
    deps.changed?.()
  }

  /** The switch. Turning it either way moves every official module to where it then should run from. */
  async function setOn(on: boolean): Promise<void> {
    tried.clear()
    const { store } = await current()
    if (store.on !== on) writeDevelopment(deps.db, { ...store, on })
    await apply()
  }

  /** One module's development folder (null: forget it) or "use the release for this one"; moves it when that changes where it runs. */
  async function setModule(id: string, change: { folder?: string | null; release?: boolean; mode?: 'follow' | 'folder' | 'release'; move?: true; now?: true }): Promise<{ ok: true } | { ok: false; why: string; status: number }> {
    const entry = entryOf(id)
    tried.delete(id)
    if (!entry) return { ok: false, why: `${id} is not on the official module list.`, status: 404 }
    const { store } = await current()
    const folders = { ...store.folders }
    if (change.folder === null) delete folders[id]
    else if (typeof change.folder === 'string') {
      const refused = folderRefused(entry, change.folder, deps.installsRoot)
      if (refused) return { ok: false, why: refused, status: 409 }
      folders[id] = { dir: resolve(change.folder), ...(folders[id]?.release ? { release: true as const } : folders[id]?.always ? { always: true as const } : {}) }
    }
    if (change.mode) {
      const had = folders[id]
      if (!had) return { ok: false, why: `${entry.name} has no folder of yours to follow, so it runs from its release.`, status: 409 }
      folders[id] = change.mode === 'release' ? { dir: had.dir, release: true } : change.mode === 'folder' ? { dir: had.dir, always: true } : { dir: had.dir }
    }
    if (typeof change.release === 'boolean') {
      const had = folders[id]
      if (!had && change.release) return { ok: false, why: `${entry.name} has no folder of yours, so it already runs from its release.`, status: 409 }
      if (had) folders[id] = change.release ? { dir: had.dir, release: true } : { dir: had.dir }
    }
    writeDevelopment(deps.db, { ...store, folders })
    await apply([id], { now: change.now === true })
    return { ok: true }
  }

  /** Whether a module set to keep running owes a move: it runs from somewhere other than where it should. Sync, for the host's starts. */
  function owes(id: string, registration: { dir?: string; keep?: boolean } | null): boolean {
    if (!registration?.dir || registration.keep !== true || !lastStore || tried.has(id) || !entryOf(id)) return false
    const target = wantsOf(lastStore, id) === 'folder' ? lastStore.folders[id]!.dir : releaseDir(id)
    return !same(registration.dir, target)
  }

  /**
   * The host is about to start a module that is not running — after an app restart, an update, Restart
   * or the module ending — and it owes a move (`owes`): put its release in place and point its
   * registration there, so it starts from where it should. Null when there is nothing to do or it
   * could not be done (said). The host starts it, then tells `finish` whether it answered; when it did
   * not, the registration goes back and the host starts the old one.
   */
  async function beforeStart(id: string): Promise<{ dir: string; from: string; finish(answered: boolean, why?: string): Promise<void> } | null> {
    const { store, registered } = await current()
    const one = registered.find((r) => r.id === id)
    if (!one?.dir || !owes(id, one) || !deps.point) return null
    const name = nameOf(id)
    const from = one.dir
    const wants = wantsOf(store, id)
    const target = wants === 'folder' ? store.folders[id]!.dir : releaseDir(id)
    const gave = (why: string) => {
      tried.add(id)
      moves.set(id, { step: 'failed', why })
      deps.tell(`${name} did not move: ${why}`)
      deps.changed?.()
      log(`kehikko: ${id} was not moved at its restart to ${target}: ${why}`)
      return null
    }
    moves.set(id, { step: 'installing', why: null })
    deps.changed?.()
    if (wants === 'release') {
      const copied = await deps.copy(one.entry).catch((error: unknown) => ({ ok: false as const, why: error instanceof Error ? error.message : String(error) }))
      if (!copied.ok) return gave(`${name}’s release could not be put in place, so it still runs from your folder: ${copied.why}`)
    } else {
      const refused = folderRefused(one.entry, target, deps.installsRoot)
      if (refused) return gave(`${name} still runs from its release: ${refused}`)
    }
    const pointed = await deps.point(id, target)
    if (!pointed.ok) return gave(pointed.why)
    moves.set(id, { step: 'starting', why: null })
    deps.changed?.()
    return {
      dir: target,
      from,
      async finish(answered, why) {
        if (!answered) {
          await deps.point?.(id, from)
          tried.add(id)
          const said = `${name} did not start from ${target}, so it was put back on ${from}${why ? `: ${why}` : '.'}`
          moves.set(id, { step: 'restored', why: said })
          deps.tell(said)
          deps.changed?.()
          return
        }
        moves.set(id, { step: 'done', why: null })
        log(`kehikko: ${id} now runs from ${target} (was ${from}), moved at its restart`)
        const others = (await deps.registrations()).some((r) => r.id !== id && r.dir && same(r.dir, from))
        const lines = summaryLines(
          wants === 'release'
            ? { toRelease: 1, toFolder: 0, failed: [], freed: fromFolder(from) && !others ? [from] : [] }
            : { toRelease: 0, toFolder: 1, failed: [], freed: [] },
          home,
        )
        if (wants === 'release' && fromFolder(from) && !others) rememberFreed([from])
        for (const line of lines.reverse()) deps.tell(line)
        deps.changed?.()
      },
    }
  }

  /** Make the setting now, at the host's start: the first time, that is when the Inbox is told. */
  async function boot(): Promise<void> {
    await current()
  }

  /** Resolves once nothing is being moved. */
  async function idle(): Promise<void> {
    while (moving) await moving
  }

  return { state, setOn, setModule, apply, boot, idle, wantsOf, owes, beforeStart, unusedCandidates, usedBy, cleared }
}

export type DevelopmentDesk = ReturnType<typeof developmentDesk>

/**
 * A registration pointed at another folder: the file merged (every other key, `keep` above all,
 * kept), written beside itself and renamed into place so a sweep never reads half of one. Returns
 * what the file said before, word for word, to put back.
 */
export function pointRegistrationAt(file: string, dir: string): { ok: true; before: string } | { ok: false; why: string } {
  let before: string
  let parsed: unknown
  try {
    before = readFileSync(file, 'utf8')
    parsed = JSON.parse(before)
  } catch {
    return { ok: false, why: `${file} could not be read.` }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, why: `${file} is not a registration.` }
  writeWhole(file, `${JSON.stringify({ ...(parsed as Record<string, unknown>), dir }, null, 2)}\n`)
  return { ok: true, before }
}

/** A registration put back as it was. */
export function restoreRegistration(file: string, before: string): void {
  writeWhole(file, before)
}

function writeWhole(file: string, text: string): void {
  const temporary = `${file}.moving-${process.pid}`
  writeFileSync(temporary, text)
  renameSync(temporary, file)
}
