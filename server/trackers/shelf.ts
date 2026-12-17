import { renameSync, writeFileSync } from 'node:fs'
import { readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { LIMITS, trackerRowSchema, type TrackerRow } from 'kehikot-module-protocol'
import { z } from 'zod'

import { hostPath } from '../base/hostData.ts'
import { makeUnderRoot } from '../base/projectRoot.ts'
import { fileSchema, type FileStored } from './stored.ts'

/**
 * Where a project's tracker reading is kept on disk, and how: one file, `tracker-reading.json`, in the host's folder.
 *
 * A row's `detail` (description, files, comments) is never kept: it is the text of an item somebody has open, read
 * again when it is opened (`detailFor`), and it was most of the bytes (10 MB in a big project, 2 MB without).
 *
 * Nothing here runs on a read's path. `ReadingWriter.write` is called from the reading's held-back write (`Later`, at
 * most once per `READING_SAVE_MS`) and writes asynchronously, and only when something besides the times a read moves
 * changed (those wait in memory for the next real change, or the way out). `writeNow` is the way out (`flushWrites`),
 * the one place it writes synchronously. Measured on a 2,000-row reading: serialising it is ~1 ms on the loop, its
 * print without times ~10 ms, and writing it ~1 ms, so one file costs less than working out which of many changed did.
 * A file an older host wrote with the rows' detail is read as it is, and written without it. `loadReading` checks the rows
 * a few at a time, letting the loop breathe between them.
 *
 * Between #620 and this, the reading was a folder of files (`tracker-reading/`, a meta and 16 buckets per
 * repository). That folder is a cache: it is not read, and the first write takes it away.
 */

/** The file, in the host's folder. Also what an older host reads: the same shape (`fileSchema`). */
export const FILE = 'tracker-reading.json'
/** The folder of files the reading was kept in between #620 and the one file again: never read, taken away. */
export const SHELF = 'tracker-reading'

const IGNORE_HEAD = `# What the host last read from GitHub and GitLab for this project. A cache:
# nothing is lost by deleting it.`
const IGNORED = [`${SHELF}/`, FILE, `${FILE}.tmp`]

/** The reading's file in a project, or null where there is no project. */
export function readingFile(projectPath: string): string | null {
  return hostPath(projectPath, FILE)
}

/** Let timers and I/O run between two pieces of work on the loop. */
const breathe = (): Promise<void> => new Promise((done) => setImmediate(done))

/** A row as it is kept: without its detail. */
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

/** Each reading's timeless text, worked out once: the reader compares it when a read lands, and the writer again when it writes. */
const timelessKept = new WeakMap<FileStored, string>()

/**
 * The reading without the times a read moves however little it found, in key order (~10 ms at 2,000 rows): THE rule
 * for "did the reading change". The writer writes only when it moved, and the reader moves `changedAt`
 * (`context.tracker.changedAt`, protocol 2.185.0) only when it moved. Kept per reading object, which a read replaces
 * whole; the only change made in place is to `at`, which this leaves out.
 */
export function timelessOf(stored: FileStored): string {
  const kept = timelessKept.get(stored)
  if (kept !== undefined) return kept
  const text = sortedJson({
    ...stored,
    at: null,
    fullAt: null,
    sources: stored.sources.map(({ at: _at, listedAt: _listed, wholeAt: _whole, ...source }) => source),
    rows: stored.rows.map((row) => ({ ...shelved(row), readAt: undefined })),
  })
  timelessKept.set(stored, text)
  return text
}

/**
 * When what a reading holds last changed (`context.tracker.changedAt`, protocol 2.185.0), with its timeless text then.
 * In memory only: after a restart it starts at the loaded reading's `at`.
 */
export interface Changed {
  changedAt: string | null
  timeless: string | null
}
export const UNCHANGED: Changed = { changedAt: null, timeless: null }

/**
 * After a reading was replaced: `changedAt` moves to its `at` when what it holds is not what it held (`timelessOf`, the
 * comparison its file is written by), and stays where it was when only its times moved, so no module asks
 * `tracker.get` again for a read that found nothing new.
 */
export function changedAfter(was: Changed, stored: FileStored): Changed {
  if (stored.at === null) return UNCHANGED
  const timeless = timelessOf(stored)
  return timeless === was.timeless && was.changedAt !== null ? was : { changedAt: stored.at, timeless }
}

/** The reading as written, and without its times (`timelessOf`). */
function textsOf(stored: FileStored): { full: () => string; timeless: () => string } {
  return {
    full: () => `${JSON.stringify({ ...stored, rows: stored.rows.map(shelved) })}\n`,
    timeless: () => timelessOf(stored),
  }
}

/** How many rows are checked against the protocol's schema before the loop is let breathe. */
const CHECKED_AT_ONCE = 50
const outline = fileSchema.extend({ rows: z.array(z.unknown()).max(LIMITS.TRACKER_ROWS * 2) })

/**
 * The project's reading as kept, or null when there is none to read (or it will not read: a cache to rebuild, not a
 * verdict to keep). The rows are checked a few at a time.
 */
export async function loadReadingFile(projectPath: string): Promise<FileStored | null> {
  const file = readingFile(projectPath)
  if (!file) return null
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
  const listed = outline.safeParse(raw)
  if (!listed.success) return null
  const rows: TrackerRow[] = []
  for (let at = 0; at < listed.data.rows.length; at += CHECKED_AT_ONCE) {
    await breathe()
    const some = z.array(trackerRowSchema).safeParse(listed.data.rows.slice(at, at + CHECKED_AT_ONCE))
    if (!some.success) return null
    rows.push(...some.data)
  }
  return { ...listed.data, rows }
}

/** A folder gone under a write (the project removed): nothing to keep it for, and nothing to say. */
const gone = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

/**
 * Writes one project's reading: only when its content changed apart from the times a read moves (those wait for the
 * next real change, or the way out). Writes run one after another; a failure is said to `log`, and the next write
 * tries again.
 */
export class ReadingWriter {
  readonly #project: string
  readonly #log: (line: string) => void
  /** What the file holds, without its times and as written; null: not known. */
  #timeless: string | null = null
  #full: string | null = null
  #ready = false
  #chain: Promise<void> = Promise.resolve()
  /** Moved by `writeNow`: a write asked for before it puts nothing in place, since what the way out wrote is newer. */
  #generation = 0

  constructor(projectPath: string, log: (line: string) => void) {
    this.#project = projectPath
    this.#log = log
  }

  /** What was loaded is what the file holds: the same is not written again. */
  loaded(stored: FileStored): void {
    const texts = textsOf(stored)
    this.#timeless = texts.timeless()
    this.#full = texts.full()
  }

  /** Every write asked for so far has finished. */
  async settled(): Promise<void> {
    await this.#chain
  }

  /** Write it if it changed apart from its times, off the loop's path, after any write already running. True when its times were left unwritten. */
  write(stored: FileStored): Promise<boolean> {
    const generation = this.#generation
    const done = this.#chain
      .then(() => this.#write(stored, () => generation === this.#generation))
      .catch((error: unknown) => {
        this.#timeless = this.#full = null
        if (!gone(error)) this.#log(`kehikko: the tracker reading could not be written: ${(error as Error).message}`)
        return true
      })
    this.#chain = done.then(() => undefined)
    return done
  }

  /** The file, its folder made when first needed, with its ignore lines beside it. Null: no project, or one that cannot be written. */
  async #file(): Promise<string | null> {
    const file = readingFile(this.#project)
    if (!file) return null
    if (this.#ready) return file
    if (!makeUnderRoot(this.#project, dirname(file))) return null
    await ignored(dirname(file))
    await rm(join(dirname(file), SHELF), { recursive: true, force: true }).catch(() => undefined)
    this.#ready = true
    return file
  }

  async #write(stored: FileStored, still: () => boolean): Promise<boolean> {
    if (!still()) return true
    const texts = textsOf(stored)
    const timeless = texts.timeless()
    if (timeless === this.#timeless) return true
    const file = await this.#file()
    if (!file) return false
    const full = texts.full()
    await writeFile(`${file}.tmp`, full)
    if (!still()) {
      await unlink(`${file}.tmp`).catch(() => undefined)
      return true
    }
    await rename(`${file}.tmp`, file).catch(async (error: unknown) => {
      await unlink(`${file}.tmp`).catch(() => undefined)
      throw error
    })
    this.#timeless = timeless
    this.#full = full
    return false
  }

  /** The way out: the reading, times included, written now when it differs from what was written. */
  writeNow(stored: FileStored): void {
    const file = readingFile(this.#project)
    if (!file || !makeUnderRoot(this.#project, dirname(file))) return
    this.#generation += 1
    const texts = textsOf(stored)
    const full = texts.full()
    if (full === this.#full) return
    writeFileSync(`${file}.exit.tmp`, full)
    renameSync(`${file}.exit.tmp`, file)
    this.#full = full
    this.#timeless = texts.timeless()
  }
}

/** The file is a cache: an ignore line beside it. A courtesy; a read-only folder loses nothing. */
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
