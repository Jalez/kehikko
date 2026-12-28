import { ORCHESTRATION, concernsOf, type DigestFact, type OrchestrationEvent, type OrchestratorBusiness, type OrchestratorWatch } from 'kehikot-module-protocol'

import type { StartRow } from '../agentStarts.ts'
import { ENDED_KEY, type SilentFact } from './silentRuns.ts'
import { isNews } from './wakeNews.ts'

/**
 * What wakes a parent space's conversation, and what is never said to it (the context diet, 1000x CONTEXT DIET).
 *
 * A wake starts a whole turn of the parent's: it reads its whole context again. On 2026-12-17 Root was woken about 30
 * times an hour, nearly always to hear "X reported (message #N)" beside message #N itself, and "the run 216 finished
 * its turn" beside that run's report. The rules:
 *
 * 1. Never a run it closed, or one it did not start (`ofItsBudget`): a closed run does not count toward its limit and
 *    is not its business any more; a run deeper in its tree is the business of the conversation that started it.
 * 2. Never what it learns otherwise (`learnsOtherwise`): a message is shown to it by the message delivery, which also
 *    wakes it at its prompt, and a turn that ended with a report is said by that report. What is left is what no
 *    message says: someone needed, a stall, a run that ended with no word, a merge, a failed start, a watch's
 *    condition, a role fact. A later wordless turn of a run that reported before rides along (`silentRuns.ts`).
 * 3. Folded (`folded`, `WakeFold`): one line per happening in a wake; the same line is not said again within
 *    `SAME_NEWS_MS`; and news waits for `QUIET_MS` with nothing new (at most `HOLD_MOST_MS` from the first), so what
 *    comes close together goes as one wake, and a prompt answered meanwhile wakes nobody.
 * 4. Each line says what changed (the protocol's `parentDigest`, one line a fact): nothing here adds a line that
 *    sends it to read_orchestration for what happened.
 *
 * What a reference hour of sub-space events costs a parent is the scoreboard's (`dev/scoreboard/wakeLoad.ts`), with a
 * budget that only goes down.
 *
 * Pure but for `WakeFold`, which keeps in memory what it held and said: a restart says the next wake whole.
 */

/** How long news waits with nothing new before it is sent. */
export const QUIET_MS = 60_000
/** The longest news waits for quiet, from the first of it. */
export const HOLD_MOST_MS = 2 * 60_000
/** The same line said within this is said once. */
export const SAME_NEWS_MS = 10 * 60_000

/** Rule 1: a run the parent started itself (depth 1) and has not closed. */
export const ofItsBudget = (row: Pick<StartRow, 'id' | 'depth'>, closed: ReadonlySet<number>): boolean => row.depth <= 1 && !closed.has(row.id)

/**
 * Rule 2: whether the parent learns this without a wake. A message (`child-report`, `thread-reply`) is delivered to it.
 * A turn's end is said only as a run's wordless one (`silent`) or a streak with nothing new (`turns`): a turn that
 * reported is said by its report.
 */
export function learnsOtherwise(fact: SilentFact): boolean {
  if (fact.kind === 'child-report' || fact.kind === 'thread-reply') return true
  if (fact.kind === 'run-finished') return fact.silent === undefined
  return fact.kind === 'child-finished' && fact.turns === undefined
}

/** Whether one fact wakes the parent by itself: any it does not learn otherwise, but a wordless turn's end that only rides along; an echo never (`isNews`). */
export const wakesAlone = (fact: DigestFact, key: string): boolean => isNews(fact) && !learnsOtherwise(fact) && !key.startsWith(ENDED_KEY)

/** What makes two facts the same line: everything the digest says of it, never when it was seen. */
export const lineOf = (fact: DigestFact): string =>
  JSON.stringify([fact.kind, fact.start ?? null, fact.space?.map((one) => one.id) ?? null, fact.step?.id ?? null, fact.waits ?? null, fact.session ?? null, fact.message ?? null, fact.thread ?? null, fact.watch ?? null, fact.act ?? null, fact.turns ?? null, (fact as SilentFact).silent ?? null])

/** Rule 3, inside one wake: two facts that would be the same line are one. */
export function folded<T extends { fact: DigestFact }>(items: readonly T[]): T[] {
  const seen = new Set<string>()
  return items.filter(({ fact }) => !seen.has(lineOf(fact)) && seen.add(lineOf(fact)))
}

/** One fact to weigh: its event's key, and whether a watch of its matched it. */
export interface Weighed {
  fact: DigestFact
  key: string
  watch?: boolean
}

/**
 * Rules 2 and 3 over one look's facts: what it learns otherwise and what was said lately left out, each happening once,
 * and how many of them wake the parent by themselves (a watch's condition always does). The watcher's `judged` and the
 * replay of a real log (test/wake-diet.test.ts) both weigh with this.
 */
export function weigh(items: readonly Weighed[], saidLately: (fact: DigestFact) => boolean = () => false): { facts: DigestFact[]; wakes: number } {
  const kept = folded(items.filter((one) => (one.watch === true || !learnsOtherwise(one.fact)) && !saidLately(one.fact)))
  return { facts: kept.map((one) => one.fact), wakes: kept.filter((one) => one.watch === true || wakesAlone(one.fact, one.key)).length }
}

/** What `WakeFold.gate` says: send now, or look again at `at`. */
export type Gate = { act: 'send' } | { act: 'hold'; at: number }

/** Rule 3 across wakes, per parent: the quiet period, and the lines said lately. */
export class WakeFold {
  readonly #pending = new Map<number, { first: number; changed: number; keys: string }>()
  readonly #said = new Map<number, Map<string, number>>()

  readonly #prompts = new Map<number, Map<string, number>>()

  // A fresh prompt must not inherit the deadline of an unrelated batch.
  transient(parent: number, keys: string[], now: number) {
    const previous = this.#prompts.get(parent)
    const current = new Map(keys.map(key => [key, previous?.get(key) ?? now + this.quietMs] as const))
    if (current.size) this.#prompts.set(parent, current)
    else this.#prompts.delete(parent)
    return new Set(keys.filter(key => current.get(key)! > now))
  }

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

  /** A wake was sent with these facts: what waited is let go, and its lines are kept as said. */
  sent(parent: number, facts: readonly DigestFact[], now: number): void {
    this.#pending.delete(parent)
    const said = this.#said.get(parent) ?? new Map<string, number>()
    for (const [line, at] of said) if (now - at >= SAME_NEWS_MS) said.delete(line)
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
 * its id and condition), what does not is kept as seen (`quiet`) — an echo, or not its business.
 */
export function judged(
  events: readonly { event: OrchestrationEvent; fact: DigestFact }[],
  business: OrchestratorBusiness,
  watches: readonly { id: string; when: OrchestratorWatch['when'] }[],
  saidLately: (fact: DigestFact) => boolean = () => false,
) {
  const said: { key: string; kind: string; concerns: boolean; why: string }[] = []
  const items: Weighed[] = []
  const wakeKeys: string[] = []
  const quiet: string[] = []
  const firing: string[] = []
  const lines = new Set<string>()
  let overflow = false
  // Wordless later turns only ride along. They must never crowd out the wake itself.
  const ordered = [...events].sort((a, b) => Number(a.event.key.startsWith(ENDED_KEY)) - Number(b.event.key.startsWith(ENDED_KEY)))
  for (const { event, fact } of ordered) {
    // A synthetic watch event belongs to that subscription even when two watches overlap.
    const one = concernsOf(event, event.key.startsWith('watch:')
      ? { ...business, watches: business.watches.filter(w => event.key === 'watch:' + w.id) }
      : business)
    said.push({ key: event.key, kind: event.kind, concerns: one.concerns, why: one.why })
    if (!one.concerns) {
      if (one.why !== 'it was told already' && one.why !== 'it is stopped') quiet.push(event.key)
      continue
    }

    const told = one.because === 'watch' ? { ...fact, watch: one.watch, when: watches.find((w) => w.id === one.watch)?.when } : fact
    // Never consume a watch or mark an event told behind the digest's overflow line.
    if (one.because !== 'watch' && (learnsOtherwise(told) || saidLately(told))) {
      wakeKeys.push(event.key)
      continue
    }
    const line = lineOf(told)
    if (!lines.has(line) && lines.size >= ORCHESTRATION.DIGEST_LINES - 2) {
      overflow ||= one.because === 'watch' || wakesAlone(told, event.key)
      continue
    }
    lines.add(line)
    if (one.because === 'watch' && one.watch) firing.push(one.watch)
    wakeKeys.push(event.key)
    items.push({ fact: told, key: event.key, watch: one.because === 'watch' })
  }
  /* Rules 2 and 3 (`wakeRules.ts`): only what it does not learn otherwise; a line said lately is told but not said again; one line per happening. */
  const { facts, wakes } = weigh(items)
  return { said, facts, wakeKeys, quiet, firing, wakes, overflow }
}
