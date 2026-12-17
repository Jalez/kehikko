import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'

import { inUse, LEFT_ALONE_MS, pageSays, together, type PageSays, type SpareFacts } from '../src/shared/pageSpare.ts'
import { settingsRoute } from '../server/settings/agentSettings.ts'
import { AutoUpdates, readAutoUpdates, writeAutoUpdates, type Applied, type Facts } from '../server/modules/autoUpdates.ts'
import type { Checkout } from '../server/modules/updatePlaces.ts'
import {
  BUNDLE_ASK_EVERY_MS,
  decide,
  holdsShells,
  isMajor,
  RETRY_AFTER_MS,
  waitSaid,
  type Candidate,
  type Live,
} from '../src/shared/autoUpdates.ts'
import { heldIn, HELD_PATH, liveSessions } from '../server/modules/liveSessions.ts'
import type { ModuleRelease } from '../src/shared/moduleReleases.ts'
import { autoToldSchema } from '../src/host/autoUpdatesRead.ts'
import { indicator, moduleRow, previewText, restartNowWord } from '../src/host/updateModel.ts'

/**
 * "Keep modules up to date automatically": the decision table, and the one
 * thing that acts on it (`server/modules/autoUpdates.ts`), with every process and git
 * call handed in. Nothing here touches a real install.
 */

const NOW = 1_700_000_000_000

const release = (over: Partial<ModuleRelease> = {}): ModuleRelease => ({
  follows: 'release',
  installed: 'v1.5.0',
  newest: 'v1.6.0',
  target: 'v1.6.0',
  notes: ['v1.6.0'],
  needsNewer: null,
  repo: 'Jalez/kehikko-thing',
  error: null,
  ...over,
})

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  on: true,
  installed: true,
  reading: { release: release(), blocked: null },
  pinned: [],
  running: false,
  onScreen: false,
  holdsShells: false,
  kept: false,
  busy: false,
  failed: null,
  checking: true,
  now: NOW,
  ...over,
})

describe('the decision table', () => {
  test('not running: now', () => {
    expect(decide(candidate())).toEqual({ do: 'now', target: 'v1.6.0', major: false })
  })

  test('running but not on screen: now (restarted quietly)', () => {
    expect(decide(candidate({ running: true, onScreen: false }))).toMatchObject({ do: 'now' })
  })

  test('on screen and running: when it is next off screen', () => {
    expect(decide(candidate({ running: true, onScreen: true }))).toMatchObject({ do: 'wait', until: 'off-screen', target: 'v1.6.0' })
  })

  test('on screen but not running (it is about to start): now, before it starts', () => {
    expect(decide(candidate({ running: false, onScreen: true }))).toMatchObject({ do: 'now' })
  })

  test('holding live work: when it next stops, wherever it is', () => {
    expect(decide(candidate({ running: true, holdsShells: true }))).toMatchObject({ do: 'wait', until: 'stopped', shells: true })
    expect(decide(candidate({ running: true, onScreen: true, holdsShells: true }))).toMatchObject({ do: 'wait', until: 'stopped' })
    /* Once it has stopped, it goes. */
    expect(decide(candidate({ running: false, holdsShells: true }))).toMatchObject({ do: 'now' })
  })

  test('one that can hold sessions goes when none is busy, on screen or not', () => {
    const holder = { running: true, onScreen: true, holdsShells: true }
    expect(decide(candidate({ ...holder, live: { sessions: 0, busy: 0 } }))).toMatchObject({ do: 'now' })
    expect(decide(candidate({ ...holder, live: { sessions: 3, busy: 0 } }))).toMatchObject({ do: 'now' })
    expect(decide(candidate({ ...holder, live: { sessions: 3, busy: 1 } }))).toMatchObject({ do: 'wait', until: 'stopped', live: { sessions: 3, busy: 1 } })
    /* Not told is not idle. */
    expect(decide(candidate({ ...holder, live: null }))).toMatchObject({ do: 'wait', until: 'stopped' })
    /* Kept is the person's word, whatever it holds. */
    expect(decide(candidate({ ...holder, kept: true, live: { sessions: 0, busy: 0 } }))).toMatchObject({ do: 'wait', until: 'stopped' })
  })

  test('kept by its registration: when it next stops', () => {
    expect(decide(candidate({ running: true, kept: true }))).toMatchObject({ do: 'wait', until: 'stopped', shells: false })
  })

  test('pinned: never by itself', () => {
    expect(decide(candidate({ pinned: ['v1.2.0'] }))).toMatchObject({ do: 'wait', until: 'pinned', detail: 'v1.2.0' })
  })

  test('only newer releases that need a newer Kehikot: it waits for the app', () => {
    const waiting = release({
      target: null,
      newest: 'v1.5.0',
      needsNewer: { tag: 'v1.7.0', protocol: '2.30.0' },
      works: { 'v1.7.0': { kind: 'from', need: '2.30.0', from: '0.1.70', until: null } },
    })
    const decided = decide(candidate({ reading: { release: waiting, blocked: null } }))
    expect(decided).toEqual({ do: 'wait', until: 'app', target: 'v1.7.0', detail: '0.1.70' })
    if (decided.do === 'wait') expect(waitSaid('Paper', decided)).toBe('Paper needs Kehikot 0.1.70 or later. It updates once you do.')
  })

  test('a checkout somebody edits (not installed): never', () => {
    expect(decide(candidate({ installed: false }))).toEqual({ do: 'nothing' })
  })

  test('a copy that follows main (no release yet): never; a press, as before', () => {
    expect(decide(candidate({ reading: { release: release({ follows: 'main', installed: null, target: null }), blocked: null } }))).toEqual({ do: 'nothing' })
  })

  test('refused by update (changes of its own): never, with why', () => {
    expect(decide(candidate({ reading: { release: release(), blocked: 'there are uncommitted changes' } }))).toMatchObject({ do: 'wait', until: 'held' })
  })

  test('the switch off: nothing at all', () => {
    expect(decide(candidate({ on: false }))).toEqual({ do: 'nothing' })
    expect(decide(candidate({ on: false, running: true, onScreen: true }))).toEqual({ do: 'nothing' })
  })

  test('up to date, unreadable, or a person already updating it: nothing', () => {
    expect(decide(candidate({ reading: { release: release({ target: null }), blocked: null } }))).toEqual({ do: 'nothing' })
    expect(decide(candidate({ reading: null }))).toEqual({ do: 'nothing' })
    expect(decide(candidate({ busy: true }))).toEqual({ do: 'nothing' })
  })

  test('a failure waits for the next check: not on a re-decision, not on a check too soon', () => {
    const failed = { target: 'v1.6.0', at: NOW, why: 'bun install failed' }
    expect(decide(candidate({ failed, checking: false, now: NOW + RETRY_AFTER_MS * 10 }))).toMatchObject({ do: 'wait', until: 'retry' })
    expect(decide(candidate({ failed, checking: true, now: NOW + 60_000 }))).toMatchObject({ do: 'wait', until: 'retry' })
    expect(decide(candidate({ failed, checking: true, now: NOW + RETRY_AFTER_MS }))).toMatchObject({ do: 'now' })
    /* A newer release than the one that failed is a new try. */
    expect(decide(candidate({ failed: { ...failed, target: 'v1.5.5' }, checking: true, now: NOW + 1 }))).toMatchObject({ do: 'now' })
  })

  test('a release whose bundle is not up yet waits until it is due again, and what is on screen is said first', () => {
    const paused = { target: 'v1.6.0', until: 'bundle' as const, again: NOW + 1 }
    expect(decide(candidate({ paused }))).toMatchObject({ do: 'wait', until: 'bundle', target: 'v1.6.0' })
    expect(decide(candidate({ paused, checking: false, now: NOW + 1 }))).toMatchObject({ do: 'now' })
    expect(decide(candidate({ paused, running: true, onScreen: true }))).toMatchObject({ do: 'wait', until: 'off-screen' })
  })

  test('a major version jump is taken, and marked', () => {
    expect(decide(candidate({ reading: { release: release({ target: 'v2.0.0' }), blocked: null } }))).toEqual({ do: 'now', target: 'v2.0.0', major: true })
    expect(isMajor('v1.9.0', 'v2.0.0')).toBe(true)
    expect(isMajor('v1.5.0', 'v1.6.0')).toBe(false)
    expect(isMajor(null, 'v2.0.0')).toBe(false)
  })

  test('the words for each wait', () => {
    expect(waitSaid('Terminal', { until: 'stopped', target: 'v1.2.0', detail: null, shells: true })).toBe('Terminal updates when its sessions end')
    expect(waitSaid('Journeys', { until: 'off-screen', target: 'v1.6.0', detail: null })).toBe('Journeys updates when you leave its kehikko')
    expect(waitSaid('Paper', { until: 'app', target: 'v2.0.0', detail: '' })).toBe('Paper needs a newer Kehikot. It updates once you update Kehikot.')
    expect(waitSaid('Notes', { until: 'pinned', target: 'v1.6.0', detail: 'v1.2.0' })).toBe('Notes is pinned to v1.2.0, so it is not updated automatically')
    expect(waitSaid('Notes', { until: 'retry', target: 'v1.6.0', detail: 'bun install failed.' })).toBe(
      'Notes could not be updated to 1.6.0: bun install failed. It will try again at the next check.',
    )
    expect(waitSaid('Notes', { until: 'bundle', target: 'v1.6.0', detail: null })).toBe('Notes updates to 1.6.0 once its download is ready')
  })

  test('which modules hold live work: whatever says holds live-sessions (protocol 2.33.0), by any id', () => {
    expect(holdsShells({ id: 'kehikot.someagent', holds: ['live-sessions'] })).toBe(true)
    expect(holdsShells({ id: 'kehikot.someagent', holds: ['cache'] })).toBe(false)
    expect(holdsShells({ id: 'kehikot.someagent' })).toBe(false)
    expect(holdsShells({ id: 'kehikot.journeys' })).toBe(false)
    expect(restartNowWord({ holds: true })).toBe('Restart now (ends its shells)')
  })

  test('a copy released before holds was a word keeps its old answer, until it says anything about holds', () => {
    for (const id of ['kehikot.terminal', 'kehikot.claude', 'kehikot.codex']) {
      expect(holdsShells({ id })).toBe(true)
      expect(holdsShells({ id, holds: null })).toBe(true)
      /* Once it says holds, what it says is the answer. */
      expect(holdsShells({ id, holds: [] })).toBe(false)
    }
  })
})

/* ---- the one that acts ---- */

const reading = (id: string, over: Partial<ModuleRelease> = {}, more: Partial<Checkout> = {}): Checkout => ({
  id,
  name: id,
  dir: `/scratch/installed/${id}`,
  branch: null,
  commit: 'abc1234',
  dirty: false,
  upstream: 'v1.6.0',
  behind: 1,
  ahead: 0,
  incoming: [],
  fetchFailed: null,
  blocked: null,
  release: release(over),
  ...more,
})

function harness(start: Record<string, Partial<Facts>> = {}, outcome: (id: string) => Applied = () => ({ ok: true, checkout: null }), live?: (id: string) => Live | null, page?: (id: string) => PageSays | null) {
  let on = true
  let now = NOW
  const facts = new Map<string, Facts>()
  for (const [id, over] of Object.entries(start)) {
    facts.set(id, { name: id, installed: true, pinned: [], running: false, onScreen: false, holdsShells: false, kept: false, busy: false, ...over })
  }
  const applied: string[] = []
  const pendingWhileApplying: boolean[] = []
  let changes = 0
  const auto = new AutoUpdates({
    on: () => on,
    facts: (id) => facts.get(id) ?? null,
    async apply(id) {
      applied.push(id)
      pendingWhileApplying.push(auto.pending(id))
      return outcome(id)
    },
    changed: () => (changes += 1),
    ...(live ? { live: async (id: string) => live(id) } : {}),
    ...(page ? { page: async (id: string) => page(id) } : {}),
    log: () => {},
    now: () => now,
  })
  return {
    auto,
    applied,
    pendingWhileApplying,
    set(id: string, over: Partial<Facts>) {
      facts.set(id, { ...facts.get(id)!, ...over })
    },
    turn(next: boolean) {
      on = next
      return auto.turned(next)
    },
    later(ms: number) {
      now += ms
    },
    changes: () => changes,
    now: () => now,
  }
}

describe('AutoUpdates: what a check found is taken, or waits', () => {
  test('a module that is not running is updated at once, and said as updated', async () => {
    const h = harness({ a: {} })
    await h.auto.found([reading('a')])
    expect(h.applied).toEqual(['a'])
    expect(h.pendingWhileApplying).toEqual([true])
    expect(h.auto.said().updated).toMatchObject([{ id: 'a', from: '1.5.0', to: '1.6.0', major: false }])
    expect(h.auto.said().waiting).toEqual({})
    expect(h.changes()).toBeGreaterThan(0)
  })

  test('a pinned module is untouched', async () => {
    const h = harness({ a: { pinned: ['v1.2.0'] } })
    await h.auto.found([reading('a')])
    await h.auto.moved()
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('a')).toMatchObject({ until: 'pinned' })
  })

  test('one that needs a newer Kehikot waits, and is never applied', async () => {
    const h = harness({ paper: {} })
    await h.auto.found([reading('paper', { target: null, needsNewer: { tag: 'v2.0.0', protocol: '3.0.0' } })])
    await h.auto.moved()
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('paper')).toMatchObject({ until: 'app', target: 'v2.0.0' })
  })

  test('a checkout somebody edits is never updated', async () => {
    const h = harness({ mine: { installed: false } })
    await h.auto.found([reading('mine')])
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('mine')).toBeNull()
  })

  test('one holding sessions is deferred until it stops, then applied', async () => {
    const h = harness({ 'kehikot.terminal': { running: true, onScreen: true, holdsShells: true } })
    await h.auto.found([reading('kehikot.terminal')])
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('kehikot.terminal')).toMatchObject({ until: 'stopped', shells: true })
    /* Off screen is not enough: its sessions still run. */
    h.set('kehikot.terminal', { onScreen: false })
    await h.auto.moved()
    expect(h.applied).toEqual([])
    /* Its sessions ended and it stopped. */
    h.set('kehikot.terminal', { running: false })
    await h.auto.moved()
    expect(h.applied).toEqual(['kehikot.terminal'])
    expect(h.auto.waiting('kehikot.terminal')).toBeNull()
  })

  const agent = { running: true, onScreen: true, holdsShells: true }

  test('one that can hold sessions and holds none is updated at once, on screen', async () => {
    const h = harness({ agent }, undefined, () => ({ sessions: 0, busy: 0 }))
    await h.auto.found([reading('agent')])
    expect(h.applied).toEqual(['agent'])
    expect(h.auto.said().waiting).toEqual({})
  })

  test('one with a busy session waits, saying so, and goes at the first look with none busy', async () => {
    let live: Live | null = { sessions: 2, busy: 1 }
    const h = harness({ agent }, undefined, () => live)
    await h.auto.found([reading('agent')])
    await h.auto.look()
    expect(h.applied).toEqual([])
    expect(waitSaid('Codex', h.auto.waiting('agent')!)).toBe('Codex updates as soon as its sessions are idle: 1 of 2 busy now')
    /* The host deciding again asks nothing and changes nothing. */
    await h.auto.moved()
    expect(h.auto.waiting('agent')).toMatchObject({ live: { sessions: 2, busy: 1 } })
    live = { sessions: 2, busy: 0 }
    await h.auto.look()
    expect(h.applied).toEqual(['agent'])
  })

  test('a turn that begins between the look and the restart is not cut off', async () => {
    const answers: Live[] = [{ sessions: 1, busy: 0 }, { sessions: 1, busy: 1 }]
    const h = harness({ agent }, undefined, () => answers.shift() ?? { sessions: 1, busy: 0 })
    await h.auto.found([reading('agent')])
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('agent')).toMatchObject({ until: 'stopped', live: { sessions: 1, busy: 1 } })
    await h.auto.look()
    expect(h.applied).toEqual(['agent'])
  })

  test('one whose sessions cannot be told, or that is kept, waits until it stops', async () => {
    const h = harness({ agent, kept: { ...agent, kept: true } }, undefined, (id) => (id === 'kept' ? { sessions: 0, busy: 0 } : null))
    await h.auto.found([reading('agent'), reading('kept')])
    await h.auto.look()
    expect(h.applied).toEqual([])
    h.set('agent', { running: false })
    await h.auto.moved()
    expect(h.applied).toEqual(['agent'])
  })

  test('one on screen waits, and is applied once it is off screen', async () => {
    const h = harness({ journeys: { running: true, onScreen: true } })
    await h.auto.found([reading('journeys')])
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('journeys')).toMatchObject({ until: 'off-screen' })
    await h.auto.moved()
    expect(h.applied).toEqual([])
    h.set('journeys', { onScreen: false })
    await h.auto.moved()
    expect(h.applied).toEqual(['journeys'])
  })

  test('the switch off: nothing automatic, and turning it off forgets what waited', async () => {
    const h = harness({ a: {}, b: { running: true, onScreen: true } })
    await h.turn(false)
    await h.auto.found([reading('a'), reading('b')])
    await h.auto.moved()
    expect(h.applied).toEqual([])
    expect(h.auto.said()).toMatchObject({ on: false, waiting: {} })

    const g = harness({ b: { running: true, onScreen: true } })
    await g.auto.found([reading('b')])
    expect(g.auto.waiting('b')).not.toBeNull()
    await g.turn(false)
    g.set('b', { onScreen: false })
    await g.auto.moved()
    expect(g.applied).toEqual([])
    expect(g.auto.said().waiting).toEqual({})
  })

  test('turning it on takes what the last checks found, with no check of its own', async () => {
    const h = harness({ a: {} })
    await h.turn(false)
    await h.auto.found([reading('a')])
    expect(h.applied).toEqual([])
    await h.turn(true)
    expect(h.applied).toEqual(['a'])
  })

  test('a failure backs off to the next check, never a loop', async () => {
    let fail = true
    const h = harness({ a: {} }, () => (fail ? { ok: false, why: 'bun install failed' } : { ok: true, checkout: null }))
    await h.auto.found([reading('a')])
    expect(h.applied).toEqual(['a'])
    expect(h.auto.waiting('a')).toMatchObject({ until: 'retry', detail: 'bun install failed' })
    /* Every re-decision between checks leaves it alone. */
    for (let i = 0; i < 5; i += 1) await h.auto.moved()
    /* So does a check that comes too soon (a second window, a focus). */
    h.later(60_000)
    await h.auto.found([reading('a')])
    expect(h.applied).toEqual(['a'])
    /* The next check proper tries again. */
    fail = false
    h.later(RETRY_AFTER_MS)
    await h.auto.found([reading('a')])
    expect(h.applied).toEqual(['a', 'a'])
    expect(h.auto.waiting('a')).toBeNull()
    expect(h.auto.said().updated).toHaveLength(1)
  })

  /* Screenplay's update was said four times before it had happened once: each look at a release whose
     bundle was not up yet counted as an update made. */
  test('an update that waits twice for its bundle and then lands is said once, when it lands', async () => {
    let looks = 0
    const h: ReturnType<typeof harness> = harness({ a: {} }, () => {
      looks += 1
      return looks < 3 ? { ok: 'waits', until: 'bundle', again: h.now() + BUNDLE_ASK_EVERY_MS } : { ok: true, checkout: reading('a', { installed: 'v1.6.0', target: null }) }
    })
    await h.auto.found([reading('a')])
    expect(h.auto.said().updated).toEqual([])
    expect(h.auto.waiting('a')).toMatchObject({ until: 'bundle', target: 'v1.6.0' })
    h.later(BUNDLE_ASK_EVERY_MS)
    await h.auto.moved()
    expect(looks).toBe(2)
    expect(h.auto.said().updated).toEqual([])
    h.later(BUNDLE_ASK_EVERY_MS)
    await h.auto.moved()
    expect(looks).toBe(3)
    expect(h.auto.said().updated).toMatchObject([{ id: 'a', from: '1.5.0', to: '1.6.0' }])
    expect(h.auto.waiting('a')).toBeNull()
    /* And nothing that comes after says it again. */
    await h.auto.moved()
    await h.auto.found([reading('a', { installed: 'v1.6.0', target: null })])
    expect(looks).toBe(3)
    expect(h.auto.said().updated).toHaveLength(1)
  })

  test('while its bundle is not up, neither checks nor the host deciding again tries before it is due', async () => {
    const h: ReturnType<typeof harness> = harness({ a: {} }, () => ({ ok: 'waits', until: 'bundle', again: h.now() + BUNDLE_ASK_EVERY_MS }))
    await h.auto.found([reading('a')])
    for (let i = 0; i < 5; i += 1) {
      h.later(60_000)
      await h.auto.moved()
      await h.auto.found([reading('a')])
    }
    expect(h.applied).toEqual(['a'])
    expect(h.auto.pending('a')).toBe(false)
    /* A newer release is not the one that was waited for. */
    await h.auto.found([reading('a', { target: 'v1.7.0', newest: 'v1.7.0' })])
    expect(h.applied).toEqual(['a', 'a'])
  })

  test('one held because its module could not be stopped is not said as updated, and is said once when it goes in', async () => {
    const h = harness({ a: { running: true } }, () => ({ ok: 'waits', until: 'stopped' }))
    await h.auto.found([reading('a')])
    await h.auto.found([reading('a')])
    await h.auto.moved()
    expect(h.applied).toEqual(['a'])
    expect(h.auto.said().updated).toEqual([])
    expect(h.auto.waiting('a')).toMatchObject({ until: 'stopped' })
    /* It stopped, and the release went in there (`level`). */
    h.auto.landed('a', 'a', 'v1.5.0', 'v1.6.0')
    expect(h.auto.said().updated).toMatchObject([{ id: 'a', from: '1.5.0', to: '1.6.0' }])
    expect(h.auto.waiting('a')).toBeNull()
  })

  test('the same module and version is listed once, whichever way it landed', async () => {
    const h = harness({ a: {} })
    await h.auto.found([reading('a')])
    h.auto.landed('a', 'a', 'v1.5.0', 'v1.6.0')
    await h.auto.found([reading('a')])
    expect(h.auto.said().updated.map((one) => one.to)).toEqual(['1.6.0'])
  })

  test('a release put in place with the switch off is not said as an automatic one', async () => {
    const h = harness({ a: {} })
    await h.turn(false)
    h.auto.landed('a', 'a', 'v1.5.0', 'v1.6.0')
    expect(h.auto.said().updated).toEqual([])
  })

  test('a check that read it in the middle of its update takes nothing away of how that ended', async () => {
    /* Moved by the update, whose module does not come up: to a check in the middle, there is nothing to do. */
    const middle = reading('a', { installed: 'v1.6.0', target: null }, { behind: 0 })
    const beside: { check(): void } = { check: () => {} }
    const h = harness({ a: {} }, () => {
      beside.check()
      return { ok: false, why: 'it stopped again' }
    })
    const before = h.auto.mark()
    /* Handed in while it runs, with nothing said of when it began; and one that began before it ended, after. */
    beside.check = () => void h.auto.found([middle])
    await h.auto.found([reading('a')])
    await h.auto.moved()
    expect(h.auto.waiting('a')).toMatchObject({ until: 'retry', detail: 'it stopped again' })
    await h.auto.found([middle], before)
    await h.auto.moved()
    expect(h.auto.waiting('a')).toMatchObject({ until: 'retry', detail: 'it stopped again' })
    expect(h.applied).toEqual(['a'])
    /* The next check, begun after it, says what is true now. */
    await h.auto.found([middle], h.auto.mark())
    expect(h.auto.waiting('a')).toBeNull()
  })

  test('one already taken by a press, or put in place when it stopped, is skipped, not failed', async () => {
    const h = harness({ a: {} }, () => ({ ok: 'skipped' }))
    await h.auto.found([reading('a')])
    expect(h.auto.waiting('a')).toBeNull()
    expect(h.auto.said().updated).toEqual([])
  })

  test('a person pressing Update clears what the switch was waiting for', async () => {
    const h = harness({ a: { running: true, onScreen: true } })
    await h.auto.found([reading('a')])
    expect(h.auto.waiting('a')).not.toBeNull()
    h.auto.settled('a')
    h.set('a', { onScreen: false })
    await h.auto.moved()
    expect(h.applied).toEqual([])
  })

  test('a major jump is applied and said as major', async () => {
    const h = harness({ a: {} })
    await h.auto.found([reading('a', { target: 'v2.0.0', newest: 'v2.0.0' })])
    expect(h.auto.said().updated).toMatchObject([{ id: 'a', from: '1.5.0', to: '2.0.0', major: true }])
  })

  test('one at a time; queued modules are held back from starting until theirs is done', async () => {
    const order: string[] = []
    let release1: () => void = () => {}
    const h = harness({ a: {}, b: {} })
    const auto = new AutoUpdates({
      on: () => true,
      facts: (id) => ({ name: id, installed: true, pinned: [], running: false, onScreen: false, holdsShells: false, kept: false, busy: false }),
      async apply(id) {
        order.push(`start ${id}`)
        if (id === 'a') await new Promise<void>((done) => (release1 = done))
        order.push(`end ${id}`)
        return { ok: true, checkout: null }
      },
      changed: () => {},
      log: () => {},
    })
    const going = auto.found([reading('a'), reading('b')])
    await Promise.resolve()
    expect(auto.pending('a')).toBe(true)
    expect(auto.pending('b')).toBe(true)
    release1()
    await going
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b'])
    expect(auto.pending('a') || auto.pending('b')).toBe(false)
    void h
  })
})

describe('an app restart brings the modules along', () => {
  test('what waited on screen before the restart is put in place before its module first starts', async () => {
    /* Before: Journeys was on screen, so its update waited. */
    const before = harness({ 'kehikot.journeys': { running: true, onScreen: true } })
    await before.auto.found([reading('kehikot.journeys')])
    expect(before.applied).toEqual([])

    /* "Restart to update": the host stopped the modules it started, and a new host reads
       the copies' own tags (the check fetched them) before anything is started. */
    const after = harness({ 'kehikot.journeys': { running: false, onScreen: false }, 'kehikot.terminal': { running: false, holdsShells: true } })
    const booting = after.auto.found([reading('kehikot.journeys'), reading('kehikot.terminal', { installed: 'v0.9.0', target: 'v1.0.0' })])
    /* Held back from starting from the moment it was read. */
    expect(after.auto.pending('kehikot.journeys')).toBe(true)
    expect(after.auto.pending('kehikot.terminal')).toBe(true)
    await booting
    expect(after.applied).toEqual(['kehikot.journeys', 'kehikot.terminal'])
    expect(after.auto.said().updated.map((one) => one.id).sort()).toEqual(['kehikot.journeys', 'kehikot.terminal'])
  })

  test('a module kept running across the restart still waits for its stop', async () => {
    const after = harness({ 'kehikot.terminal': { running: true, holdsShells: true, kept: true } })
    await after.auto.found([reading('kehikot.terminal')])
    expect(after.applied).toEqual([])
    expect(after.auto.waiting('kehikot.terminal')).toMatchObject({ until: 'stopped' })
  })
})

describe('the switch is stored on this machine, on by default', () => {
  const fresh = () => {
    const db = new Database(':memory:')
    db.exec('create table if not exists settings (key text primary key, value text not null)')
    return db
  }

  test('on for a new install and for one from before the switch; off once turned off', () => {
    const db = fresh()
    expect(readAutoUpdates(db)).toBe(true)
    writeAutoUpdates(db, false)
    expect(readAutoUpdates(db)).toBe(false)
    writeAutoUpdates(db, true)
    expect(readAutoUpdates(db)).toBe(true)
    db.query("insert into settings (key, value) values ('module-updates', 'not json') on conflict (key) do update set value = excluded.value").run()
    expect(readAutoUpdates(db)).toBe(true)
  })

  test('POST /host/settings { updates: { auto } } changes it and says so', async () => {
    const db = fresh()
    const heard: boolean[] = []
    const route = settingsRoute({
      db,
      status: () => ({ at: 0, running: false, problems: [], modules: [] }),
      updatesChanged: (auto) => heard.push(auto),
      skillsAt: () => '/scratch/.claude/skills',
      hook: () => ({ file: '/scratch/.claude/settings.json', on: false }),
    })
    const url = new URL('http://127.0.0.1/host/settings')
    const got = await (await route(new Request(url), url))!.json()
    expect(got.updates).toEqual({ auto: true })
    const post = (body: unknown) => route(new Request(url, { method: 'POST', body: JSON.stringify(body) }), url)
    const off = await (await post({ updates: { auto: false } }))!.json()
    expect(off.updates).toEqual({ auto: false })
    expect(readAutoUpdates(db)).toBe(false)
    expect(heard).toEqual([false])
    /* The same again is no change, and says nothing. */
    await post({ updates: { auto: false } })
    expect(heard).toEqual([false])
    expect((await post({ updates: { auto: 'yes' } }))!.status).toBe(400)
  })
})

describe('the Updates menu says what waits, and does not count it', () => {
  test('a scheduled update is a row with its reason, and the header does not ask for a press', () => {
    const one = { ...reading('kehikot.terminal'), name: 'Terminal' }
    const row = moduleRow(one, null, null, undefined, { auto: { until: 'stopped', target: 'v1.6.0', detail: null, shells: true } })
    expect(row.state).toBe('scheduled')
    expect(row.autoSaid).toBe('Terminal updates when its sessions end')
    expect(indicator([row])).toBeNull()
    /* Without the switch's word it is an update waiting for a press, as before. */
    expect(indicator([moduleRow(one, null, null)])).toEqual({ label: '1 update', tone: 'info' })
  })

  test('Update now says what it would end', () => {
    const live = { sessions: 2, busy: 1 }
    /* As the page reads it from the host's answer. */
    const told = autoToldSchema.parse(JSON.parse(JSON.stringify({ on: true, waiting: { agent: { until: 'stopped', target: 'v1.6.0', detail: null, shells: true, live } }, updated: [] })))
    const row = moduleRow(reading('agent'), null, null, undefined, { auto: told.waiting.agent })
    expect(row).toMatchObject({ state: 'scheduled', live })
    expect(previewText('restart', live)).toBe('Updating now restarts it, which ends the 2 sessions running in it. 1 busy now.')
    expect(previewText('page', live)).toBe('Only its page changes; nothing is restarted.')
  })

  test('a failed automatic update stays offered, with why', () => {
    const one = { ...reading('kehikot.notes'), name: 'Notes' }
    const row = moduleRow(one, null, null, undefined, { auto: { until: 'retry', target: 'v1.6.0', detail: 'bun install failed', } })
    expect(row.state).toBe('available')
    expect(row.autoFailed).toBe(true)
    expect(row.autoSaid).toContain('could not be updated to 1.6.0: bun install failed')
  })
})

describe('AutoUpdates: several at once, when asked', () => {
  function overlapping(atOnce?: number) {
    const facts: Facts = { name: '', installed: true, pinned: [], running: false, onScreen: false, holdsShells: false, kept: false, busy: false }
    let running = 0
    let most = 0
    const order: string[] = []
    const auto = new AutoUpdates({
      on: () => true,
      facts: (id) => ({ ...facts, name: id }),
      async apply(id) {
        order.push(id)
        running += 1
        most = Math.max(most, running)
        await new Promise((done) => setTimeout(done, 5))
        running -= 1
        return { ok: true, checkout: null }
      },
      changed: () => {},
      log: () => {},
      now: () => NOW,
      ...(atOnce ? { atOnce } : {}),
    })
    return { auto, order, most: () => most }
  }

  test('one at a time unless said, in the order queued', async () => {
    const h = overlapping()
    await h.auto.found([reading('a'), reading('b'), reading('c')])
    expect(h.order).toEqual(['a', 'b', 'c'])
    expect(h.most()).toBe(1)
  })

  test('`atOnce` side by side, still started in the order queued, each pending until it is done', async () => {
    const h = overlapping(2)
    const going = h.auto.found([reading('a'), reading('b'), reading('c')])
    expect(h.auto.pending('a')).toBe(true)
    expect(h.auto.pending('c')).toBe(true)
    await going
    expect(h.order).toEqual(['a', 'b', 'c'])
    expect(h.most()).toBe(2)
    expect(['a', 'b', 'c'].some((id) => h.auto.pending(id))).toBe(false)
  })
})

describe('what a restart of a module would end (liveSessions)', () => {
  const PS = ' 1 0 1 launchd\n 50 1 50 module\n 51 50 51 agent\n 60 1 60 module\n'
  const ps = async () => PS
  const answers = (body: unknown, status = 200) => async () => Response.json(body, { status })

  test('what the module answers is what it is', async () => {
    const asked: string[] = []
    const fetch = async (url: string) => {
      asked.push(url)
      return Response.json({ sessions: 4, busy: 1, more: true })
    }
    expect(await liveSessions({ url: 'http://127.0.0.1:1/', pid: 60 }, { fetch, ps })).toEqual({ sessions: 4, busy: 1 })
    expect(asked).toEqual([`http://127.0.0.1:1${HELD_PATH}`])
  })

  test('an older module that does not answer holds nothing when it runs no program, and is unknown when it does', async () => {
    const old = answers({ ok: false }, 404)
    expect(await liveSessions({ url: 'http://127.0.0.1:1', pid: 60 }, { fetch: old, ps })).toEqual({ sessions: 0, busy: 0 })
    expect(await liveSessions({ url: 'http://127.0.0.1:1', pid: 50 }, { fetch: old, ps })).toBeNull()
    /* Not this host's process, not in the table, or no table: unknown. */
    expect(await liveSessions({ url: 'http://127.0.0.1:1', pid: null }, { fetch: old, ps })).toBeNull()
    expect(await liveSessions({ url: null, pid: 99 }, { ps })).toBeNull()
    expect(await liveSessions({ url: null, pid: 60 }, { ps: async () => null })).toBeNull()
  })

  test('anything else is no answer', () => {
    for (const wrong of [null, [], 'x', {}, { sessions: 1 }, { sessions: 1, busy: 2 }, { sessions: -1, busy: 0 }, { sessions: '1', busy: 0 }]) expect(heldIn(wrong)).toBeNull()
  })
})

describe('a module on screen: whether its page may be loaded again', () => {
  const idle: SpareFacts = { framed: true, focused: false, used: true, greeted: true, large: false, running: false, sinceMs: LEFT_ALONE_MS, away: false, unsaved: false }

  test('one window’s word', () => {
    expect(pageSays(idle)).toBe('spare')
    expect(pageSays({ ...idle, framed: false, focused: true, unsaved: null })).toBe('spare')
    for (const over of [{ focused: true }, { large: true }, { running: true }]) {
      expect(pageSays({ ...idle, ...over, away: true })).toBe('in-use')
    }
    expect(pageSays({ ...idle, sinceMs: LEFT_ALONE_MS - 1 })).toBe('in-use')
    expect(inUse({ ...idle, sinceMs: 0, away: true })).toBe(false)
    /* Used, and it does not say: never taken for nothing. Not used, or never drawn: nothing to lose. */
    expect(pageSays({ ...idle, unsaved: null })).toBe('unsaved')
    expect(pageSays({ ...idle, used: false, sinceMs: null, unsaved: null })).toBe('spare')
    expect(pageSays({ ...idle, greeted: false, unsaved: null })).toBe('spare')
    expect(pageSays({ ...idle, used: false, sinceMs: null, unsaved: true })).toBe('unsaved')
  })

  test('every window’s word together: one that does not answer has it in use', () => {
    expect(together(['spare', 'spare'])).toBe('spare')
    expect(together(['spare', null])).toBe('in-use')
    expect(together(['unsaved', 'spare'])).toBe('unsaved')
    expect(together(['unsaved', 'in-use'])).toBe('in-use')
  })

  test('a window that fails to answer keeps the update waiting, and it goes off screen as before', async () => {
    const h = harness({ a: { running: true, onScreen: true } }, undefined, undefined, () => {
      throw new Error('gone')
    })
    await h.auto.found([reading('a')])
    expect(h.applied).toEqual([])
    expect(h.auto.waiting('a')).toMatchObject({ until: 'off-screen' })
    h.set('a', { onScreen: false })
    await h.auto.moved()
    expect(h.applied).toEqual(['a'])
    await h.auto.turned(false)
  })

  test('what a page waits for reaches the page of the app', () => {
    const wait = { until: 'off-screen', target: 'v1.6.0', detail: null, page: 'in-use' } as const
    expect(autoToldSchema.parse({ on: true, waiting: { a: wait }, updated: [] }).waiting.a).toMatchObject(wait)
  })
})

describe('asked again once the new version is ready', () => {
  test('a module may be restarted when it is not running, off screen, spare, or has no busy session', async () => {
    let page: PageSays = 'spare'
    let live: Live | null = { sessions: 1, busy: 0 }
    const h = harness({ a: { running: true, onScreen: true }, s: { running: true, onScreen: true, holdsShells: true } }, undefined, () => live, () => page)
    expect(await h.auto.mayRestart('a')).toBe(true)
    expect(await h.auto.mayRestart('s')).toBe(true)
    page = 'in-use'
    live = { sessions: 1, busy: 1 }
    expect(await h.auto.mayRestart('a')).toBe(false)
    expect(await h.auto.mayRestart('s')).toBe(false)
    live = null
    expect(await h.auto.mayRestart('s')).toBe(false)
    h.set('a', { onScreen: false })
    h.set('s', { running: false })
    expect(await h.auto.mayRestart('a')).toBe(true)
    expect(await h.auto.mayRestart('s')).toBe(true)
  })

  test('one that came into use meanwhile waits for that, and goes at a later look', async () => {
    let page: PageSays = 'spare'
    let first = true
    const h: ReturnType<typeof harness> = harness({ a: { running: true, onScreen: true } }, () => {
      if (!first) return { ok: true, checkout: null }
      first = false
      page = 'in-use'
      return { ok: 'waits', until: 'use' }
    }, undefined, () => page)
    await h.auto.found([reading('a')])
    expect(h.auto.said().updated).toEqual([])
    expect(h.auto.waiting('a')).toMatchObject({ until: 'off-screen' })
    page = 'spare'
    await h.auto.look()
    expect(h.applied).toEqual(['a', 'a'])
    expect(h.auto.waiting('a')).toBeNull()
    await h.auto.turned(false)
  })
})
