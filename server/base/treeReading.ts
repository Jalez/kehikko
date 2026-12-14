import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'

import { HOLDINGS_FILE, HOST_FOLDER, JOURNEYS_FILE, JOURNEYS_MODULE, LEGACY_HOST_FOLDER, LIMITS, MODULE_FOLDER, PLAN_FILE, SPACE_ID, TREE_MODULES, TREE_SPACES } from 'kehikot-module-protocol'
import { flatFolders, moduleFolder, spaceDirUnder, within } from 'kehikot-module-protocol'

import { EPIC_FILE, SPACE_FILE, recordOf } from './treeRecords.ts'

/**
 * How the store of the tree (`spaceStore.ts`) reads a project's space folders: written once, as a generator that asks
 * for a level of reads at a time, and answered two ways — all at once with `fs/promises` and a bounded number of reads
 * in flight (`readLater`, every load and every patch), or synchronously (`readNow`, only for a project the store does
 * not keep, read for one computation).
 */

/** What one module folder of one space says, as read (`readSmall`'s rules: a regular file inside the project, small enough, a JSON object). */
export interface StoredModule {
  parts: Record<string, unknown> | null
  steps: Record<string, unknown> | null
}

/** One space folder as kept. */
export interface StoredSpace {
  ids: string[]
  /** The text of its host `space.json` (Root: Root's record, THE switch), or null. */
  record: string | null
  /** The text of its host `epic.json`, or null. */
  epic: string | null
  /** Every name in its `modules/` that may be a module folder (the host's own left out), with what it holds. */
  modules: Map<string, StoredModule>
}

/**
 * The inputs of the derived views that the tree's folders do not hold, by path under `.kehikot/` (none: no such file):
 * each top-level module folder's `parts.json` and `steps.json` (`flatFolders`, read as `small`), the Journeys record
 * (`whole`) and the links file in each of the host's folders (its text). Kept, so a view reads nothing.
 */
export type Flat = Map<string, Answer>

export const SPACE_LINKS_FILE = 'space-links.json'
const JOURNEYS_FOLDER = moduleFolder(JOURNEYS_MODULE)
export const JOURNEYS_PATH = `${JOURNEYS_FOLDER}/${JOURNEYS_FILE}.json`
/** The links file in each folder the host's files may be in: Root's on the tree, today's folder, the one before 2.2.0. */
const FLAT_LINKS = [`${TREE_MODULES}/${HOST_FOLDER}`, HOST_FOLDER, LEGACY_HOST_FOLDER].map((dir) => `${dir}/${SPACE_LINKS_FILE}`)

/** The flat paths kept of one top-level folder (`flatFolders` says which folders). */
export const flatOfFolder = (folder: string): string[] => [`${folder}/${HOLDINGS_FILE}.json`, `${folder}/${PLAN_FILE}.json`, ...(folder === JOURNEYS_FOLDER ? [JOURNEYS_PATH] : [])]

/** The flat paths a change heard at `rel` (a file, or a folder that came or went) may have moved: kept at or under it. */
export function flatUnder(rel: string): string[] {
  const top = rel.split('/')[0]!
  return [...(flatFolders([top]).length ? flatOfFolder(top) : []), ...FLAT_LINKS].filter((one) => one === rel || one.startsWith(`${rel}/`))
}

/** Whether the store keeps this path under `.kehikot/` as a flat file. */
export const flatKept = (rel: string): boolean => flatUnder(rel).includes(rel)

/** How a kept flat file is read: the links file's text, the Journeys record whole, a module's file as `small`. */
export function flatAsk(base: string, rel: string): Ask {
  const path = `${base}/${rel}`
  if (FLAT_LINKS.includes(rel)) return { op: 'text', path }
  return rel === JOURNEYS_PATH ? { op: 'whole', path } : { op: 'small', path }
}

/** Every flat file of a project (`Flat`): the top of `.kehikot/` listed, then each kept file read at once. */
export function* readFlat(base: string): Generator<Ask[], Flat, Answer[]> {
  const [names] = yield [{ op: 'list', path: base }]
  const rels = [...flatFolders(Array.isArray(names) ? names : []).flatMap(flatOfFolder), ...FLAT_LINKS]
  const said = yield rels.map((rel) => flatAsk(base, rel))
  return new Map(rels.flatMap((rel, n) => (said[n] == null ? [] : [[rel, said[n]!] as [string, Answer]])))
}

/** A whole project as the store keeps it: the tree's folders and the flat files. */
export interface ProjectRead {
  spaces: StoredSpace[]
  flat: Flat
}

/** A whole project read: its tree (`readUnder`), then its flat files (`readFlat`). */
export function* readProject(base: string): Generator<Ask[], ProjectRead, Answer[]> {
  return { spaces: yield* readUnder(base, []), flat: yield* readFlat(base) }
}

export type Ask = { op: 'kind'; path: string } | { op: 'list'; path: string } | { op: 'text'; path: string } | { op: 'small'; path: string } | { op: 'whole'; path: string }
export type Answer = 'dir' | 'other' | string[] | string | Record<string, unknown> | null

/** A space's key: its path of ids joined (Root: ''). */
export const key = (ids: readonly string[]): string => ids.join('/')

/**
 * The space folders under `from` (Root by default), each with its records and module files: the protocol's walk
 * (`walkSpaceFolders`: names that are space ids, real folders, links not followed, at most `LIMITS.SPACE_DEPTH`
 * deep; how many is bounded where it is read, `found` in `spaceStore.ts`), a level at a time so a driver can read a
 * level at once. Held to the protocol's own walk and readers by `test/space-store.test.ts`.
 */
export function* readUnder(base: string, from: readonly string[]): Generator<Ask[], StoredSpace[], Answer[]> {
  const top = spaceDirUnder(base, from)
  const [kind] = yield [{ op: 'kind', path: top }]
  if (kind !== 'dir') return []
  const found: { ids: string[]; dir: string }[] = []
  let level = [{ ids: [...from], dir: top }]
  while (level.length) {
    found.push(...level)
    const lists = yield level.map((one) => ({ op: 'list' as const, path: `${one.dir}/${TREE_SPACES}` }))
    const next: { ids: string[]; dir: string }[] = []
    level.forEach((one, at) => {
      if (one.ids.length >= LIMITS.SPACE_DEPTH) return
      for (const name of (lists[at] as string[] | null) ?? []) {
        if (!name.startsWith('.') && SPACE_ID.test(name)) next.push({ ids: [...one.ids, name], dir: `${one.dir}/${TREE_SPACES}/${name}` })
      }
    })
    const kinds = yield next.map((one) => ({ op: 'kind' as const, path: one.dir }))
    level = next.filter((_, at) => kinds[at] === 'dir')
  }
  const listed = yield found.map((one) => ({ op: 'list' as const, path: `${one.dir}/${TREE_MODULES}` }))
  const asks: Ask[] = []
  const names = found.map((one, at) => {
    const host = `${one.dir}/${TREE_MODULES}/${HOST_FOLDER}`
    asks.push({ op: 'text', path: `${host}/${SPACE_FILE}` }, { op: 'text', path: `${host}/${EPIC_FILE}` })
    const mine = ((listed[at] as string[] | null) ?? []).filter((name) => name !== HOST_FOLDER && MODULE_FOLDER.test(name))
    for (const name of mine) asks.push({ op: 'small', path: `${one.dir}/${TREE_MODULES}/${name}/${HOLDINGS_FILE}.json` }, { op: 'small', path: `${one.dir}/${TREE_MODULES}/${name}/${PLAN_FILE}.json` })
    return mine
  })
  const said = yield asks
  let at = 0
  return found.map((one, n) => {
    const record = said[at++] as string | null
    const epic = said[at++] as string | null
    const modules = new Map<string, StoredModule>()
    for (const name of names[n]!) modules.set(name, { parts: said[at++] as Record<string, unknown> | null, steps: said[at++] as Record<string, unknown> | null })
    return { ids: one.ids, record, epic, modules }
  })
}

/** A module's file as `readSmall` reads it: a JSON object, or null. */
export function smallOf(text: string | null): Record<string, unknown> | null {
  return text === null ? null : recordOf(text)
}

/**
 * What the store has read, for the tests that hold the hot path to none: single reads by way (`sync` only for a
 * project not kept), whole snapshots read for one computation (`snapshots`), whole loads and reloads, patches.
 */
export const storeReads = { sync: 0, async: 0, snapshots: 0, loads: 0, reloads: 0, patches: 0, /** Views made (`derive` computing one). */ views: 0 }

/** Every view the store made (`derive`), while anything holds it: each is shared and never changed after (`isView`). */
const VIEWS = new WeakSet<object>()

/** A view just made by `derive`: counted, and known as one from now on. */
export function madeView<T>(value: T): T {
  storeReads.views += 1
  if (value !== null && typeof value === 'object') VIEWS.add(value)
  return value
}

/** Whether an object is a view the store made: shared by every reader of its version, never changed after it was made. */
export const isView = (value: unknown): value is object => value !== null && typeof value === 'object' && VIEWS.has(value)

function askNow(ask: Ask, real: string): Answer {
  storeReads.sync += 1
  try {
    switch (ask.op) {
      case 'kind':
        return lstatSync(ask.path).isDirectory() ? 'dir' : 'other'
      case 'list':
        return readdirSync(ask.path)
      case 'text':
        return readFileSync(ask.path, 'utf8')
      case 'small':
      case 'whole': {
        const file = realpathSync(ask.path)
        if (!within(real, file)) return null
        const found = statSync(file)
        if (!found.isFile() || (ask.op === 'small' && found.size > LIMITS.HOLDINGS_BYTES)) return null
        return smallOf(readFileSync(file, 'utf8'))
      }
    }
  } catch {
    return null
  }
}

async function askLater(ask: Ask, real: string): Promise<Answer> {
  storeReads.async += 1
  try {
    switch (ask.op) {
      case 'kind':
        return (await lstat(ask.path)).isDirectory() ? 'dir' : 'other'
      case 'list':
        return await readdir(ask.path)
      case 'text':
        return await readFile(ask.path, 'utf8')
      case 'small':
      case 'whole': {
        const file = await realpath(ask.path)
        if (!within(real, file)) return null
        const found = await stat(file)
        if (!found.isFile() || (ask.op === 'small' && found.size > LIMITS.HOLDINGS_BYTES)) return null
        return smallOf(await readFile(file, 'utf8'))
      }
    }
  } catch {
    return null
  }
}

/** How many reads the store has in flight at once, per batch. */
export const READS_AT_ONCE = 64

/** A reading answered synchronously: only for a project the store does not keep. */
export function readNow<T>(reading: Generator<Ask[], T, Answer[]>, real: string): T {
  let step = reading.next()
  while (!step.done) step = reading.next(step.value.map((ask) => askNow(ask, real)))
  return step.value
}

/** A reading answered with `fs/promises`, at most `READS_AT_ONCE` reads in flight: never on the loop. */
export async function readLater<T>(reading: Generator<Ask[], T, Answer[]>, real: string): Promise<T> {
  let step = reading.next()
  while (!step.done) {
    const asks = step.value
    const answers: Answer[] = new Array(asks.length)
    let next = 0
    const worker = async () => {
      while (next < asks.length) {
        const at = next++
        answers[at] = await askLater(asks[at]!, real)
      }
    }
    await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, asks.length) }, worker))
    step = reading.next(answers)
  }
  return step.value
}

/** A project folder resolved, or as given when it will not resolve. */
export function realOf(root: string): string {
  try {
    return realpathSync(root)
  } catch {
    return root
  }
}
