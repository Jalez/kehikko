import { tidyUrl } from './cpuProfile.ts'

/**
 * Which timers this host runs and how long each one's callback holds the loop, for a performance recording
 * (Jalez/kehikko#611: stalls every ~30 s whose "last doing" varies point at a timer or the collector, not a route).
 *
 *  - **Intervals, always listed.** `installTimerBooks` (once, at the host's start) puts a thin wrapper on
 *    `setInterval`/`clearInterval`: it notes where each interval was made and its period, and while no recording
 *    runs its callback costs one boolean check more. The long-lived intervals are made at start, so a list begun
 *    only when a recording starts would miss exactly them.
 *  - **Timeouts, only while recording.** `setTimeout` is wrapped from a recording's start to its end and given back
 *    as it was.
 *  - **The time**: each callback's synchronous run, timed with `performance.now()`, by where the timer was made.
 *    What it starts after an `await` is not in it (the profile has that).
 *
 * A site is the first frame outside this file, said as the profile says frames (`tidyUrl`): a function and a file
 * relative to the app, never a path under a home folder.
 */

export interface TimerRow {
  /** `fn (file:line)` of the code that made the timer. */
  site: string
  kind: 'interval' | 'timeout'
  /** An interval's period in ms; a timeout's longest delay. */
  everyMs: number
  /** Live intervals made here, now. */
  live: number
  fires: number
  totalMs: number
  maxMs: number
}

interface Book {
  site: string
  kind: TimerRow['kind']
  everyMs: number
  live: number
  fires: number
  totalMs: number
  maxMs: number
}

type Fn = (...args: unknown[]) => unknown

let appRoot: string | null = null
let installed = false
let recording = false
const books = new Map<string, Book>()
const liveIntervals = new Map<unknown, Book>()
const original = { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, setTimeout: globalThis.setTimeout }

const FRAME = /at (?:(.+?) \()?(.+?):(\d+):\d+\)?$/

/** Where the timer was made: the first frame that is not this file's. */
export function siteOf(stack: string | undefined, root: string | null): string {
  for (const line of (stack ?? '').split('\n').slice(1)) {
    const match = FRAME.exec(line.trim())
    if (!match) continue
    const [, fn, url, lineNo] = match
    /* The runtime's own frames (`new Promise (native:1)`) made nothing: the code that called them did. */
    if (!url || url === 'native' || url.includes('timerBooks')) continue
    return `${fn || '(anonymous)'} (${tidyUrl(url, root)}:${lineNo})`
  }
  return '(unknown)'
}

function bookFor(kind: Book['kind'], everyMs: number): Book {
  const site = siteOf(new Error().stack, appRoot)
  const key = `${kind}\u0000${site}\u0000${kind === 'interval' ? everyMs : ''}`
  let book = books.get(key)
  if (!book) {
    book = { site, kind, everyMs, live: 0, fires: 0, totalMs: 0, maxMs: 0 }
    books.set(key, book)
  }
  if (kind === 'timeout') book.everyMs = Math.max(book.everyMs, everyMs)
  return book
}

function timed(book: Book, fn: Fn): Fn {
  return function (this: unknown, ...args: unknown[]) {
    if (!recording) return fn.apply(this, args)
    const from = performance.now()
    try {
      return fn.apply(this, args)
    } finally {
      const ms = performance.now() - from
      book.fires++
      book.totalMs += ms
      if (ms > book.maxMs) book.maxMs = ms
    }
  }
}

/** Put the interval wrapper in place; once, at the host's start. */
export function installTimerBooks(root: string | null): void {
  appRoot = root
  if (installed) return
  installed = true
  const wrapped = function (fn: Fn, ms?: number, ...args: unknown[]) {
    if (typeof fn !== 'function') return (original.setInterval as unknown as Fn)(fn, ms, ...args)
    const book = bookFor('interval', Number(ms) || 0)
    book.live++
    const handle = (original.setInterval as unknown as Fn)(timed(book, fn), ms, ...args)
    liveIntervals.set(handle, book)
    return handle
  }
  globalThis.setInterval = Object.assign(wrapped, original.setInterval) as unknown as typeof setInterval
  globalThis.clearInterval = ((handle: unknown) => {
    const book = liveIntervals.get(handle)
    if (book) {
      book.live--
      liveIntervals.delete(handle)
    }
    return (original.clearInterval as unknown as Fn)(handle)
  }) as typeof clearInterval
}

/** A recording starts: counts from zero, and timeouts are noted until `stopTimerBooks`. */
export function startTimerBooks(): void {
  for (const book of books.values()) {
    book.fires = 0
    book.totalMs = 0
    book.maxMs = 0
    if (book.kind === 'timeout') book.everyMs = 0
  }
  recording = true
  const wrapped = function (fn: Fn, ms?: number, ...args: unknown[]) {
    if (typeof fn !== 'function') return (original.setTimeout as unknown as Fn)(fn, ms, ...args)
    return (original.setTimeout as unknown as Fn)(timed(bookFor('timeout', Number(ms) || 0), fn), ms, ...args)
  }
  globalThis.setTimeout = Object.assign(wrapped, original.setTimeout) as unknown as typeof setTimeout
}

/** The recording ended: `setTimeout` as it was, and the rows, the costliest first. */
export function stopTimerBooks(): { installed: boolean; rows: TimerRow[] } {
  recording = false
  globalThis.setTimeout = original.setTimeout
  const rows = [...books.values()]
    .filter((one) => one.fires > 0 || one.live > 0)
    .map((one) => ({ site: one.site, kind: one.kind, everyMs: one.everyMs, live: one.live, fires: one.fires, totalMs: Math.round(one.totalMs * 10) / 10, maxMs: Math.round(one.maxMs * 10) / 10 }))
    .sort((a, b) => b.totalMs - a.totalMs || b.fires - a.fires)
  for (const [key, one] of books) if (one.kind === 'timeout') books.delete(key)
  return { installed, rows }
}

/** Whether a recording is noting timers now. */
export const timerBooksRecording = (): boolean => recording
