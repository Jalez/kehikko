import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { heartbeatAfterMs, wakePace, type DigestFact } from 'kehikot-module-protocol'

import { QUIET_MS, WakeFold, ofItsBudget, weigh, type MessageKind, type Weighed } from '../../server/agents/orchestrator/wakeRules.ts'
import { isNews } from '../../server/agents/orchestrator/wakeNews.ts'

/**
 * A parent's wakes replayed through the watcher's rules (`server/agents/orchestrator/wakeRules.ts`): the context diet's
 * test (`test/wake-diet.test.ts`) and the scoreboard's tokens an hour (`dev/scoreboard/static.ts`) read the same replay.
 */


export interface LoggedFact extends DigestFact {
  messageKind?: MessageKind | null
  /** The watcher's event key, where the line alone does not give it (a sub-space's turn and its streak). */
  key?: string
}
export interface Log {
  wakes: { n: number; at: number; facts: LoggedFact[] }[]
  closed: Record<string, number>
  depth: Record<string, number>
}

/** A recorded log of a parent's wakes, from `test/fixtures/`. */
export const logOf = (name: string): Log => JSON.parse(readFileSync(join(import.meta.dir, '..', '..', 'test', 'fixtures', name), 'utf8')) as Log
/** Root's wakes of 2026-12-14: #100 to #136, and the afternoon's #137 to #210. */
export const DAY_LOGS = ['root-wakes-2026-12-14.json', 'root-wakes-2026-12-14-afternoon.json'] as const

/** An event's key, as the watcher makes it. */
export const keyOf = (fact: LoggedFact): string =>
  fact.key ?? (fact.kind === 'run-finished' ? `run-finished:${fact.start}` : fact.kind === 'child-report' ? `child-report:${fact.message}` : fact.kind === 'thread-reply' ? `thread-reply:${fact.message}` : `${fact.kind}:${fact.queued ?? ''}`)

export interface Rules {
  /** Rule 1: whether a fact of this run is told at all at that moment, by the log's closes and depths. */
  told(log: Log, fact: LoggedFact, at: number): boolean
  weigh(items: readonly Weighed[], saidLately: (fact: DigestFact) => boolean): { facts: DigestFact[]; wakes: number }
  quietMs: number
  folds: boolean
  /** Whether what rides along is sent with the heartbeat (`heartbeatAfterMs` after the last wake, never backing off here: the most it can send). */
  heartbeat: boolean
}

/** The rules before this change: every run's event, every news kind wakes but a thread's message, nothing folded. */
export const BEFORE: Rules = {
  told: () => true,
  weigh: (items) => ({ facts: items.map((one) => one.fact), wakes: items.filter((one) => isNews(one.fact) && one.fact.kind !== 'thread-reply').length }),
  quietMs: 0,
  folds: false,
  heartbeat: false,
}

/** The rules now: `ofItsBudget`, `weigh`, `WakeFold` — the watcher's own. */
export const AFTER: Rules = {
  told: (log, fact, at) => fact.start === undefined || ofItsBudget({ id: Number(fact.start), depth: log.depth[fact.start] ?? 1 }, new Set(Object.entries(log.closed).filter(([, when]) => when <= at).map(([id]) => Number(id)))),
  weigh,
  quietMs: QUIET_MS,
  folds: true,
  heartbeat: true,
}

/**
 * Root's facts, each arriving when its wake was sent, through a parent's pipeline as the watcher runs it: what is told,
 * what is weighed, the quiet period, then the protocol's pace (one a minute, twenty an hour). What did not wake waits
 * for the next wake. The wakes sent, with their lines.
 */
export function replay(log: Log, rules: Rules): { at: number; facts: DigestFact[]; heart: boolean }[] {
  const fold = new WakeFold(rules.quietMs)
  const sent: { at: number; facts: DigestFact[]; heart: boolean }[] = []
  let pending: Weighed[] = []
  const look = (now: number): number | null => {
    const { facts, wakes } = rules.weigh(pending, (fact) => rules.folds && fold.saidLately(0, fact, now))
    if (!wakes) {
      fold.clear(0)
      /* The heartbeat: what rode along goes once it is due, and only with news (`wakeNews.ts`). */
      if (!rules.heartbeat || !facts.some(isNews)) return null
      const due = (sent.at(-1)?.at ?? log.wakes[0]!.at) + heartbeatAfterMs(true, 0)!
      if (now < due) return due
      sent.push({ at: now, facts, heart: true })
      fold.sent(0, facts, now)
      pending = []
      return null
    }
    const gate = fold.gate(0, pending.map((one) => one.key), now)
    if (gate.act === 'hold') return gate.at
    const hour = sent.filter((one) => one.at > now - 3_600_000)
    const pace = wakePace({ lastWakeAt: sent.at(-1)?.at ?? null, wakesLastHour: hour.length, now })
    if (pace.act === 'merge') return pace.at
    if (pace.act === 'capped') return hour[0]!.at + 3_600_000 + 1
    sent.push({ at: now, facts, heart: false })
    fold.sent(0, facts, now)
    pending = []
    return null
  }
  let timer: number | null = null
  let i = 0
  while (i < log.wakes.length || timer !== null) {
    const next = log.wakes[i]?.at ?? Infinity
    if (timer !== null && timer <= next) {
      const at: number = timer
      timer = look(at)
      continue
    }
    const wake = log.wakes[i++]!
    for (const fact of wake.facts) {
      if (!rules.told(log, fact, wake.at)) continue
      const { messageKind, ...digest } = fact
      pending.push({ fact: digest, key: keyOf(fact), ...(messageKind ? { kind: messageKind } : {}) })
    }
    timer = look(wake.at)
  }
  return sent
}

/** What the 100x baseline measured: 72 wakes that told Root nothing cost it 24M tokens in a day. */
export const TOKENS_A_WAKE = Math.round(24_000_000 / 72)

/** Wakes a log's replay sends, and the hours from its first recorded wake to its last. */
export function wakesAnHour(log: Log, rules: Rules): { wakes: number; hours: number } {
  return { wakes: replay(log, rules).length, hours: (log.wakes.at(-1)!.at - log.wakes[0]!.at) / 3_600_000 }
}
