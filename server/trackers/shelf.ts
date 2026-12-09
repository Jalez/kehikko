import { renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { LIMITS, trackerRowSchema, type TrackerRow } from 'kehikot-module-protocol'
import { z } from 'zod'

import { hostPath } from '../base/hostData.ts'
import { makeUnderRoot } from '../base/projectRoot.ts'
import { LastWritten } from '../base/quietWrites.ts'
import { rowIdentity } from './identity.ts'
import { sourceKey } from './sources.ts'
import { fileSchema, VERSION, type FileStored } from './stored.ts'

/**
 * Where a project's tracker reading is kept on disk, and how — the reading's shelf.
 *
 * It was one file, `tracker-reading.json`: every row of every source, with every detail anybody had
 * open, about 10 MB in a big project. Loading it parsed all of it on the loop (78 ms), and every read
 * compared all of it with what was kept (15 ms) and wrote all of it again for one changed row.
 *
 * Now it is a folder, `tracker-reading/`, beside the old file:
 *
 *  - `reading.json`: everything but the rows — when it was read, the sources, the asked refs, the
 *    boards and branch names — and the names of the row files.
 *  - `rows.<repository>.<n>.json`: the rows of one repository, in `BUCKETS` files by each row's
 *    identity, so a change to one item rewrites one small file and not the reading.
 *
 * A row's `detail` (description, files, comments) is never shelved: it is the text of an item
 * somebody has open, read again when it is opened (`detailFor`), and it was most of the bytes.
 *
 * Nothing here runs on a read's path. `ShelfWriter.write` is called from the reading's held-back
 * write (`Later`, at most once per `READING_SAVE_MS`), works out which files changed apart from their
 * times, and writes only those, asynchronously; `writeNow` is the way out (`flushWrites`), the one
 * place it writes synchronously. `loadShelf` reads a file at a time, letting the loop breathe between
 * them. An old `tracker-reading.json` is read once, when there is no shelf yet, and kept as it was.
 */

/** The folder, under the host's folder in the project. */
export const SHELF = 'tracker-reading'
/** The single file the reading was kept in before the shelf: read once, when there is no shelf, never written. */
export const OLD_FILE = `${SHELF}.json`
const META = 'reading.json'
/** How many files a repository's rows are spread over. */
export const BUCKETS = 16
export const SHELF_VERSION = 2

const SHARD_NAME = /^rows\.[a-z0-9.-]+\.json$/
const metaSchema = fileSchema.omit({ version: true, rows: true }).extend({
  version: z.literal(SHELF_VERSION),
  /** The row files, in the order the rows are read back. */
  shards: z.array(z.string().regex(SHARD_NAME)).max(LIMITS.TRACKER_ROWS * 2),
})
/** A row file's outline; its rows are checked a few at a time (`readShard`). */
const shardSchema = z.object({ rows: z.array(z.unknown()).max(LIMITS.TRACKER_ROWS * 2) })

const IGNORE_HEAD = `# What the host last read from GitHub and GitLab for this project. A cache:
# nothing is lost by deleting it.`
const IGNORED = [`${SHELF}/`, OLD_FILE, `${OLD_FILE}.tmp`]

/** The shelf's folder in a project, or null where there is no project. */
export function shelfDir(projectPath: string): string | null {
  return hostPath(projectPath, SHELF)
}

/**
 * What was on the shelf: the reading, the row files it was read from, whether it came from the old single file,
 * and each file's texts as read (as written, and without its times), so the same is not written again.
 */
export interface Shelved {
  stored: FileStored
  shards: string[]
  migrated: boolean
  texts: Map<string, { full: string; timeless: string }>
}

/** Let timers and I/O run between two pieces of work on the loop. */
const breathe = (): Promise<void> => new Promise((done) => setImmediate(done))

/** 32-bit FNV-1a, for spreading rows over files: stable across runs and machines. */
function fnv(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** The file a row is kept in: its repository, readable and made unique by a hash, and its bucket. */
export function shardOf(row: TrackerRow): string {
  const key = sourceKey(row)
  const slug = key.replace(/[^a-z0-9.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 60)
  return `rows.${slug}-${fnv(key).toString(36)}.${fnv(rowIdentity(row)) % BUCKETS}.json`
}

/** A row as it is shelved: without its detail. */
export function shelved(row: TrackerRow): TrackerRow {
  if (row.detail === undefined) return row
  const { detail: _detail, ...rest } = row
  return rest
}

/** JSON with every object's keys in order: a reading read back from disk and one built by a read say the same in the same words. */
export function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, one: unknown) =>
    one && typeof one === 'object' && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : one,
  )
}

/** The rows by the file each is kept in, in the order the files first appear. */
function shardsOf(rows: readonly TrackerRow[]): Map<string, TrackerRow[]> {
  const out = new Map<string, TrackerRow[]>()
  for (const row of rows) {
    const name = shardOf(row)
    const into = out.get(name)
    if (into) into.push(row)
    else out.set(name, [row])
  }
  return out
}

const metaOf = (stored: FileStored, shards: string[]) => {
  const { rows: _rows, version: _version, ...rest } = stored
  return { ...rest, version: SHELF_VERSION, shards }
}

/** The texts of one file: as written, and without the times a read moves however little it found. */
interface Texts {
  full: () => string
  timeless: () => string
}

function shardTexts(rows: readonly TrackerRow[]): Texts {
  return {
    full: () => `${sortedJson({ rows: rows.map(shelved) })}\n`,
    timeless: () => sortedJson({ rows: rows.map((row) => ({ ...shelved(row), readAt: undefined })) }),
  }
}

function metaTexts(meta: ReturnType<typeof metaOf>): Texts {
  return {
    full: () => `${sortedJson(meta)}\n`,
    timeless: () =>
      sortedJson({
        ...meta,
        at: null,
        fullAt: null,
        sources: meta.sources.map(({ at: _at, listedAt: _listed, wholeAt: _whole, ...source }) => source),
      }),
  }
}

/** Every file of the shelf for a reading, the meta last. */
function filesOf(stored: FileStored): { files: Map<string, Texts>; shards: string[] } {
  const byShard = shardsOf(stored.rows)
  const files = new Map<string, Texts>()
  for (const [name, rows] of byShard) files.set(name, shardTexts(rows))
  const shards = [...byShard.keys()]
  files.set(META, metaTexts(metaOf(stored, shards)))
  return { files, shards }
}

/**
 * The project's reading as shelved, or null when there is none to read (or it will not read: a cache to
 * rebuild, not a verdict to keep). A row file that will not read is left out: its rows are read again.
 */
export async function loadShelf(projectPath: string): Promise<Shelved | null> {
  const dir = shelfDir(projectPath)
  if (!dir) return null
  let text: string
  try {
    text = await readFile(join(dir, META), 'utf8')
  } catch {
    return loadOld(projectPath)
  }
  let meta: z.infer<typeof metaSchema>
  try {
    const parsed = metaSchema.safeParse(JSON.parse(text))
    if (!parsed.success) return null
    meta = parsed.data
  } catch {
    return null
  }
  const rows: TrackerRow[] = []
  const shards: string[] = []
  const texts: Shelved['texts'] = new Map([[META, { full: text, timeless: metaTexts(meta).timeless() }]])
  for (const name of meta.shards) {
    await breathe()
    const read = await readShard(join(dir, name))
    if (!read) continue
    rows.push(...read.rows)
    shards.push(name)
    await breathe()
    texts.set(name, { full: read.text, timeless: shardTexts(read.rows).timeless() })
  }
  const { shards: _shards, version: _version, ...rest } = meta
  return { stored: { ...rest, version: VERSION, rows: rows.slice(0, LIMITS.TRACKER_ROWS * 2) }, shards, migrated: false, texts }
}

/** How many rows are checked against the protocol's schema before the loop is let breathe. */
const CHECKED_AT_ONCE = 50

/** One row file's rows, checked a few at a time; null when it is gone or any of it will not read (its rows are read again). */
async function readShard(file: string): Promise<{ rows: TrackerRow[]; text: string } | null> {
  let raw: unknown
  let text: string
  try {
    text = await readFile(file, 'utf8')
    raw = JSON.parse(text)
  } catch {
    return null
  }
  const listed = shardSchema.safeParse(raw)
  if (!listed.success) return null
  const rows: TrackerRow[] = []
  for (let at = 0; at < listed.data.rows.length; at += CHECKED_AT_ONCE) {
    if (at > 0) await breathe()
    const some = z.array(trackerRowSchema).safeParse(listed.data.rows.slice(at, at + CHECKED_AT_ONCE))
    if (!some.success) return null
    rows.push(...some.data)
  }
  return { rows, text }
}

/**
 * The reading as the old single file kept it, read once when there is no shelf yet: the next write puts it on the
 * shelf, and the old file stays as it was (an older host may still read it). Parsed whole, once per project.
 */
async function loadOld(projectPath: string): Promise<Shelved | null> {
  const file = hostPath(projectPath, OLD_FILE)
  if (!file) return null
  try {
    const parsed = fileSchema.safeParse(JSON.parse(await readFile(file, 'utf8')))
    return parsed.success ? { stored: parsed.data, shards: [], migrated: true, texts: new Map() } : null
  } catch {
    return null
  }
}

/**
 * Write a file beside itself, then rename it over: a reader never sees half of it. False, and nothing put in
 * place, when `still` says the write was overtaken meanwhile (`writeNow`).
 */
async function put(file: string, text: string, still: () => boolean): Promise<boolean> {
  await writeFile(`${file}.tmp`, text)
  if (!still()) {
    await unlink(`${file}.tmp`).catch(() => undefined)
    return false
  }
  await rename(`${file}.tmp`, file)
  return true
}

/** A folder gone under a write (the project removed): nothing to keep it for, and nothing to say. */
const gone = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

/**
 * Writes one project's reading to its shelf: only the files whose content changed, apart from the times a
 * read moves however little it found (those wait for the next real change, or the way out). Writes run one
 * after another; a failure is said to `log` and forgotten, so the next write tries that file again.
 */
export class ShelfWriter {
  readonly #project: string
  readonly #log: (line: string) => void
  /** What each file holds without its times, and as written. */
  #timeless = new LastWritten()
  #full = new LastWritten()
  /** The row files the shelf holds now. */
  #onDisk = new Set<string>()
  #ready = false
  #chain: Promise<void> = Promise.resolve()
  /** Moved by `writeNow`: a write that started before it stops where it is. */
  #generation = 0
  /** Whether a write is between its first step and its last. */
  #running = false

  constructor(projectPath: string, log: (line: string) => void) {
    this.#project = projectPath
    this.#log = log
  }

  /** What was loaded is what the shelf holds: the same is not written again. */
  loaded(shelf: Shelved): void {
    for (const [name, texts] of shelf.texts) {
      this.#timeless.changed(name, texts.timeless)
      this.#full.changed(name, texts.full)
    }
    this.#onDisk = new Set(shelf.shards)
  }

  /** Every write asked for so far has finished. */
  async settled(): Promise<void> {
    await this.#chain
  }

  /**
   * Write what changed, off the loop's path: after any write already running. True when it left files
   * unwritten whose times alone may have moved — for the way out (`writeNow`).
   */
  write(stored: FileStored): Promise<boolean> {
    /* What it is asked to write is as of now: a `writeNow` after this call is newer, wherever this write is by then. */
    const generation = this.#generation
    const done = this.#chain
      .then(() => {
        this.#running = true
        return this.#write(stored, generation)
      })
      .catch((error: unknown) => {
        if (!gone(error)) this.#log(`kehikko: the tracker reading could not be written: ${(error as Error).message}`)
        return true
      })
      .finally(() => {
        this.#running = false
      })
    this.#chain = done.then(() => undefined)
    return done
  }

  /** The folder, made when first needed, with its ignore line beside it. Null: no project, or one that cannot be written. */
  async #dir(): Promise<string | null> {
    const dir = shelfDir(this.#project)
    if (!dir) return null
    if (this.#ready) return dir
    if (!makeUnderRoot(this.#project, dir)) return null
    await ignored(dirname(dir))
    this.#ready = true
    return dir
  }

  async #write(stored: FileStored, generation: number): Promise<boolean> {
    const dir = await this.#dir()
    if (!dir) return false
    /* Overtaken by `writeNow` while waiting: what it wrote is newer, and what is remembered is no longer sure. */
    const still = () => {
      if (generation === this.#generation) return true
      this.#timeless = new LastWritten()
      this.#full = new LastWritten()
      return false
    }
    const { files, shards } = filesOf(stored)
    const changed: string[] = []
    for (const [name, texts] of files) {
      if (this.#timeless.changed(name, texts.timeless())) changed.push(name)
      await breathe()
      if (!still()) return true
    }
    const stale = [...this.#onDisk].filter((name) => !files.has(name))
    if (!changed.length && !stale.length) return true
    /* Something real changed: the meta goes too, with the times it carries, after the rows it names. */
    const order = [...changed.filter((n) => n !== META), META]
    for (const [at, name] of order.entries()) {
      const text = files.get(name)!.full()
      if (!this.#full.changed(name, text)) continue
      try {
        if (!(await put(join(dir, name), text, still))) return true
      } catch (error) {
        /* This one and those after it were not written: the next write tries them again. */
        for (const left of order.slice(at)) {
          this.#timeless.forget(left)
          this.#full.forget(left)
        }
        throw error
      }
    }
    if (!still()) return true
    this.#onDisk = new Set(shards)
    for (const name of stale) {
      this.#timeless.forget(name)
      this.#full.forget(name)
      await unlink(join(dir, name)).catch(() => undefined)
    }
    return order.length < files.size
  }

  /**
   * The way out: every file whose text differs from what was written, times included, now. A write still
   * running is overtaken (`#generation`): everything is written, since what it remembers may not be on disk yet.
   */
  writeNow(stored: FileStored): void {
    const dir = shelfDir(this.#project)
    if (!dir || !makeUnderRoot(this.#project, dir)) return
    const running = this.#running
    this.#generation += 1
    const { files, shards } = filesOf(stored)
    for (const name of [...shards, META]) {
      const texts = files.get(name)!
      const text = texts.full()
      if (!this.#full.changed(name, text) && !running) continue
      const file = join(dir, name)
      writeFileSync(`${file}.exit.tmp`, text)
      renameSync(`${file}.exit.tmp`, file)
      this.#timeless.changed(name, texts.timeless())
    }
    for (const name of this.#onDisk) {
      if (files.has(name)) continue
      try {
        unlinkSync(join(dir, name))
      } catch {
        /* gone already */
      }
    }
    this.#onDisk = new Set(shards)
  }
}

/** The shelf and the old file are a cache: an ignore line for each beside them. A courtesy; a read-only folder loses nothing. */
async function ignored(hostDir: string): Promise<void> {
  const file = join(hostDir, '.gitignore')
  try {
    let text: string | null = null
    try {
      text = await readFile(file, 'utf8')
    } catch {
      /* not there yet */
    }
    if (text === null) return await writeFile(file, `${IGNORE_HEAD}\n${IGNORED.join('\n')}\n`)
    const lines = new Set(text.split('\n').map((line) => line.trim()))
    const missing = IGNORED.filter((line) => !lines.has(line))
    if (missing.length) await writeFile(file, `${text.replace(/\n?$/, '\n')}${IGNORE_HEAD}\n${missing.join('\n')}\n`)
  } catch {
    /* An ignore line is a courtesy. */
  }
}
