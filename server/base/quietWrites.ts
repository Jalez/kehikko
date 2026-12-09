import { readFileSync, renameSync, writeFileSync } from 'node:fs'

/**
 * No change → no write.
 *
 * Work machines run antivirus that scans every file that changes, and `frame.sqlite`'s WAL, a project's
 * tracker reading and the GitHub cache are files. A host that rewrote them on every MCP call, every
 * re-posted Inbox list and every tracker refresh — with the same contents and a new time — kept a scanner
 * busy for nothing. So, everywhere this host keeps something:
 *
 *  - What is the same as what is held is not written again: an upsert updates only when a column it
 *    carries differs (`changedOnly`), a file is written only when its text differs (`writeIfChanged`,
 *    `LastWritten`).
 *  - A time that moves on every call ("last used", "last heard") is held in memory, read from there, and
 *    written at most once per `STAMP_FLUSH_MS` and on the way out (`Stamps`).
 *  - A real change that comes often is written at once when nothing was written lately, and otherwise
 *    once at the end of the wait (`Later`), and on the way out.
 *
 * "On the way out" is `flushWrites`: run on `exit`, which `process.exit` and the end of the event loop
 * both reach; the server turns its stopping signals into an exit so that they reach it too.
 */

/** How long a time that moves on every call may wait in memory before it is written. */
export const STAMP_FLUSH_MS = 10 * 60_000

const waiting = new Set<Later>()
let hooked = false
let flushingAll = false

/** Make every write held back now. Each is its own: one that fails (its database closed, its folder gone) does not stop the rest. */
export function flushWrites(): void {
  flushingAll = true
  try {
    for (const one of [...waiting]) one.flush()
  } finally {
    flushingAll = false
  }
}

/**
 * Whether the write being made is part of `flushWrites` — the way out, where nothing asynchronous will
 * finish. A write otherwise made off the loop (the tracker reading's shards) is made at once then.
 */
export function flushingNow(): boolean {
  return flushingAll
}

function hook(): void {
  if (hooked) return
  hooked = true
  process.on('exit', flushWrites)
}

/**
 * The `where` of an upsert's `do update` that skips the update when none of `columns` would change:
 * `on conflict (…) do update set a = excluded.a ${changedOnly('t', ['a'])}`. A row that would stay as it
 * is is not written, and `.changes` is 0.
 */
export function changedOnly(table: string, columns: readonly string[]): string {
  return `where ${columns.map((column) => `${table}.${column} is not excluded.${column}`).join(' or ')}`
}

/**
 * Write `text` to `file` — beside it at `tmp`, then renamed over it — only when the file does not already
 * hold exactly that: what `last` remembers writing there when given (a big file is not read back), else
 * what is on disk. True when it wrote. The folder must be there; making it is the caller's (some may only
 * be made under a project's root).
 */
export function writeIfChanged(file: string, text: string, options: { tmp?: string; last?: LastWritten } = {}): boolean {
  if (options.last) {
    if (!options.last.changed(file, text)) return false
  } else {
    try {
      if (readFileSync(file, 'utf8') === text) return false
    } catch {
      /* Not there yet, or not readable: written. */
    }
  }
  const tmp = options.tmp ?? `${file}.tmp`
  try {
    writeFileSync(tmp, text)
    renameSync(tmp, file)
  } catch (error) {
    options.last?.forget(file)
    throw error
  }
  return true
}

/**
 * What was last written under each key, to tell a real change from the same thing said again without
 * reading the file back. `changed` remembers what it is given.
 */
export class LastWritten<K = string> {
  #last = new Map<K, string>()

  /** Whether `text` differs from what `key` last held; it is what `key` holds from now on. */
  changed(key: K, text: string): boolean {
    if (this.#last.get(key) === text) return false
    this.#last.set(key, text)
    return true
  }

  /** What `key` holds is not known: the next `changed` says true. */
  forget(key: K): void {
    this.#last.delete(key)
  }
}

/**
 * A write held back. `due()`: something real is waiting — written at once when nothing was written in the
 * last `everyMs` (`leading`), else at the end of the wait. `pend()`: something is waiting that is not worth
 * a write of its own — it goes with the next one, or on the way out. `flush()` writes now, if anything
 * waits. A write that throws is said once to `log` and dropped: what it held is still in memory.
 */
export class Later {
  readonly #write: () => void
  readonly #everyMs: number
  readonly #leading: boolean
  readonly #now: () => number
  readonly #log: (line: string) => void
  #pending = false
  #timer: ReturnType<typeof setTimeout> | null = null
  #last = Number.NEGATIVE_INFINITY

  constructor(
    write: () => void,
    options: { everyMs?: number; leading?: boolean; now?: () => number; log?: (line: string) => void } = {},
  ) {
    this.#write = write
    this.#everyMs = options.everyMs ?? STAMP_FLUSH_MS
    this.#leading = options.leading ?? true
    this.#now = options.now ?? Date.now
    this.#log = options.log ?? ((line) => console.warn(line))
  }

  /** Whether something waits to be written. */
  get pending(): boolean {
    return this.#pending
  }

  due(): void {
    this.pend()
    if (this.#timer) return
    const wait = this.#leading ? Math.max(0, this.#last + this.#everyMs - this.#now()) : this.#everyMs
    if (wait === 0) return this.flush()
    if (!Number.isFinite(wait)) return
    this.#timer = setTimeout(() => this.flush(), wait)
    this.#timer.unref?.()
  }

  pend(): void {
    this.#pending = true
    waiting.add(this)
    hook()
  }

  flush(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    waiting.delete(this)
    if (!this.#pending) return
    this.#pending = false
    this.#last = this.#now()
    try {
      this.#write()
    } catch (error) {
      /* A database closed before the way out (a test's) has nobody left to keep anything for. */
      if (/closed database/i.test((error as Error).message)) return
      this.#log(`kehikko: a held-back write could not be made: ${(error as Error).message}`)
    }
  }

  /** Nothing waiting is written: what it was for is gone. */
  drop(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#pending = false
    waiting.delete(this)
  }
}

/**
 * Times that move on every call — when a key was last used — held in memory and written together at most
 * once per `everyMs` and on the way out. `at` is what a reader uses in place of the stored time: the later
 * of the two.
 */
export class Stamps<K = string> {
  #held = new Map<K, number>()
  readonly #later: Later

  constructor(write: (held: ReadonlyMap<K, number>) => void, options: { everyMs?: number; log?: (line: string) => void } = {}) {
    this.#later = new Later(
      () => {
        const held = this.#held
        this.#held = new Map()
        write(held)
      },
      { ...options, leading: false },
    )
  }

  touch(key: K, at: number): void {
    if ((this.#held.get(key) ?? Number.NEGATIVE_INFINITY) >= at) return
    this.#held.set(key, at)
    this.#later.due()
  }

  /** The time a reader uses: the one held here when it is later than the stored one. */
  at(key: K, stored: number): number {
    const held = this.#held.get(key)
    return held !== undefined && held > stored ? held : stored
  }

  /** The time held here for `key`, if any. */
  held(key: K): number | undefined {
    return this.#held.get(key)
  }

  flush(): void {
    this.#later.flush()
  }

  /** `key` is gone: nothing held for it is written. */
  forget(key: K): void {
    this.#held.delete(key)
  }
}
