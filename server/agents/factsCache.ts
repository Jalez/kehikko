import { reportedSession } from 'kehikot-module-protocol'

import type { FactsAnswer, FactsSaid } from './stepStatus.ts'

/**
 * What the agent modules said of their conversations (`facts` beside the recorded place, protocol 2.114.0), held
 * until it may have changed: the ONE place the host's readers of a conversation's facts ask through — whose turn a
 * step is (`StepStatus`), the parents' watcher (`orchestrator/wiring.ts`) and what a conversation waits for.
 *
 * Every reader read again on every piece of news (an Inbox turn, a tracker read, a module's server asking), and
 * each asked every conversation's module again once five seconds had passed — 18 asks of the Claude module at a
 * time, some of them a look at git, twice a burst, and most answered as before (#548 came back as this). Now an
 * answer stands until the module's own report says that conversation moved:
 *
 *  - `reported`: a module reported its Inbox items. A conversation whose items changed (state, question, what
 *    they say) is asked again at its next read; one whose items did not is not. An item that names no
 *    conversation and changed may be about any of them: all of that module's are asked again.
 *  - `KEEP_MS` is the backstop, for what no report says (a branch a conversation switched to). It is checked at a
 *    read: nothing here runs on a timer.
 *  - One ask per conversation however many readers ask at once; an answer that did not come is not kept.
 *  - Protocol 2.179.0: a module that pushes its conversations' moves (`content.changed`, topic `facts`) is believed
 *    instead. `told` drops that one conversation's answer; its Inbox reports drop nothing (a working conversation's
 *    items change all the time, and one that names none dropped all of them); and an answer stands for the
 *    safety net it is given, the notice board's `RESTING_MS` (`notices/sessions.ts`, wired in `server.ts`).
 *
 * In memory only, like what it holds: a restarted host asks again.
 */

/** How long an answer stands when no report says its conversation moved. */
export const KEEP_MS = 5 * 60_000

export type { FactsAnswer }
export type FactsAsk = (one: { module: string; token: string; project: string }, ms: number) => Promise<FactsAnswer>

interface Kept {
  at: number
  said: FactsSaid
  module: string
  session: string | null
}

/**
 * The fields of an item that say its conversation moved: its state, what it asks, what it is about. Not `since`
 * or the latest words (`message`), which move on every report of a conversation at work without its facts moving.
 */
function signOf(item: Record<string, unknown>): string {
  const { id, state, label, detail, question, event, place } = item
  return JSON.stringify([id, state, label, detail ?? null, question ?? null, event ?? null, place ?? null])
}

export class FactsCache {
  readonly #kept = new Map<string, Kept>()
  readonly #asking = new Map<string, Promise<FactsSaid>>()
  /** Per module, each conversation's items as last reported, signed; `''` for the items that name none. */
  readonly #reports = new Map<string, Map<string, string>>()
  /**
   * Per module, how many times its reports moved anything: an ask that went out before a move may carry what the
   * conversation was doing before it, so its answer is handed to whoever waited and not kept.
   */
  readonly #generation = new Map<string, number>()
  /** Per conversation, how many times a push said it moved: an ask out before one is handed on, not kept. */
  readonly #pushed = new Map<string, number>()
  /** How many times a module was asked, for tests and the log that count. */
  asked = 0

  constructor(
    private readonly ask: FactsAsk,
    private readonly now: () => number = Date.now,
    private readonly keepMs = KEEP_MS,
    /** Which modules push their conversations' moves (`notices/factsPushes.ts`, shared with the notice board's), and how long a pushing module's answer stands. */
    private readonly pushes: { pushes(module: string): boolean; keepMs: number } | null = null,
  ) {}

  #pushing(module: string): boolean {
    return this.pushes?.pushes(module) ?? false
  }

  /** One conversation's facts: what was said while it stands, else asked once however many wait for it. */
  facts(one: { module: string; token: string; project: string }, ms: number): Promise<FactsSaid> {
    const key = `${one.module}\n${one.token}`
    const kept = this.#kept.get(key)
    if (kept && this.now() - kept.at < (this.#pushing(one.module) ? this.pushes!.keepMs : this.keepMs)) return Promise.resolve(kept.said)
    const asking = this.#asking.get(key)
    if (asking) return asking
    this.asked += 1
    const generation = this.#generation.get(one.module) ?? 0
    const pushed = this.#pushed.get(key) ?? 0
    const made = this.ask(one, ms)
      .catch((): FactsAnswer => ({ said: null, session: null }))
      .then(({ said, session }) => {
        if (this.#asking.get(key) === made) this.#asking.delete(key)
        /* Asked before a move of its module: handed to who waited, and the record left to what was asked after. */
        if ((this.#generation.get(one.module) ?? 0) !== generation || (this.#pushed.get(key) ?? 0) !== pushed) return said
        if (said === null) this.#kept.delete(key)
        else this.#kept.set(key, { at: this.now(), said, module: one.module, session })
        return said
      })
    this.#asking.set(key, made)
    return made
  }

  /**
   * A module reported its Inbox items: the conversations whose items moved since its last report are asked again
   * at their next read. The first report of a module after a start is a move of all of them.
   */
  reported(module: string, items: readonly Record<string, unknown>[]): void {
    const now = new Map<string, string[]>()
    for (const item of items) {
      const session = reportedSession(item as Parameters<typeof reportedSession>[0], module) ?? ''
      now.set(session, [...(now.get(session) ?? []), signOf(item)])
    }
    const signed = new Map([...now].map(([session, signs]) => [session, signs.sort().join('\n')]))
    const before = this.#reports.get(module)
    this.#reports.set(module, signed)
    /* A module that pushes says which conversation moved itself (`told`): its reports are not read for it. */
    if (this.#pushing(module)) return
    if (!before) return this.#drop(module, null)
    const moved = new Set<string>()
    for (const session of new Set([...before.keys(), ...signed.keys()])) if (before.get(session) !== signed.get(session)) moved.add(session)
    if (moved.size === 0) return
    if (moved.has('')) return this.#drop(module, null)
    this.#drop(module, moved)
  }

  /**
   * A module's server said one of its conversations moved (protocol 2.179.0): what it said of that one is asked
   * again at its next read, and an ask already out is not kept. Only the module's own conversation: the key is
   * `module` and `token` together, so a module cannot drop another's.
   */
  told(module: string, token: string): void {
    const key = `${module}\n${token}`
    this.#pushed.set(key, (this.#pushed.get(key) ?? 0) + 1)
    this.#kept.delete(key)
    this.#asking.delete(key)
  }

  /** Forget what a module said: of every conversation (`null`), or of these. A conversation it never named goes too. */
  #drop(module: string, sessions: ReadonlySet<string> | null): void {
    this.#generation.set(module, (this.#generation.get(module) ?? 0) + 1)
    /* An ask still out for this module is not joined by a read after the move: that read asks again. */
    for (const key of this.#asking.keys()) if (key.startsWith(`${module}\n`)) this.#asking.delete(key)
    for (const [key, kept] of this.#kept) {
      if (kept.module !== module) continue
      if (sessions === null || kept.session === null || sessions.has(kept.session)) this.#kept.delete(key)
    }
  }
}
