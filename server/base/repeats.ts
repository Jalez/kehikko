import { createHash } from 'node:crypto'

/**
 * Reads asked again and again and answered the same each time (#384, #548).
 *
 * Twice now Kehikot has ended up asking, or being asked, the same read hundreds of times a minute with
 * the same answer every time: the Inbox's adoption read and the tracker poll (#384), then `messages.read`,
 * `steps.list`/`steps.status` and a module's journey (#548). Each time the cause was news told when
 * nothing had changed, or a reader re-reading on a timer, and each time it was found by a person whose
 * computer had gone slow. This is the one place such a loop shows itself, whoever the caller is:
 *
 * - every answer this host gives (its own page's reads, a module's `/host/call` and `/host/server-ask`,
 *   a module page's call through its proxy) is seen here with its caller, what was asked and a short
 *   print of what was answered;
 * - a run of the same answer to the same read by the same caller, more than `REPEATS_MOST` times within
 *   `REPEAT_WINDOW_MS`, is said once a window (`told`): one line in the host's log;
 * - a different answer starts the run again: a read that is answered differently each time is a read
 *   somebody needs, however often.
 *
 * The scratch run (`dev/traffic-counts.drive.mjs` with CHECK=1, `test/traffic-counts.test.ts`) fails on
 * any such line, so a loop like these cannot come back without a test failing. Nothing is kept but the
 * prints and the times, in memory, for a minute.
 *
 * It is a guard, so it hashes answers only where one is looked for: under the scratch run
 * (`KEHIKOT_WATCH_REPEATS=1`) and while a performance recording runs (`server.ts`).
 */

/** How many times within the window the same read may be answered the same before it is said. */
export const REPEATS_MOST = 20
/** The window: a minute. */
export const REPEAT_WINDOW_MS = 60_000
/** How many reads are followed at once; past it, the ones not asked within the window are forgotten. */
const FOLLOWED_MOST = 2000

/** One run that went past the allowance. */
export interface Repeat {
  /** Who asked: a module id, or the host's own page. */
  by: string
  /** What was asked, as the record of traffic names it (sanitized: no query value, no token). */
  call: string
  /** How many times within the window, answered the same each time. */
  times: number
}

/** A short print of an answer or a question, to compare. */
export const printOf = (body: string | ArrayBuffer | Uint8Array): string => createHash('sha1').update(typeof body === 'string' ? body : new Uint8Array(body)).digest('base64url').slice(0, 16)

/** The line the host's log says for one, and the scratch run looks for. */
export const repeatLine = (repeat: Repeat): string =>
  `repeated read: ${repeat.by || 'an unnamed caller'} asked ${repeat.call} ${repeat.times} times within ${REPEAT_WINDOW_MS / 1000} s and was answered the same each time`

export class RepeatWatch {
  readonly #runs = new Map<string, { answer: string; times: number[]; said: number }>()
  readonly #told: (repeat: Repeat) => void
  readonly #most: number
  readonly #now: () => number
  /** Every run said so far, for a test or a scratch run to read. */
  readonly said: Repeat[] = []

  constructor(told: (repeat: Repeat) => void = () => {}, most: number = REPEATS_MOST, now: () => number = Date.now) {
    this.#told = told
    this.#most = most
    this.#now = now
  }

  /**
   * One answer: `key` names the read exactly (caller, method, address with its query, the question's
   * print), `answer` is the answer's print, `what` is how the line names it.
   */
  seen(key: string, answer: string, what: { by: string; call: string }): void {
    const at = this.#now()
    let run = this.#runs.get(key)
    if (!run || run.answer !== answer) {
      run = { answer, times: [], said: -Infinity }
      this.#runs.set(key, run)
    }
    run.times.push(at)
    while (run.times.length && run.times[0]! <= at - REPEAT_WINDOW_MS) run.times.shift()
    if (run.times.length > this.#most && at - run.said >= REPEAT_WINDOW_MS) {
      run.said = at
      const repeat = { by: what.by, call: what.call, times: run.times.length }
      this.said.push(repeat)
      if (this.said.length > 100) this.said.shift()
      this.#told(repeat)
    }
    if (this.#runs.size > FOLLOWED_MOST) {
      for (const [one, held] of this.#runs) if ((held.times.at(-1) ?? 0) <= at - REPEAT_WINDOW_MS) this.#runs.delete(one)
    }
  }
}

/** Whether an answer is one to compare: JSON, whole (not a stream of news), and not too large to print. */
export function comparable(response: Response): boolean {
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) return false
  const length = Number(response.headers.get('content-length') ?? '0')
  return !(length > 4 * 1024 * 1024)
}

/** The routes whose question is in the body: a module's call, from its frame or from its server. */
const ASKED_IN_BODY = new Set(['/host/call', '/host/server-ask'])

/**
 * The print of what a request asks, or null for a request that is not a read to follow: a GET (the address
 * says it all: ''), or a call whose question is its body, printed without the server's one-time `pass`.
 * Read from a clone, as the request arrives, so the route reads the body as it always has.
 */
export function questionOf(request: Request): Promise<string> | null {
  if (request.method === 'GET') return Promise.resolve('')
  if (request.method !== 'POST' || !ASKED_IN_BODY.has(new URL(request.url).pathname)) return null
  return request
    .clone()
    .text()
    .then((text) => {
      try {
        const said = JSON.parse(text) as Record<string, unknown>
        if (said && typeof said === 'object') delete said.pass
        return printOf(JSON.stringify(said))
      } catch {
        return printOf(text)
      }
    })
    .catch(() => '')
}

/**
 * The answer's status and print, read from a clone made now (the answer goes to the caller as it is), or
 * null for an answer not to compare.
 */
export function answerOf(response: Response): Promise<string> | null {
  if (!comparable(response) || response.bodyUsed) return null
  try {
    const copy = response.clone()
    return copy.arrayBuffer().then((body) => `${response.status} ${printOf(body)}`, () => `${response.status}`)
  } catch {
    return null
  }
}

/**
 * One read and its answer, seen by the watch: `question` from `questionOf`, `answer` from `answerOf`, `row`
 * the record of traffic's row for it, which says who asked and names what was asked.
 */
export function heardRead(watch: RepeatWatch, request: Request, question: Promise<string>, answer: Promise<string>, row: { by: string; kind: string; path: string; reason?: string | null }): void {
  const url = new URL(request.url)
  const call = `${row.kind} ${row.path.split('?')[0]}${row.reason && row.kind !== 'GET' ? ` (${row.reason})` : ''}`
  void Promise.all([question, answer])
    .then(([asked, said]) => watch.seen(`${row.by}\u0000${request.method} ${url.pathname}${url.search}\u0000${asked}`, said, { by: row.by, call }))
    .catch(() => {})
}
