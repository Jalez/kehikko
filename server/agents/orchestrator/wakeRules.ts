import { concernsOf, type DigestFact, type OrchestrationEvent, type OrchestratorBusiness, type OrchestratorWatch } from 'kehikot-module-protocol'

import type { StartRow } from '../agentStarts.ts'
import { ridesAlong } from './repeatTurns.ts'
import { SILENT_KEY, type SilentFact } from './silentRuns.ts'
import { isNews } from './wakeNews.ts'

/**
 * What wakes a parent space's conversation, and what only rides along (the context diet, 1000x CONTEXT DIET).
 *
 * A wake starts a whole turn of the parent's: it reads its whole context again. Root's log on 2026-12-14 had 72 wakes
 * that told it nothing it could act on — "the run 35 finished its turn" for a run it had closed five hours before,
 * twice; "the run 36 finished its turn" four times in four minutes, each after it answered one of Root's own messages;
 * a report, and a minute later the same run's turn ending, as two wakes. The rules:
 *
 * 1. Never a run it closed, or one it did not start (`ofItsBudget`): a closed run does not count toward its limit and
 *    is not its business any more; a run deeper in its tree is the business of the conversation that started it.
 * 2. A turn's end alone is not news (`wakesAlone`). A wake needs something FOR it: a report or question sent to it,
 *    someone needed, a stall, a merge, a failed start, a watch's condition, a role fact. A finished turn, and a
 *    plain note in its thread, ride along with the next wake and wake nobody. A run that ended and never told its
 *    parent anything is said as that, and wakes it once (`silentRuns.ts`).
 * 3. Folded (`folded`, `WakeFold`): one line per happening in a wake (a report is not said again as its thread's
 *    message); the same line is not said again within `SAME_NEWS_MS`; and news waits for `QUIET_MS` with nothing new
 *    (at most `HOLD_MOST_MS` from the first) so a report and the turn's end that follows it go as one wake.
 * 4. Each line says what changed (the protocol's `parentDigest`, one line a fact): nothing here adds a line that
 *    sends it to read_orchestration for what happened.
 *
 * Pure but for `WakeFold`, which keeps in memory what it held and said: a restart says the next wake whole.
 */

/** How long news waits with nothing new before it is sent: a report and its turn's end arrive seconds apart. */
export const QUIET_MS = 20_000
/** The longest news waits for quiet, from the first of it. */
export const HOLD_MOST_MS = 60_000
/** The same line said within this is said once. */
export const SAME_NEWS_MS = 10 * 60_000
/** A heartbeat says only a line no wake said in this long (in memory: a restart may say one again). */
export const HEARD_MS = 24 * 60 * 60_000

/** Rule 1: a run the parent started itself (depth 1) and has not closed. */
export const ofItsBudget = (row: Pick<StartRow, 'id' | 'depth'>, closed: ReadonlySet<number>): boolean => row.depth <= 1 && !closed.has(row.id)

/** A message's kind, as a thread's news carries it. */
export type MessageKind = 'report' | 'question' | 'note'

/**
 * Rule 2: whether one fact may wake the parent by itself. A turn's end (`run-finished` of a run that told its parent something, a `child-finished` that is
 * not a streak of `REPEAT_WAKES` turns, which says the conversation may be blocked) never; a thread's message only
 * when it is a report or a question; an echo never (`isNews`). Everything else the protocol says is its business.
 */
export function wakesAlone(fact: DigestFact, key: string, kind?: MessageKind): boolean {
  if (!isNews(fact) || ridesAlong(key)) return false
  if (fact.kind === 'run-finished') return key.startsWith(SILENT_KEY)
  if (fact.kind === 'child-finished') return key.startsWith('child-stuck:')
  if (fact.kind === 'thread-reply') return kind === 'report' || kind === 'question'
  return true
}

/** What makes two facts the same line: everything the digest says of it, never when it was seen. */
export const lineOf = (fact: DigestFact): string =>
  JSON.stringify([fact.kind, fact.start ?? null, fact.space?.map((one) => one.id) ?? null, fact.step?.id ?? null, fact.waits ?? null, fact.session ?? null, fact.message ?? null, fact.thread ?? null, fact.watch ?? null, fact.act ?? null, fact.turns ?? null, (fact as SilentFact).silent ?? null])

/**
 * Rule 3, inside one wake: each happening once. A thread's message that is also a sub-space's report (the same
 * message) is said once, as the report; two facts that would be the same line are one.
 */
export function folded<T extends { fact: DigestFact }>(items: readonly T[]): { kept: T[]; dropped: T[] } {
  const reported = new Set(items.filter(({ fact }) => fact.kind === 'child-report' && fact.message !== undefined).map(({ fact }) => fact.message))
  const seen = new Set<string>()
  const kept: T[] = []
  const dropped: T[] = []
  for (const item of items) {
    const line = lineOf(item.fact)
    if ((item.fact.kind === 'thread-reply' && reported.has(item.fact.message)) || seen.has(line)) dropped.push(item)
    else {
      seen.add(line)
      kept.push(item)
    }
  }
  return { kept, dropped }
}

/** One fact to weigh: its event's key, its message's kind for a thread's message, and whether a watch of its matched it. */
export interface Weighed {
  fact: DigestFact
  key: string
  kind?: MessageKind
  watch?: boolean
}

/**
 * Rules 2 and 3 over one look's facts: what was said lately left out, each happening once, and how many of them wake
 * the parent by themselves (a watch's condition always does). The watcher's `judged` and the replay of a real log
 * (test/wake-diet.test.ts) both weigh with this.
 */
export function weigh(items: readonly Weighed[], saidLately: (fact: DigestFact) => boolean = () => false): { facts: DigestFact[]; wakes: number } {
  const marked = items.filter((one) => !saidLately(one.fact)).map((one) => ({ ...one, wakes: one.watch === true || wakesAlone(one.fact, one.key, one.kind) }))
  const { kept } = folded(marked)
  return { facts: kept.map((one) => one.fact), wakes: kept.filter((one) => one.wakes).length }
}

/** What `WakeFold.gate` says: send now, or look again at `at`. */
export type Gate = { act: 'send' } | { act: 'hold'; at: number }

/** Rule 3 across wakes, per parent: the quiet period, and the lines said lately. */
export class WakeFold {
  readonly #pending = new Map<number, { first: number; changed: number; keys: string }>()
  readonly #said = new Map<number, Map<string, number>>()

  constructor(private readonly quietMs = QUIET_MS) {}

  /** News that would wake it now: sent once nothing new came for `quietMs`, or `HOLD_MOST_MS` after the first. */
  gate(parent: number, keys: readonly string[], now: number): Gate {
    if (this.quietMs <= 0) return { act: 'send' }
    const sig = [...keys].sort().join('\n')
    const was = this.#pending.get(parent)
    const one = was ? { ...was } : { first: now, changed: now, keys: sig }
    if (was && was.keys !== sig) {
      one.changed = now
      one.keys = sig
    }
    this.#pending.set(parent, one)
    const at = Math.min(one.changed + this.quietMs, one.first + Math.max(HOLD_MOST_MS, this.quietMs))
    return now >= at ? { act: 'send' } : { act: 'hold', at }
  }

  /** Whether this line was said to the parent within `SAME_NEWS_MS`. */
  saidLately(parent: number, fact: DigestFact, now: number): boolean {
    const at = this.#said.get(parent)?.get(lineOf(fact))
    return at !== undefined && now - at < SAME_NEWS_MS
  }

  /**
   * What a heartbeat may say: the facts no wake said in the last `HEARD_MS`. A finished turn stays standing while its
   * session sits idle, so without this every heartbeat said it again, one every 30 minutes.
   */
  unheard(parent: number, facts: readonly DigestFact[], now: number): DigestFact[] {
    const said = this.#said.get(parent)
    return facts.filter((fact) => {
      const at = said?.get(lineOf(fact))
      return at === undefined || now - at >= HEARD_MS
    })
  }

  /** A wake was sent with these facts: what waited is let go, and its lines are kept as said. */
  sent(parent: number, facts: readonly DigestFact[], now: number): void {
    this.#pending.delete(parent)
    const said = this.#said.get(parent) ?? new Map<string, number>()
    for (const [line, at] of said) if (now - at >= HEARD_MS) said.delete(line)
    for (const fact of facts) said.set(lineOf(fact), now)
    this.#said.set(parent, said)
  }

  /** Nothing waits any more (no news this look): the quiet period starts afresh with the next. */
  clear(parent: number): void {
    this.#pending.delete(parent)
  }
}

/**
 * Each event held up to THE rule (`concernsOf`): what concerns it becomes a fact of the next digest (a watch's with
 * its id and condition), what does not is kept as seen (`quiet`) — an echo, or not its business. A thread reply is a
 * fact, but never a wake by itself.
 */
export function judged(
  events: readonly { event: OrchestrationEvent; fact: DigestFact; kind?: MessageKind }[],
  business: OrchestratorBusiness,
  watches: readonly { id: string; when: OrchestratorWatch['when'] }[],
  saidLately: (fact: DigestFact) => boolean = () => false,
) {
  const said: { key: string; kind: string; concerns: boolean; why: string }[] = []
  const items: Weighed[] = []
  const wakeKeys: string[] = []
  const quiet: string[] = []
  const firing: string[] = []
  for (const { event, fact, kind } of events) {
    const one = concernsOf(event, business)
    said.push({ key: event.key, kind: event.kind, concerns: one.concerns, why: one.why })
    if (!one.concerns) {
      if (one.why !== 'it was told already' && one.why !== 'it is stopped') quiet.push(event.key)
      continue
    }
    if (one.because === 'watch' && one.watch) firing.push(one.watch)
    const told = one.because === 'watch' ? { ...fact, watch: one.watch, when: watches.find((w) => w.id === one.watch)?.when } : fact
    wakeKeys.push(event.key)
    items.push({ fact: told, key: event.key, ...(kind ? { kind } : {}), watch: one.because === 'watch' })
  }
  /* Rules 2 and 3 (`wakeRules.ts`): only what is FOR it wakes; a line said lately is told but not said again; one line per happening. */
  const { facts, wakes } = weigh(items, saidLately)
  return { said, facts, wakeKeys, quiet, firing, wakes }
}
