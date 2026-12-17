import { describe, expect, test } from 'bun:test'

import { doorWake, ExitRestarts, INSTALLING_FOR_MS, lifecycleOf, STARTING_FOR_MS, toStart, type Doing, type Standing } from '../server/modules/lifecycle.ts'
import { HUNG_AFTER_MS, hungNow, RECOVER_BACKOFF_MS, Recovery, RECOVERY_INBOX_AFTER, toRecover } from '../server/modules/recovery.ts'
import { recoveryItem } from '../server/modules/recoveryInbox.ts'
import { ModuleStates } from '../server/supervisor/state.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'
import { downId, downModuleOf, RECOVERY_CHOICES, RECOVERY_MODULE } from '../src/shared/moduleRecovery.ts'
import { noticeOf } from '../src/host/standing.ts'

/*
 * What the supervisor believes about each module (`server/supervisor/state.ts`), and the events
 * that change several of those beliefs at once. The supervisor's behaviour with them is pinned
 * from outside in `supervisor.test.ts`.
 */

describe('ModuleStates', () => {
  test('a run: its end is the news, it is starting, and asleep or failed stops being believed', () => {
    const states = new ModuleStates()
    states.sleeping.set('a', 1)
    states.failures.set('a', { line: 'it stopped', detail: [] })
    states.ran('a', 5)
    expect(states.runs.get('a')).toBe(5)
    expect(states.starting.get('a')).toBe(5)
    expect(states.sleeping.has('a')).toBe(false)
    expect(states.failures.has('a')).toBe(false)
  })

  test('answering, however it came back: not starting, asleep or failed; its run is still the one whose end is news', () => {
    const states = new ModuleStates()
    states.ran('a', 5)
    states.sleeping.set('a', 6)
    states.failures.set('a', { line: 'x', detail: [] })
    states.answering('a')
    expect([states.starting.has('a'), states.sleeping.has('a'), states.failures.has('a')]).toEqual([false, false, false])
    expect(states.runs.get('a')).toBe(5)
  })

  test('a press: the ends are counted again and nothing waits', () => {
    let now = 0
    const states = new ModuleStates(new ExitRestarts(() => now))
    states.exitRestarts.ended('a')
    expect(states.exitRestarts.ended('a').wait).toBeGreaterThan(0)
    states.exitHeld.set('a', 10_000)
    expect(states.heldAfterEnd('a', 9_999)).toBe(true)
    expect(states.heldAfterEnd('a', 10_000)).toBe(false)
    states.pressed('a')
    expect(states.heldAfterEnd('a', 0)).toBe(false)
    now = 1
    expect(states.exitRestarts.ended('a')).toEqual({ wait: 0, times: 1, often: false })
  })

  test('a module whose registration is gone is forgotten: starting, asleep, failed, stopped by the person, its scope', () => {
    const states = new ModuleStates()
    for (const id of ['gone', 'here']) {
      states.ran(id, 1)
      states.sleeping.set(id, 2)
      states.failures.set(id, { line: 'x', detail: [] })
      states.stoppedByPerson.stop(id)
      states.scopeRead.set(id, { id } as never)
    }
    states.forgetAllBut(new Set(['here']))
    expect([states.starting.has('gone'), states.sleeping.has('gone'), states.failures.has('gone'), states.stoppedByPerson.has('gone'), states.scopeRead.has('gone')]).toEqual([false, false, false, false, false])
    expect([states.starting.has('here'), states.sleeping.has('here'), states.failures.has('here'), states.stoppedByPerson.has('here'), states.scopeRead.has('here')]).toEqual([true, true, true, true, true])
  })
})

/*
 * A module a kehikko shows comes back by itself: the policy (`lifecycle.ts`) and the record of
 * what failed (`state.ts`), with no process and no clock but the one passed in. The supervisor doing
 * it with the injected clock is `supervisor-core.test.ts` ("a hung process of ours").
 */

const base: Standing = {
  id: 'a',
  needed: true,
  answering: false,
  startable: true,
  ours: false,
  keep: false,
  idleSince: null,
  starting: false,
}

describe('toStart and toRecover', () => {
  test('a needed module nothing answers for is started; one of ours is not started beside itself', () => {
    expect(toStart([base])).toEqual(['a'])
    expect(toStart([{ ...base, ours: true }])).toEqual([])
    expect(toStart([{ ...base, ours: true, hung: true }])).toEqual([])
  })

  test('a hung process of ours that a kehikko or its project has is recovered — stopped first, by `recover`', () => {
    const hung = { ...base, ours: true, hung: true }
    expect(toRecover([hung])).toEqual(['a'])
    expect(toRecover([{ ...hung, needed: false, warm: 0 }])).toEqual(['a'])
    /* Busy-and-hung is still `answering` in the reach sense: recovered all the same. */
    const busy: Standing = { ...hung, answering: true }
    expect(toRecover([busy])).toEqual(['a'])
  })

  test('never recovered: not hung, not needed, starting, its try not due or stopped by a person, kept, not startable', () => {
    const hung = { ...base, ours: true, hung: true }
    expect(toRecover([{ ...hung, hung: false }])).toEqual([])
    expect(toRecover([{ ...hung, needed: false }])).toEqual([])
    expect(toRecover([{ ...hung, starting: true }])).toEqual([])
    expect(toRecover([{ ...hung, failed: true }])).toEqual([])
    expect(toRecover([{ ...hung, keep: true }])).toEqual([])
    expect(toRecover([{ ...hung, startable: false }])).toEqual([])
    expect(toRecover([{ ...hung, ours: false }])).toEqual([])
  })
})

describe('hungNow', () => {
  const now = 1_000_000
  const facts = { ours: true, answering: false, starting: false, neverAnswered: false, silentSince: now, now }

  test('run and never answered, its start over: hung at once', () => {
    expect(hungNow({ ...facts, neverAnswered: true, silentSince: null })).toBe(true)
  })

  test('answered once, then silent or busy: hung after HUNG_AFTER_MS, not before', () => {
    expect(hungNow({ ...facts, silentSince: now - HUNG_AFTER_MS + 1 })).toBe(false)
    expect(hungNow({ ...facts, silentSince: now - HUNG_AFTER_MS })).toBe(true)
  })

  test('never hung: not ours, answering, or still starting', () => {
    const long = { ...facts, silentSince: now - 10 * HUNG_AFTER_MS, neverAnswered: true }
    expect(hungNow({ ...long, ours: false })).toBe(false)
    expect(hungNow({ ...long, answering: true })).toBe(false)
    expect(hungNow({ ...long, starting: true })).toBe(false)
  })
})

describe('starting holds while our process is alive and still printing, within the install bound', () => {
  const ran = 0
  const doing = (over: Partial<Doing>): Doing => ({ work: null, ranAt: ran, alive: true, installing: false, asleep: false, levelling: false, ...over })

  test('past STARTING_FOR_MS, printing a moment ago: still starting', () => {
    const now = STARTING_FOR_MS + 60_000
    expect(lifecycleOf(true, doing({ printedAt: now - 1_000 }), now)).toBe('starting')
  })

  test('past STARTING_FOR_MS and printing nothing for as long: not starting (it is hung)', () => {
    const now = STARTING_FOR_MS + 60_000
    expect(lifecycleOf(true, doing({ printedAt: now - STARTING_FOR_MS }), now)).toBeUndefined()
    expect(lifecycleOf(true, doing({ printedAt: null }), now)).toBeUndefined()
  })

  test('a process that ended, or one past the install bound, is not starting however recently it printed', () => {
    expect(lifecycleOf(true, doing({ alive: false, printedAt: STARTING_FOR_MS + 1 }), STARTING_FOR_MS + 2)).toBeUndefined()
    expect(lifecycleOf(true, doing({ printedAt: INSTALLING_FOR_MS }), INSTALLING_FOR_MS + 1)).toBeUndefined()
  })
})

describe('Recovery: never given up on, only calmer', () => {
  test('1 s, 5 s, 30 s, then every 5 minutes, and on', () => {
    const recovery = new Recovery()
    const waits = Array.from({ length: 8 }, () => recovery.next('a'))
    expect(waits).toEqual([1_000, 5_000, 30_000, 300_000, 300_000, 300_000, 300_000, 300_000])
    expect(Math.max(...waits)).toBe(RECOVER_BACKOFF_MS.at(-1)!)
    expect(recovery.times('a')).toBe(8)
  })

  test('an answer or a press begins it again', () => {
    const states = new ModuleStates()
    states.failed('a', () => ({ line: 'x', detail: [] }), 0)
    states.failed('a', () => ({ line: 'x', detail: [] }), 0)
    states.answering('a')
    expect(states.recovery.times('a')).toBe(0)
    states.failed('a', () => ({ line: 'x', detail: [] }), 0)
    states.pressed('a')
    expect(states.failed('a', () => ({ line: 'x', detail: [] }), 0)).toBe(RECOVER_BACKOFF_MS[0]!)
  })
})

describe('ModuleStates: what failed, when it is tried again, and when the Inbox says it', () => {
  test('held until its try is due, then free to start; a due try is armed once', () => {
    const states = new ModuleStates()
    const armed: number[] = []
    states.onRetry = (at) => void armed.push(at)
    const at = states.failed('a', (next) => ({ line: `tries at ${next}`, detail: ['x'] }), 100)
    expect(at).toBe(100 + RECOVER_BACKOFF_MS[0]!)
    expect(states.failures.get('a')).toEqual({ line: `tries at ${at}`, detail: ['x'], retryAt: at })
    expect(states.held('a', at - 1)).toBe(true)
    expect(states.held('a', at)).toBe(false)
    expect(armed).toEqual([at])
  })

  test('the Inbox is told from the third failure in a row, once, and until it answers or a person stops it', () => {
    const states = new ModuleStates()
    let told = 0
    states.onTroubles = () => void told++
    for (let i = 1; i < RECOVERY_INBOX_AFTER; i++) states.failed('a', () => ({ line: 'x', detail: [] }), 0)
    expect(states.troubles.size).toBe(0)
    states.failed('a', () => ({ line: 'x', detail: ['boom'] }), 0)
    expect(states.troubles.get('a')).toMatchObject({ times: RECOVERY_INBOX_AFTER, detail: ['boom'] })
    /* A try that starts it again (`ran`) does not take the item away. */
    states.ran('a', 1)
    expect(states.troubles.has('a')).toBe(true)
    states.answering('a')
    expect(states.troubles.has('a')).toBe(false)
    for (let i = 0; i < RECOVERY_INBOX_AFTER; i++) states.failed('b', () => ({ line: 'x', detail: [] }), 0)
    states.stopped('b')
    expect([states.troubles.has('b'), states.failures.has('b')]).toEqual([false, false])
    expect(told).toBe(4)
  })

  test('a person’s Stop is never retried: the door refuses, and a held failure is not woken by a call', () => {
    const facts = { personStopped: false, failed: false, registered: true, startable: true }
    expect(doorWake({ ...facts, personStopped: true })).toBe('refuse')
    expect(doorWake({ ...facts, failed: true })).toBe('none')
    expect(doorWake(facts)).toBe('start')
  })
})

describe('the Inbox item and the container', () => {
  test('one item per module: why, when the next try is, and Try now / Open the log — never a bare Start', () => {
    const item = recoveryItem('kehikot.claude', 'Claude', { line: 'Claude was started and stopped again (exit code 1).', detail: ['', 'Error: port in use'], times: 4, retryAt: Date.now() + 300_000 }, '/logs/kehikot.claude.log')
    expect(item.id).toBe(downId('kehikot.claude'))
    expect(item.label).toContain('Claude keeps failing — Kehikot tries again at')
    expect(item.detail).toBe('Last printed: Error: port in use')
    expect(item.question?.choices).toEqual([RECOVERY_CHOICES.now, RECOVERY_CHOICES.log])
    expect(item.question?.text).toContain('exit code 1')
    expect(item.question?.text).toContain('/logs/kehikot.claude.log')
    expect(downModuleOf(item.id)).toBe('kehikot.claude')
    expect(isHostQuestion({ module: RECOVERY_MODULE, id: item.id, origin: 'host' }, 'answer')).toBe(true)
    expect(isHostQuestion({ module: RECOVERY_MODULE, id: item.id, origin: 'activity' }, 'answer')).toBe(false)
  })

  test('while the host retries, the container says when and its Start is only “now”', () => {
    const showing = { kind: 'notice', condition: 'silent', asleep: false, line: 'A was started and stopped again.' } as Parameters<typeof noticeOf>[0]
    expect(noticeOf(showing, { again: 123 })).toMatchObject({ offer: 'start', again: 123 })
    expect(noticeOf(showing, {}).again).toBeUndefined()
  })
})
