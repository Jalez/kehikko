import type { Database } from 'bun:sqlite'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { KEHIKOT_DIR, MODULE_ID } from 'kehikot-module-protocol'

import { dataVersionsFile } from '../base/dataVersions.ts'
import { hostRoot } from '../base/hostData.ts'
import { kehikotFile } from './kehikot.ts'
import { modulesDir } from '../base/machineDirs.ts'
import { makeUnderRoot, projectRootExists } from '../base/projectRoot.ts'
import { BEFORE, AFTER, type Log, migrateDatabase } from './formerDatabase.ts'
export { migrateDatabase } from './formerDatabase.ts'

type Env = Record<string, string | undefined>

/** The new id for an old one, or null when it is not an old id (or would not be an id). */
function respelled(id: string): string | null {
  if (!id.startsWith(BEFORE)) return null
  const now = AFTER + id.slice(BEFORE.length)
  return MODULE_ID.test(now) ? now : null
}

/**
 * Everything, in the order it has to happen: the files first, so the database
 * respelled last is not then refilled from a project file that still says the
 * old ids. Called once in `server.ts`, before registrations are read and before
 * any project's `kehikot.json` is synced into the database.
 */
export function forgetFormerName(db: Database, env: Env = process.env, log: Log = (line) => console.log(`kehikko: ${line}`)): string[] {
  const lines: string[] = []
  const say = (line: string) => {
    lines.push(line)
    log(line)
  }
  const step = (what: string, run: () => void) => {
    try {
      run()
    } catch (error) {
      say(`could not finish migrating ${what} from before the rename: ${(error as Error).message}`)
    }
  }
  step('registrations', () => migrateRegistrations(env, say, uninstalledIds(db)))
  step('projects', () => {
    for (const { path } of db.query<{ path: string }, []>('select path from projects').all()) migrateProject(path, say)
  })
  step('the canvases database', () => migrateDatabase(db, say))
  return lines
}

/* ---- 1. registrations ---- */

const OLD_FILE = /^roadmap\.(.+)\.(json|ya?ml)$/
const EXTENSIONS = ['json', 'yaml', 'yml'] as const

/** `~/.roadmap/modules`, where registrations lived before the machine directory. Read, never written. */
export function formerRegistryDir(env: Env = process.env): string {
  const home = env.HOME || homedir()
  return join(home, '.roadmap', 'modules') // kehikot-storage: allow read-only, once at start: registrations from before the rename, copied into the registry (server/projects/formerName.ts)
}

/** Whole milliseconds, as `registrations.ts` compares them. */
function mtime(file: string): number {
  return Math.floor(statSync(file).mtimeMs)
}

/** A free name beside `file` ending in `suffix`, for setting it aside without losing an earlier one. */
function aside(file: string, suffix: string): string {
  const plain = `${file}${suffix}`
  return existsSync(plain) ? `${plain}.${Date.now()}` : plain
}

/** Written beside and renamed into place, with the source's time, so a second run finds the two tied. */
function writeLike(dest: string, body: string, time: number): void {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.tmp`
  writeFileSync(tmp, body)
  utimesSync(tmp, time / 1000, time / 1000)
  renameSync(tmp, dest)
}

/** One registration file under the former name. */
interface OldFile {
  file: string
  /** The id it names, and the one it becomes. */
  was: string
  now: string
  ext: string
}

/** The old-named registration files of a folder, by name. None when it is not there. */
function oldFiles(dir: string): OldFile[] {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names.sort().flatMap((name) => {
    const match = OLD_FILE.exec(name)
    const was = `${BEFORE}${match?.[1]}`
    const now = match ? respelled(was) : null
    return match && now ? [{ file: join(dir, name), was, now, ext: match[2]! }] : []
  })
}

/** The registration files the registry holds for an id under its new name. */
function twinsOf(registry: string, id: string): string[] {
  return EXTENSIONS.map((ext) => join(registry, `${id}.${ext}`)).filter((file) => existsSync(file))
}

/** One old file made the new one, unless a twin at least as new is there. Answers whether the old one was used. */
function bring(registry: string, one: OldFile, from: string, say: Log): boolean {
  const body = readFileSync(one.file, 'utf8')
  const time = mtime(one.file)
  const twins = twinsOf(registry, one.now)
  const newest = twins.reduce((best, twin) => Math.max(best, mtime(twin)), -Infinity)
  if (twins.length > 0 && time <= newest) return false
  for (const twin of twins) renameSync(twin, aside(twin, '.replaced'))
  writeLike(join(registry, `${one.now}.${one.ext}`), body, time)
  say(`renamed registration ${from} → ${one.now}${twins.length ? `, over an older ${one.now} (set aside as .replaced)` : ''}`)
  return true
}

/** Each file on its own: one that cannot be read is said and left for the next start. Answers whether it went well. */
function each(one: OldFile, say: Log, run: () => void): boolean {
  try {
    run()
    return true
  } catch (error) {
    say(`could not migrate registration ${one.file}: ${(error as Error).message}`)
    return false
  }
}

/** The modules on record as uninstalled here (`uninstalled_modules`, `server/modules/uninstall.ts`); none before that table is made. */
function uninstalledIds(db: Database): ReadonlySet<string> {
  const made = db.query("select 1 from sqlite_master where type = 'table' and name = 'uninstalled_modules'").get() !== null
  return new Set(made ? db.query<{ id: string }, []>('select id from uninstalled_modules').all().map((row) => row.id) : [])
}

/** `uninstalled` is the modules on record as uninstalled here. */
export function migrateRegistrations(env: Env, say: Log, uninstalled: ReadonlySet<string> = new Set()): void {
  const registry = modulesDir(env)
  /* Read before anything below writes a registration under the new name. */
  const before = uninstalled.size > 0 || usedBefore(registry)
  for (const one of oldFiles(registry)) {
    each(one, say, () => {
      if (!bring(registry, one, one.was, say)) say(`kept registration ${one.now}; the older ${one.was} is set aside`)
      /* The old file in the registry is set aside, never deleted. */
      renameSync(one.file, aside(one.file, '.migrated'))
    })
  }
  copyFormerHome(registry, formerRegistryDir(env), before, uninstalled, say)
}

/* ---- the retired home: copied from once per id ---- */

/**
 * The ids the retired home's registrations were settled for: brought here, or taken as removed by the
 * person. An id in it is never copied again, however its registration went — Uninstall, a file deleted
 * by hand, a host older than Uninstall — which is why it is a record of what was brought rather than a
 * mark Uninstall leaves. Written by this file alone, beside the registrations it is about: a registry
 * pointed elsewhere (`KEHIKOT_MODULES_DIR`) has its own. Its name has no extension a registration has.
 */
const RECORD = '.former-registrations'

/** The record: the ids, `null` when there is none, `'unreadable'` when it says nothing usable. */
function settledIn(registry: string): ReadonlySet<string> | 'unreadable' | null {
  let text: string
  try {
    text = readFileSync(join(registry, RECORD), 'utf8')
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable'
  }
  try {
    const { settled } = JSON.parse(text) as { settled?: unknown }
    return Array.isArray(settled) ? new Set(settled.filter((id): id is string => typeof id === 'string')) : 'unreadable'
  } catch {
    return 'unreadable'
  }
}

function settle(registry: string, ids: ReadonlySet<string>): void {
  writeLike(join(registry, RECORD), `${JSON.stringify({ settled: [...ids].sort() }, null, 2)}\n`, Date.now())
}

/** Whether a registry has been used under the new name: it holds a registration that carries it. */
function usedBefore(registry: string): boolean {
  let names: string[]
  try {
    names = readdirSync(registry)
  } catch {
    return false
  }
  return names.some((name) => name.startsWith(AFTER) && /\.(json|ya?ml)$/.test(name))
}

/**
 * The retired home's registrations, each id copied at most once.
 *
 * ## With a record
 *
 * An id in it is left alone; one not in it is new here (an old file that appeared since) and copied,
 * unless the person uninstalled that module.
 *
 * ## Without one
 *
 * Every host before the record copied ALL of them on every start, so on a machine such a host has run
 * on, one that is not registered now was removed since: it is not copied. That a host ran here is read
 * off what it leaves: a registration under the new name, or an uninstall on record. With neither — a
 * machine that has only the old folder — this is the first migration, and everything is copied.
 *
 * Wrong when modules were registered under the new name and no host ever copied the old ones: those
 * are left out, named once in the log, and can be installed from the modules list or copied by hand.
 * Wrong the other way when everything was removed by hand, or by a host before Uninstall: they come
 * back once, and Uninstall then holds. A record that does not read is a record: nothing is copied.
 *
 * The record is written before the first copy, so a machine whose record cannot be written copies
 * nothing, and a migration cut short is finished by the next start.
 */
function copyFormerHome(registry: string, home: string, before: boolean, uninstalled: ReadonlySet<string>, say: Log): void {
  const olds = oldFiles(home)
  if (olds.length === 0) return
  const record = settledIn(registry)
  const known = record instanceof Set ? record : new Set<string>()
  const removed = record === 'unreadable' || (record === null && before)
  const left = [...new Set(olds.map((one) => one.now))].filter(
    (id) => !known.has(id) && (removed || uninstalled.has(id)) && twinsOf(registry, id).length === 0,
  )
  /* What is settled as this begins: two old files of one id are both looked at. */
  const settled = new Set([...known, ...left])
  if (!(record instanceof Set) || left.length > 0) settle(registry, settled)
  if (left.length > 0) {
    say(
      `left ${left.join(', ')} unregistered: ${home} still holds registrations from before the rename, and they were removed from this computer since. `
        + `Install one from the modules list to have it again, or copy its old file to ${registry} as <id>.json.`,
    )
  }
  const now = new Set(settled)
  for (const one of olds) {
    if (settled.has(one.now)) continue
    if (!each(one, say, () => void bring(registry, one, `${one.was} (from ${home})`, say))) continue
    if (now.has(one.now)) continue
    now.add(one.now)
    settle(registry, now)
  }
}

/* ---- 2. projects ---- */

export function migrateProject(root: string, say: Log): void {
  /* Gone, or a ghost an older host left at the path (`projectRoot.ts`): nothing to migrate, nothing written. */
  if (!projectRootExists(root)) return
  copyHostData(root, say)
  respellKehikot(root, say)
  respellDataVersions(root, say)
}

/** `.kehikot/roadmap/{epics,state}` → the host's folder (`.kehikot/host/`), copied into a temporary sibling and renamed into place. */
function copyHostData(root: string, say: Log): void {
  for (const name of ['epics', 'state']) {
    const before = join(root, KEHIKOT_DIR, 'roadmap', name)
    const now = join(hostRoot(root), name)
    if (existsSync(now) || !isDir(before)) continue
    const tmp = `${now}.copying`
    /* Inside the project, never the project (`projectRoot.ts`). */
    if (!makeUnderRoot(root, dirname(now))) return
    cpSync(before, tmp, { recursive: true, force: true })
    renameSync(tmp, now)
    say(`copied ${before} → ${now}`)
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

/** The fields of a container in `kehikot.json` that hold a module id, and nothing else. */
const ID_FIELD = /("(?:module|promptFor)"\s*:\s*")(roadmap\.[a-z0-9.-]+)(")/g

interface FileContainer {
  module?: unknown
  promptFor?: unknown
}

export function respellKehikot(root: string, say: Log): void {
  const file = kehikotFile(root)
  if (!file) return
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return
  }
  if (!text.includes(`"${BEFORE}`)) return

  /* In place, so the file keeps its layout and every other character. */
  let count = 0
  const swapped = text.replace(ID_FIELD, (whole, open: string, id: string, close: string) => {
    const now = respelled(id)
    if (!now) return whole
    count++
    return `${open}${now}${close}`
  })
  if (count === 0) return
  let parsed: { kehikot?: Array<{ containers?: FileContainer[] }> }
  try {
    parsed = JSON.parse(swapped)
  } catch {
    say(`left ${file} as it is: it does not read as JSON, so its module ids from before the rename were not respelled`)
    return
  }

  /* One kehikko holding a module under both names: the new one is kept, the
     old container dropped, and the file written whole. */
  const twice = (parsed.kehikot ?? []).some((k) => {
    const ids = (k.containers ?? []).map((c) => c.module)
    return new Set(ids).size !== ids.length
  })
  if (twice) {
    const original = JSON.parse(text) as typeof parsed
    let dropped = 0
    for (const k of original.kehikot ?? []) {
      const have = new Set((k.containers ?? []).map((c) => c.module))
      k.containers = (k.containers ?? []).filter((c) => {
        const now = typeof c.module === 'string' ? respelled(c.module) : null
        if (now && have.has(now)) {
          dropped++
          return false
        }
        return true
      })
      for (const c of k.containers) {
        const m = typeof c.module === 'string' ? respelled(c.module) : null
        if (m) c.module = m
        const p = typeof c.promptFor === 'string' ? respelled(c.promptFor) : null
        if (p) c.promptFor = p
      }
    }
    writeAtomic(file, `${JSON.stringify(original, null, 2)}\n`)
    say(`respelled module ids from before the rename in ${file}, dropping ${dropped} container(s) already there under the new name`)
    return
  }
  writeAtomic(file, swapped)
  say(`respelled ${count} module id(s) from before the rename in ${file}`)
}

export function respellDataVersions(root: string, say: Log): void {
  const file = dataVersionsFile(root)
  if (!file) return
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const entries = Object.entries(raw as Record<string, unknown>)
  if (!entries.some(([id]) => respelled(id))) return
  const out: Record<string, unknown> = {}
  for (const [id, value] of entries) if (!respelled(id)) out[id] = value
  let count = 0
  for (const [id, value] of entries) {
    const now = respelled(id)
    if (!now) continue
    count++
    const held = out[now]
    /* The higher number wins: it never goes down (see `dataVersions.ts`). */
    out[now] = typeof held === 'number' && typeof value === 'number' ? Math.max(held, value) : (held ?? value)
  }
  writeAtomic(file, `${JSON.stringify(out, null, 2)}\n`)
  say(`respelled ${count} module id(s) from before the rename in ${file}`)
}

/* ---- the one sentence it cannot fix ---- */

/**
 * For `look` in `discover.ts`: the sentence for a registration file from before
 * the rename whose program calls itself by the new name — one written after
 * this host started, by a module checkout from before the rename. Null for any
 * other mismatch, which keeps the ordinary sentence.
 */
export function formerRegistration(registration: { id: string; url: string; file: string }, calls: string): string | null {
  if (respelled(registration.id) !== calls) return null
  const name = basename(registration.file)
  const ext = /\.(json|ya?ml)$/i.exec(name)?.[0] ?? '.json'
  return (
    `The registration ${name} in ${dirname(registration.file)} is from before Kehikot was renamed: the program at ${registration.url} is ${calls}. `
    + `Rename the file to ${calls}${ext}; Kehikot also renames it the next time it starts.`
  )
}
