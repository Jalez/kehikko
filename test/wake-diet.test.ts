import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ORCHESTRATION, heartbeatAfterMs, parentDigest, wakePace, type DigestFact } from 'kehikot-module-protocol'

import { HOLD_MOST_MS, QUIET_MS, SAME_NEWS_MS, WakeFold, folded, ofItsBudget, wakesAlone, weigh, type MessageKind, type Weighed } from '../server/agents/orchestrator/wakeRules.ts'
import { isNews } from '../server/agents/orchestrator/wakeNews.ts'

/**
 * The context diet for parents' wakes (`wakeRules.ts`): each rule on its own, then a replay of Root's real log of
 * 2026-12-14 (wakes #100 to #136, test/fixtures/root-wakes-2026-12-14.json) through the old rules and the new.
 */

const run = (start: string, space = 'code-health'): DigestFact => ({ kind: 'run-finished', start, space: [{ id: space, name: space }] })
const report = (message: number, session = 's1'): DigestFact => ({ kind: 'child-report', from: 'Claude', session, space: [{ id: 'code-health' }], message })
const reply = (message: number, thread = message): DigestFact => ({ kind: 'thread-reply', from: 'Claude', thread, message })

describe('rule 1: never a run it closed, or one it did not start', () => {
  test('a closed run, and one started deeper in its tree, are not its news; its own open run is', () => {
    const closed = new Set([35])
    expect(ofItsBudget({ id: 35, depth: 1 }, closed)).toBe(false)
    expect(ofItsBudget({ id: 36, depth: 2 }, closed)).toBe(false)
    expect(ofItsBudget({ id: 36, depth: 1 }, closed)).toBe(true)
  })
})

describe('rule 2: a turn’s end alone is not news', () => {
  test('a run’s or a sub-space’s finished turn rides along; a streak that may be blocked wakes', () => {
    expect(wakesAlone(run('36'), 'run-finished:36')).toBe(false)
    expect(wakesAlone({ kind: 'child-finished', session: 's' }, 'child-finished:m:e')).toBe(false)
    expect(wakesAlone({ kind: 'child-finished', session: 's', turns: 3 }, 'child-repeat:m:s:1')).toBe(false)
    expect(wakesAlone({ kind: 'child-finished', session: 's', turns: 5 }, 'child-stuck:m:s:1')).toBe(true)
  })

  test('a message in its thread wakes when it is a report or a question; a note (a plain reply to its own message) rides along', () => {
    const kinds: (MessageKind | undefined)[] = ['report', 'question', 'note', undefined]
    expect(kinds.map((kind) => wakesAlone(reply(7), 'thread-reply:7', kind))).toEqual([true, true, false, false])
  })

  test('what is for it wakes: a report, someone needed, a stall, a merge, a failed start, a freed limit', () => {
    const facts: [DigestFact, string][] = [
      [report(1), 'child-report:1'],
      [{ kind: 'run-waits', start: '1', waits: 'permission' }, 'run-waits:1:permission'],
      [{ kind: 'child-waits', space: [{ id: 'a' }] }, 'child-waits:m:e'],
      [{ kind: 'run-stalled', start: '1' }, 'run-stalled:1'],
      [{ kind: 'change-merged', start: '1' }, 'change-merged:1'],
      [{ kind: 'start-failed', start: '1' }, 'start-failed:1'],
      [{ kind: 'limit-freed', queued: 1 }, 'limit-freed:1'],
    ]
    for (const [fact, key] of facts) expect([fact.kind, wakesAlone(fact, key)]).toEqual([fact.kind, true])
    expect(wakesAlone({ kind: 'run-started', start: '1' }, 'run-started:1')).toBe(false) // an echo, never
  })

  test('a watch’s condition wakes whatever its kind', () => {
    expect(weigh([{ fact: run('9'), key: 'watch:w1', watch: true }]).wakes).toBe(1)
    expect(weigh([{ fact: run('9'), key: 'run-finished:9' }]).wakes).toBe(0)
  })
})

describe('rule 3: folded', () => {
  test('a report is said once, not again as its thread’s message; the same line twice is one', () => {
    const items = [{ fact: report(1723) }, { fact: reply(1723) }, { fact: run('36') }, { fact: run('36') }]
    const { kept, dropped } = folded(items)
    expect(kept.map((one) => one.fact.kind)).toEqual(['child-report', 'run-finished'])
    expect(dropped).toHaveLength(2)
  })

  test('the same line said within SAME_NEWS_MS is not said again; after it, it is', () => {
    const fold = new WakeFold()
    fold.sent(1, [run('35')], 0)
    expect(fold.saidLately(1, run('35'), SAME_NEWS_MS - 1)).toBe(true)
    expect(fold.saidLately(2, run('35'), 1)).toBe(false) // another parent
    expect(fold.saidLately(1, run('36'), 1)).toBe(false)
    expect(fold.saidLately(1, run('35'), SAME_NEWS_MS)).toBe(false)
    expect(weigh([{ fact: report(1), key: 'child-report:1' }, { fact: run('35'), key: 'run-finished:35' }], (fact) => fold.saidLately(1, fact, 1)).facts.map((one) => one.kind)).toEqual(['child-report'])
  })

  test('news waits QUIET_MS with nothing new; what comes meanwhile starts the wait again, never past HOLD_MOST_MS', () => {
    const fold = new WakeFold()
    expect(fold.gate(1, ['child-report:1'], 0)).toEqual({ act: 'hold', at: QUIET_MS })
    expect(fold.gate(1, ['child-report:1'], 5_000)).toEqual({ act: 'hold', at: QUIET_MS })
    expect(fold.gate(1, ['child-report:1', 'run-finished:1'], 10_000)).toEqual({ act: 'hold', at: 10_000 + QUIET_MS })
    expect(fold.gate(1, ['child-report:1', 'run-finished:1'], 10_000 + QUIET_MS)).toEqual({ act: 'send' })
    const busy = new WakeFold()
    let at = 0
    for (; at < HOLD_MOST_MS; at += 10_000) expect(busy.gate(1, [`k${at}`], at).act).toBe('hold')
    expect(busy.gate(1, [`k${at}`], at)).toEqual({ act: 'send' })
  })

  test('sent or let go, the next news waits afresh', () => {
    const fold = new WakeFold()
    fold.gate(1, ['a'], 0)
    fold.sent(1, [], QUIET_MS)
    expect(fold.gate(1, ['b'], 100_000)).toEqual({ act: 'hold', at: 100_000 + QUIET_MS })
    fold.clear(1)
    expect(fold.gate(1, ['c'], 200_000)).toEqual({ act: 'hold', at: 200_000 + QUIET_MS })
    expect(new WakeFold(0).gate(1, ['a'], 0)).toEqual({ act: 'send' })
  })
})

describe('rule 4: every wake says what changed, one line per item', () => {
  test('the digest has a line for each fact weighed, and a report is one line, not two', () => {
    const { facts } = weigh([{ fact: report(1723), key: 'child-report:1723', kind: 'report' }, { fact: reply(1723), key: 'thread-reply:1723', kind: 'report' }, { fact: run('36'), key: 'run-finished:36' }])
    const body = parentDigest({ wake: 1, facts, budget: { atWork: 1, atWorkLimit: 10, startsLeft: 1, startsLimit: 12 }, open: { watches: 0, queued: 0 } })
    const lines = body.split('\n').filter((line) => line.startsWith('- '))
    expect(lines).toEqual(['- Claude s1 in your sub-space code-health reported (message #1723); read_messages to read it.', '- the run 36 in code-health finished its turn.'])
    expect(body).toStartWith('⟦Sub-spaces · wake #1⟧ 2 things in your sub-spaces.')
  })
})

/* ---- the replay ---- */

interface LoggedFact extends DigestFact {
  messageKind?: MessageKind | null
  /** The watcher's event key, where the line alone does not give it (a sub-space's turn and its streak). */
  key?: string
}
interface Log {
  wakes: { n: number; at: number; facts: LoggedFact[] }[]
  closed: Record<string, number>
  depth: Record<string, number>
}

const logOf = (name: string): Log => JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8')) as Log
const LOG = logOf('root-wakes-2026-12-14.json')
const AFTERNOON = logOf('root-wakes-2026-12-14-afternoon.json')

/** An event's key, as the watcher makes it. */
const keyOf = (fact: LoggedFact): string =>
  fact.key ?? (fact.kind === 'run-finished' ? `run-finished:${fact.start}` : fact.kind === 'child-report' ? `child-report:${fact.message}` : fact.kind === 'thread-reply' ? `thread-reply:${fact.message}` : `${fact.kind}:${fact.queued ?? ''}`)

interface Rules {
  /** Rule 1: whether a fact of this run is told at all at that moment, by the log's closes and depths. */
  told(log: Log, fact: LoggedFact, at: number): boolean
  weigh(items: readonly Weighed[], saidLately: (fact: DigestFact) => boolean): { facts: DigestFact[]; wakes: number }
  quietMs: number
  folds: boolean
  /** Whether what rides along is sent with the heartbeat (`heartbeatAfterMs` after the last wake, never backing off here: the most it can send). */
  heartbeat: boolean
}

/** The rules before this change: every run's event, every news kind wakes but a thread's message, nothing folded. */
const BEFORE: Rules = {
  told: () => true,
  weigh: (items) => ({ facts: items.map((one) => one.fact), wakes: items.filter((one) => isNews(one.fact) && one.fact.kind !== 'thread-reply').length }),
  quietMs: 0,
  folds: false,
  heartbeat: false,
}

/** The rules now: `ofItsBudget`, `weigh`, `WakeFold` — the watcher's own. */
const AFTER: Rules = {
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
function replay(log: Log, rules: Rules): { at: number; facts: DigestFact[]; heart: boolean }[] {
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
const TOKENS_A_WAKE = Math.round(24_000_000 / 72)

describe('replay: Root’s wakes #100 to #136 of 2026-12-14', () => {
  const before = replay(LOG, BEFORE)
  const after = replay(LOG, AFTER)
  const lines = (wakes: { facts: DigestFact[] }[]) => wakes.flatMap((one) => one.facts.map((fact) => `${fact.kind} ${fact.start ?? fact.message ?? ''}`.trim()))

  test('the old rules replay the log as it was: 37 wakes', () => {
    expect(LOG.wakes.map((one) => one.n)).toEqual(Array.from({ length: 37 }, (_, n) => 100 + n))
    expect(before).toHaveLength(37)
  })

  test('the new rules: 21 wakes, 18 with something for Root and 3 heartbeats carrying what rode along', () => {
    const saved = before.length - after.length
    const hearts = after.filter((one) => one.heart)
    console.log(`wakes #100–#136: ${before.length} before, ${after.length} after (${hearts.length} of them the heartbeat); ${saved} fewer, about ${((saved * TOKENS_A_WAKE) / 1e6).toFixed(1)}M tokens of Root's at ${Math.round(TOKENS_A_WAKE / 1000)}k a wake`)
    expect(after).toHaveLength(21)
    expect(hearts).toHaveLength(3)
    for (const wake of after.filter((one) => !one.heart)) expect(weigh(wake.facts.map((fact) => ({ fact, key: keyOf(fact), kind: 'report' }))).wakes).toBeGreaterThan(0)
  })

  test('run 35, closed hours before, is never said; and no line is said twice', () => {
    expect(lines(before).filter((line) => line === 'run-finished 35')).toHaveLength(2)
    expect(lines(after)).not.toContain('run-finished 35')
    for (const wake of after) expect(new Set(wake.facts.map((fact) => JSON.stringify(fact))).size).toBe(wake.facts.length)
  })

  test('nothing for Root is lost: every report, question and freed limit of the log is said', () => {
    const forRoot = LOG.wakes.flatMap((one) => one.facts).filter((fact) => fact.kind === 'child-report' || fact.kind === 'limit-freed' || (fact.kind === 'thread-reply' && (fact.messageKind === 'report' || fact.messageKind === 'question')))
    const said = new Set(after.flatMap((one) => one.facts.map((fact) => (fact.kind === 'limit-freed' ? 'limit' : fact.message))))
    for (const fact of forRoot) expect(said.has(fact.kind === 'limit-freed' ? 'limit' : fact.message)).toBe(true)
  })

  test('one pace for both: no wake comes within a minute of the one before', () => {
    for (let n = 1; n < after.length; n += 1) expect(after[n]!.at - after[n - 1]!.at).toBeGreaterThanOrEqual(ORCHESTRATION.WAKE_EVERY_MS)
  })
})

describe('replay: Root’s wakes #137 to #210 of 2026-12-14, the afternoon', () => {
  const before = replay(AFTERNOON, BEFORE)
  const after = replay(AFTERNOON, AFTER)
  const only = (wake: { facts: readonly DigestFact[] }) => wake.facts.length > 0 && wake.facts.every((fact) => fact.kind === 'run-finished')

  test('the old rules replay the log as it was: 74 wakes, 37 of them only runs’ turns ending', () => {
    expect(before).toHaveLength(74)
    expect(AFTERNOON.wakes.filter(only)).toHaveLength(37)
  })

  test('a run that ends turn after turn with nothing for its parent (run 36, #208 to #210) wakes nobody', () => {
    const at = (n: number) => AFTERNOON.wakes.find((one) => one.n === n)!.at
    const then = after.filter((one) => one.at >= at(208) && one.at < at(210) + QUIET_MS + ORCHESTRATION.WAKE_EVERY_MS)
    expect(then).toEqual([])
  })

  test('turns’ ends alone come at most with the heartbeat, every half hour or less often, one line each', () => {
    const hearts = after.filter((one) => one.heart)
    console.log(`wakes #137–#210: ${before.length} before, ${after.length} after (${hearts.length} of them the heartbeat); ${before.length - after.length} fewer, about ${(((before.length - after.length) * TOKENS_A_WAKE) / 1e6).toFixed(1)}M tokens of Root's`)
    for (let n = 1; n < hearts.length; n += 1) expect(hearts[n]!.at - hearts[n - 1]!.at).toBeGreaterThanOrEqual(ORCHESTRATION.HEARTBEAT_MS)
    for (const wake of after) expect(new Set(wake.facts.map((fact) => JSON.stringify(fact))).size).toBe(wake.facts.length)
    expect(after.filter((one) => !one.heart && weigh(one.facts.map((fact) => ({ fact, key: keyOf(fact), kind: 'report' }))).wakes === 0)).toEqual([])
  })

  test('nothing for Root is lost: every report, question and freed limit of the log is said', () => {
    const forRoot = AFTERNOON.wakes.flatMap((one) => one.facts).filter((fact) => fact.kind === 'child-report' || fact.kind === 'limit-freed' || (fact.kind === 'thread-reply' && (fact.messageKind === 'report' || fact.messageKind === 'question')))
    const said = new Set(after.flatMap((one) => one.facts.map((fact) => (fact.kind === 'limit-freed' ? 'limit' : fact.message))))
    for (const fact of forRoot) expect(said.has(fact.kind === 'limit-freed' ? 'limit' : fact.message)).toBe(true)
  })
})

/**
 * #885, as its issue tells it (the log is on another computer, so this is rebuilt from the issue's words, one wake a
 * minute): Root closed run 107, then was told "the run 107 … finished its turn" three times; it closed run 74, had its
 * report, then was told "the run 74 … finished its turn" three times, nothing new in between.
 */
describe('replay: #885, a run told again and again after it was closed', () => {
  const MIN = 60_000
  const space = [{ id: 'profiles-admin', name: 'PROFILES & ADMIN DASHBOARD' }]
  const finished = (start: string): LoggedFact => ({ kind: 'run-finished', start, space })
  const log: Log = {
    wakes: [
      { n: 3529, at: 1 * MIN, facts: [finished('107')] },
      { n: 3530, at: 2 * MIN, facts: [finished('107')] },
      { n: 3536, at: 8 * MIN, facts: [finished('107')] },
      { n: 3541, at: 20 * MIN, facts: [{ kind: 'child-report', from: 'Claude', session: 's74', space, message: 3541, messageKind: 'report' }] },
      { n: 3544, at: 23 * MIN, facts: [finished('74')] },
      { n: 3545, at: 24 * MIN, facts: [finished('74')] },
      { n: 3546, at: 25 * MIN, facts: [finished('74')] },
    ],
    closed: { '107': 0, '74': 21 * MIN },
    depth: { '107': 1, '74': 1 },
  }

  test('the old rules: seven wakes, six of them a closed run’s turn', () => {
    expect(replay(log, BEFORE)).toHaveLength(7)
  })

  test('the new rules: one wake, the report; a closed run’s turn is never said', () => {
    const after = replay(log, AFTER)
    expect(after.map((one) => one.facts.map((fact) => fact.kind))).toEqual([['child-report']])
  })
})
