import { describe, expect, test } from 'bun:test'
import { ORCHESTRATION, parentDigest, type DigestFact } from 'kehikot-module-protocol'

import { ENDED_KEY, SILENT_KEY, type SilentFact } from '../server/agents/orchestrator/silentRuns.ts'
import { HOLD_MOST_MS, QUIET_MS, SAME_NEWS_MS, WakeFold, folded, learnsOtherwise, ofItsBudget, wakesAlone, weigh } from '../server/agents/orchestrator/wakeRules.ts'
import { reportWakes } from '../dev/scoreboard/reportWakes.ts'
import { wakeLoad } from '../dev/scoreboard/wakeLoad.ts'
import { AFTER, BEFORE, TOKENS_A_WAKE, logOf, replay, type Log, type LoggedFact } from '../dev/scoreboard/wakeReplay.ts'

/**
 * The context diet for parents' wakes (`wakeRules.ts`): each rule on its own, then a replay of Root's real log of
 * 2026-12-14 (wakes #100 to #136, test/fixtures/root-wakes-2026-12-14.json) through the old rules and the new, and the
 * reference hour the scoreboard measures (`dev/scoreboard/wakeLoad.ts`).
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

const waits = (start: string): DigestFact => ({ kind: 'run-waits', start, waits: 'answer' })
const silent = (start: string): SilentFact => ({ ...run(start), silent: 'ended' })

describe('rule 2: never what it learns otherwise', () => {
  test('a message is delivered to it, and a turn that reported is said by its report: neither is said, whatever it comes with', () => {
    const echoes: [DigestFact, string][] = [
      [report(1), 'child-report:1'],
      [reply(7), 'thread-reply:7'],
      [run('36'), `${ENDED_KEY}36`],
      [{ kind: 'child-finished', session: 's' }, 'child-finished:m:e'],
    ]
    for (const [fact, key] of echoes) expect([fact.kind, learnsOtherwise(fact), wakesAlone(fact, key)]).toEqual([fact.kind, true, false])
    const { facts, wakes } = weigh([...echoes.map(([fact, key]) => ({ fact, key })), { fact: waits('9'), key: 'run-waits:9:answer' }])
    expect([facts, wakes]).toEqual([[waits('9')], 1])
  })

  test('a run that ended with no word wakes; a later such turn of it rides along; a streak that may be blocked wakes', () => {
    expect(wakesAlone(silent('36'), `${SILENT_KEY}36`)).toBe(true)
    expect(wakesAlone(silent('36'), `${ENDED_KEY}36`)).toBe(false)
    expect(weigh([{ fact: silent('36'), key: `${ENDED_KEY}36` }])).toEqual({ facts: [silent('36')], wakes: 0 })
    expect(wakesAlone({ kind: 'child-finished', session: 's', turns: 5 }, 'child-stuck:m:s:1')).toBe(true)
  })

  test('what no message says wakes: someone needed, a stall, a merge, a failed start, a freed limit', () => {
    const facts: [DigestFact, string][] = [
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
  })
})

describe('rule 3: folded', () => {
  test('the same line twice is one', () => {
    expect(folded([{ fact: waits('36') }, { fact: waits('36') }, { fact: waits('37') }]).map((one) => one.fact.start)).toEqual(['36', '37'])
  })

  test('the same line said within SAME_NEWS_MS is not said again; after it, it is', () => {
    const fold = new WakeFold()
    fold.sent(1, [run('35')], 0)
    expect(fold.saidLately(1, run('35'), SAME_NEWS_MS - 1)).toBe(true)
    expect(fold.saidLately(2, run('35'), 1)).toBe(false) // another parent
    expect(fold.saidLately(1, run('36'), 1)).toBe(false)
    expect(fold.saidLately(1, run('35'), SAME_NEWS_MS)).toBe(false)
    expect(weigh([{ fact: waits('1'), key: 'a' }, { fact: { ...run('35'), silent: 'ended' } as SilentFact, key: 'b' }], (fact) => fold.saidLately(1, fact, 1)).facts.map((one) => one.start)).toEqual(['1', '35'])
  })

  test('news waits QUIET_MS with nothing new; what comes meanwhile starts the wait again, never past HOLD_MOST_MS', () => {
    const fold = new WakeFold()
    expect(fold.gate(1, ['run-waits:1'], 0)).toEqual({ act: 'hold', at: QUIET_MS })
    expect(fold.gate(1, ['run-waits:1'], 5_000)).toEqual({ act: 'hold', at: QUIET_MS })
    expect(fold.gate(1, ['run-waits:1', 'run-stalled:2'], 10_000)).toEqual({ act: 'hold', at: 10_000 + QUIET_MS })
    expect(fold.gate(1, ['run-waits:1', 'run-stalled:2'], 10_000 + QUIET_MS)).toEqual({ act: 'send' })
    const busy = new WakeFold()
    let at = 0
    for (; at < HOLD_MOST_MS; at += QUIET_MS / 2) expect(busy.gate(1, [`k${at}`], at).act).toBe('hold')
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
  test('the digest has a line for each fact weighed', () => {
    const { facts } = weigh([{ fact: report(1723), key: 'child-report:1723' }, { fact: waits('36'), key: 'run-waits:36:answer' }])
    const body = parentDigest({ wake: 1, facts, budget: { atWork: 1, atWorkLimit: 10, startsLeft: 1, startsLimit: 12 }, open: { watches: 0, queued: 0 } })
    expect(body.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(1)
    expect(body).toStartWith('⟦Sub-spaces · wake #1⟧ 1 thing in your sub-spaces.')
  })
})

/**
 * The reference hour (`wakeLoad.ts`), measured on the watcher itself: ten runs reporting three times each, three
 * questions, two permission prompts, and a conversation of the person's. The rules before 2026-12-17 sent 20
 * wakes of 2,323 tokens for it, as many as its cap let through.
 */
describe('a parent’s reference hour', () => {
  test('two wakes: the prompt that stayed, and the run that never said anything; no message is named in either', async () => {
    const { wakes, tokens } = await wakeLoad()
    console.log(`the reference hour: ${wakes.length} wakes, ${tokens} tokens`)
    expect(wakes).toHaveLength(2)
    expect(wakes[0]!.body).toContain('blocked on a permission prompt: “git push origin HEAD”')
    expect(wakes[1]!.body).toContain('ended its turn without a report')
    expect(wakes.map((one) => one.body).join('\n')).not.toMatch(/reported \(message|read_messages thread|finished its turn/)
  })
})

/** The sequence of Jalez/kehikko#1066 (`reportWakes.ts`), over the real message store and the protocol's own delivery. */
describe('results a conversation read in its turn', () => {
  test('start no turn after it; before, each started one', async () => {
    expect(await reportWakes('before')).toHaveLength(4)
    expect(await reportWakes('now')).toEqual([])
  })
})

const LOG = logOf('root-wakes-2026-12-14.json')
const AFTERNOON = logOf('root-wakes-2026-12-14-afternoon.json')

describe('replay: Root’s wakes #100 to #136 of 2026-12-14', () => {
  const before = replay(LOG, BEFORE)
  const after = replay(LOG, AFTER)
  const lines = (wakes: { facts: DigestFact[] }[]) => wakes.flatMap((one) => one.facts.map((fact) => `${fact.kind} ${fact.start ?? fact.message ?? ''}`.trim()))

  test('the old rules replay the log as it was: 37 wakes', () => {
    expect(LOG.wakes.map((one) => one.n)).toEqual(Array.from({ length: 37 }, (_, n) => 100 + n))
    expect(before).toHaveLength(37)
  })

  test('the new rules: only the freed limits, which no message says', () => {
    const saved = before.length - after.length
    console.log(`wakes #100–#136: ${before.length} before, ${after.length} after; ${saved} fewer, about ${((saved * TOKENS_A_WAKE) / 1e6).toFixed(1)}M tokens of Root's at ${Math.round(TOKENS_A_WAKE / 1000)}k a wake`)
    expect(new Set(after.flatMap((one) => one.facts.map((fact) => fact.kind)))).toEqual(new Set(['limit-freed']))
  })

  test('run 35, closed hours before, is never said; and no line is said twice', () => {
    expect(lines(before).filter((line) => line === 'run-finished 35')).toHaveLength(2)
    expect(lines(after)).not.toContain('run-finished 35')
    for (const wake of after) expect(new Set(wake.facts.map((fact) => JSON.stringify(fact))).size).toBe(wake.facts.length)
  })

  test('nothing for Root is lost: every freed limit is said; every report and question reached it as its message', () => {
    expect(LOG.wakes.flatMap((one) => one.facts).some((fact) => fact.kind === 'limit-freed')).toBe(true)
    for (const fact of LOG.wakes.flatMap((one) => one.facts)) expect([fact.kind, fact.kind === 'limit-freed' || learnsOtherwise(fact)]).toEqual([fact.kind, true])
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

  test('the new rules: the freed limit, and two conversations that went on and on with nothing said; nothing else', () => {
    console.log(`wakes #137–#210: ${before.length} before, ${after.length} after`)
    expect(after.map((one) => one.facts.map((fact) => [fact.kind, fact.turns ?? null]))).toEqual([[['limit-freed', null]], [['child-finished', 5]], [['child-finished', 5]]])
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

  test('the new rules: none; the report is its own message', () => {
    expect(replay(log, AFTER)).toEqual([])
  })
})
