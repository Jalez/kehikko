import { printOf } from './repeats.ts'

/**
 * News told only when what its readers read has changed (#548).
 *
 * Some of this host's news is "may have moved": an Inbox report, a tracker read landing, a start's row,
 * any news of the map. Each wakes every reader of a kind (whose turn the steps are, the spaces' map) on
 * every page and every module, and each reader asks again — `steps.status` and `steps.list` per epic,
 * `spaces.*` — and is answered what it was answered a moment before. With a few agents at work that
 * was hundreds of reads a minute, every one of them unchanged (#548).
 *
 * So the host asks first, once, on the readers' behalf: `AskedReads` remembers each read a reader made
 * (per project, by what was asked) and `print` reads them all again and prints what they answer. The
 * news (`StepNews` with `settle`) is told only when that print is not the one told last. One read by the
 * host in place of one per reader, and none by any reader when nothing changed.
 *
 * A read nobody has asked for `ASKED_FOR_MS` is forgotten: no reader is waiting on it, and a reader that
 * comes later reads it fresh.
 */

/** How long a read is remembered after a reader last asked it. */
export const ASKED_FOR_MS = 10 * 60_000

export class AskedReads {
  readonly #asked = new Map<string, Map<string, { at: number; read: () => unknown }>>()
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  /** A reader asks: `read` is answered, and remembered under the project and `key` (what was asked) to be read again by `print`. */
  read<T>(root: string, key: string, read: () => T): T {
    let held = this.#asked.get(root)
    if (!held) this.#asked.set(root, (held = new Map()))
    held.set(key, { at: this.#now(), read })
    return read()
  }

  /* Prints of a project made one at a time (#548): a print asked while one is being made is made once after it, for
     everyone who asked meanwhile — never answered by the one already under way, which may have read before the news. */
  readonly #running = new Map<string, Promise<string>>()
  readonly #queued = new Map<string, Promise<string>>()

  /** What every remembered read of a project answers now, printed: one after another, a read that throws printed as such. */
  print(root: string): Promise<string> {
    const running = this.#running.get(root)
    if (!running) return this.#start(root)
    let queued = this.#queued.get(root)
    if (!queued) {
      queued = running
        .catch(() => '')
        .then(() => {
          this.#queued.delete(root)
          return this.#start(root)
        })
      this.#queued.set(root, queued)
    }
    return queued
  }

  #start(root: string): Promise<string> {
    const made: Promise<string> = this.#print(root).finally(() => {
      if (this.#running.get(root) === made) this.#running.delete(root)
    })
    this.#running.set(root, made)
    return made
  }

  async #print(root: string): Promise<string> {
    const held = this.#asked.get(root)
    if (!held) return ''
    const now = this.#now()
    const parts: string[] = []
    for (const [key, one] of [...held].sort(([a], [b]) => a.localeCompare(b))) {
      if (now - one.at > ASKED_FOR_MS) {
        held.delete(key)
        continue
      }
      const said = await Promise.resolve()
        .then(one.read)
        .then((answer) => JSON.stringify(answer) ?? 'undefined', () => 'failed')
      parts.push(`${key}\n${said}`)
    }
    if (held.size === 0) this.#asked.delete(root)
    return parts.length ? printOf(parts.join('\n\n')) : ''
  }
}

/**
 * The print last told, per key (a project): `changed` says whether a print is news, and remembers it when it is.
 * What `StepNews` (with `settle`) and the page's own reads (`reads` on `/host/watch`) both tell by (#548).
 */
export class Told {
  readonly #last = new Map<string, string>()

  changed(key: string, print: string): boolean {
    if (this.#last.get(key) === print) return false
    this.#last.set(key, print)
    return true
  }
}
