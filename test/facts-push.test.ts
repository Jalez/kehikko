import { describe, expect, test } from 'bun:test'
import { NOTICE_LIMITS, type SessionFacts } from 'kehikot-module-protocol'

import { PLACE_PARAM } from '../server/messages/doorPlaces.ts'
import { FactsPushes } from '../server/notices/factsPushes.ts'
import { RESTING_MS, Sessions, movedUntold } from '../server/notices/sessions.ts'

/**
 * Protocol 2.179.0: a module pushes its sessions' moves (`content.changed`, topic `facts`), and the host reads a
 * session when it moved instead of on a clock. What is asked when, and Root's three guarantees for every move:
 * (1) a slow safety-net read, (2) a full re-read when the host restarts, (3) a push dropped mid-change still lands.
 */

const PUSHER = 'stand.pusher'
const OLD = 'stand.old'
const PROJECT = { id: 1, path: '/work/thesis' }
const token = (n: number): string => `tok${n}`.padEnd(32, 'x')
const A = token(1)
const B = token(2)

function rig(shared?: FactsPushes) {
  let now = 1_000_000
  const lines: string[] = []
  const pushes = shared ?? new FactsPushes((line) => lines.push(line))
  const facts = new Map<string, SessionFacts>()
  /** The space each session's module says it is in; 'methods' when not set. */
  const epics = new Map<string, string>()
  const asked: { token: string; facts: boolean }[] = []
  const fetchFake = (async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const at = url.searchParams.get(PLACE_PARAM) ?? ''
    const withFacts = url.searchParams.get('facts') === '1'
    asked.push({ token: at, facts: withFacts })
    const said = facts.get(at) ?? { running: true, working: false }
    return Response.json({ ok: true, place: { conversation: `conv-${at}`, epic: epics.get(at) ?? 'methods', parts: [], kehikko: null, ...(withFacts ? { facts: said } : {}) } })
  }) as unknown as typeof fetch
  const sessions = new Sessions({
    asksOf: () => true,
    originOf: async (module) => `http://127.0.0.1:${module === PUSHER ? 4701 : 4702}`,
    nameOf: () => null,
    baseBranch: () => 'main',
    spelled: (_project, ref) => ref,
    now: () => now,
    fetch: fetchFake,
    pushes,
  })
  const look = (tokens: { token: string; module: string }[], withFacts = true) => sessions.look(PROJECT, tokens, withFacts, () => undefined)
  return {
    sessions,
    pushes,
    facts,
    epics,
    asked,
    lines,
    look,
    pass: (ms: number) => void (now += ms),
    count: () => asked.length,
  }
}

const pushed = (n = 1) => Array.from({ length: n }, (_, i) => ({ token: token(i + 1), module: PUSHER }))

describe('a module that pushes its sessions’ moves (protocol 2.179.0)', () => {
  test('(b) a module that never pushed is asked on its clock, as before', async () => {
    const one = rig()
    const old = [{ token: A, module: OLD }]
    await one.look(old)
    one.pass(NOTICE_LIMITS.FACTS_EVERY_MS - 1)
    await one.look(old)
    expect(one.count()).toBe(1)
    one.pass(1)
    await one.look(old)
    expect(one.count()).toBe(2)
  })

  test('(a) never asked: read once, then only when it moves', async () => {
    const one = rig()
    one.sessions.told(PUSHER, B)
    await one.look(pushed(2))
    expect(one.count()).toBe(2)
    for (let i = 0; i < 9; i += 1) {
      one.pass(NOTICE_LIMITS.FACTS_EVERY_MS)
      await one.look(pushed(2))
    }
    expect(one.count()).toBe(2)
    one.sessions.told(PUSHER, A)
    await one.look(pushed(2))
    expect(one.asked.slice(2).map((ask) => ask.token)).toEqual([A])
    await one.look(pushed(2))
    expect(one.count()).toBe(3)
  })

  test('what a pushing session last said holds until it moves: it still runs, ten minutes on', async () => {
    const one = rig()
    one.facts.set(A, { running: true, working: true })
    one.sessions.told(PUSHER, A)
    await one.look(pushed(1))
    one.pass(RESTING_MS - 1)
    expect(one.sessions.running(PROJECT.id).map((at) => at.facts?.working)).toEqual([true])
    expect(one.sessions.working(A)).toBe(true)
  })

  test('a move told while its ask is on the way is read again: the ask may have answered before it', async () => {
    const one = rig()
    one.sessions.told(PUSHER, A)
    const first = one.look(pushed(1))
    one.sessions.told(PUSHER, A)
    await first
    await one.look(pushed(1))
    expect(one.count()).toBe(2)
  })

  test('facts wanted now that were not asked last time are asked once', async () => {
    const one = rig()
    one.sessions.told(PUSHER, A)
    await one.look(pushed(1), false)
    await one.look(pushed(1), true)
    await one.look(pushed(1), true)
    expect(one.asked.map((ask) => ask.facts)).toEqual([false, true])
  })

  test('the board still asks a working session each minute: its module tells a turn’s ends, not each file', async () => {
    const pushes = new FactsPushes(() => {})
    let now = 0
    const asked: string[] = []
    const board = new Sessions({
      asksOf: () => true,
      originOf: async () => 'http://127.0.0.1:4701',
      nameOf: () => null,
      baseBranch: () => null,
      spelled: (_project, ref) => ref,
      now: () => now,
      pushes,
      askWorking: true,
      fetch: (async (input: string) => {
        asked.push(String(input))
        return Response.json({ ok: true, place: { conversation: 'c', epic: 'methods', parts: [], kehikko: null, facts: { running: true, working: true } } })
      }) as unknown as typeof fetch,
    })
    board.told(PUSHER, A)
    await board.look(PROJECT, pushed(1), true, () => undefined)
    now += NOTICE_LIMITS.FACTS_EVERY_MS
    await board.look(PROJECT, pushed(1), true, () => undefined)
    expect(asked.length).toBe(2)
    /* Without a notice that names paths, a branch or refs, nothing is matched, so nothing is asked. */
    for (let i = 0; i < 3; i += 1) {
      now += NOTICE_LIMITS.FACTS_EVERY_MS
      await board.look(PROJECT, pushed(1), false, () => undefined)
    }
    expect(asked.length).toBe(2)
  })

  test('one push spares every Sessions of the host: the board’s and the checkouts list’s', async () => {
    const pushes = new FactsPushes(() => {})
    const board = rig(pushes)
    const list = rig(pushes)
    board.sessions.told(PUSHER, A)
    await board.look(pushed(1))
    await list.look(pushed(1))
    for (let i = 0; i < 5; i += 1) {
      board.pass(NOTICE_LIMITS.FACTS_EVERY_MS)
      list.pass(NOTICE_LIMITS.FACTS_EVERY_MS)
      await board.look(pushed(1))
      await list.look(pushed(1))
    }
    expect([board.count(), list.count()]).toEqual([1, 1])
    pushes.told(PUSHER, A)
    await board.look(pushed(1))
    await list.look(pushed(1))
    expect([board.count(), list.count()]).toEqual([2, 2])
  })
})

describe('Root’s three guarantees, for every move', () => {
  test('(1) the safety net reads a pushing session every ten minutes, and a read that agrees is no catch', async () => {
    const one = rig()
    one.sessions.told(PUSHER, A)
    await one.look(pushed(1))
    one.pass(RESTING_MS - 1)
    await one.look(pushed(1))
    expect(one.count()).toBe(1)
    one.pass(1)
    await one.look(pushed(1))
    expect(one.count()).toBe(2)
    expect(one.pushes.catches()).toBe(0)
    expect(one.lines).toEqual([])
  })

  test('(2) a restarted host knows no push: it reads every session once, then waits for the module’s next push', async () => {
    const before = rig()
    before.sessions.told(PUSHER, A)
    await before.look(pushed(2))
    const after = rig()
    await after.look(pushed(2))
    expect(after.asked.map((ask) => ask.token)).toEqual([A, B])
    /* Until the module pushes again it is asked on its clock, as an older one is. */
    after.pass(NOTICE_LIMITS.FACTS_EVERY_MS)
    await after.look(pushed(2))
    expect(after.count()).toBe(4)
    after.sessions.told(PUSHER, B)
    await after.look(pushed(2))
    expect(after.asked.slice(4).map((ask) => ask.token)).toEqual([B])
    after.pass(NOTICE_LIMITS.FACTS_EVERY_MS)
    await after.look(pushed(2))
    expect(after.count()).toBe(5)
  })

  for (const [move, was, is] of [
    ['a turn ends', { running: true, working: true }, { running: true, working: false }],
    ['a branch switch', { running: true, work: [{ folder: '/work/thesis', branch: 'one' }] }, { running: true, work: [{ folder: '/work/thesis', branch: 'two' }] }],
    ['a worktree made', { running: true, work: [{ folder: '/work/thesis' }] }, { running: true, work: [{ folder: '/work/thesis-wt' }] }],
    ['the session ends', { running: true }, { running: false }],
  ] as [string, SessionFacts, SessionFacts][]) {
    test(`(3) ${move}, its push dropped: the change still lands on the safety read, counted as a bug`, async () => {
      const one = rig()
      one.facts.set(A, was)
      one.sessions.told(PUSHER, A)
      await one.look(pushed(1))
      /* The module moves; its push never arrives. */
      one.facts.set(A, is)
      one.pass(RESTING_MS - 1)
      await one.look(pushed(1))
      expect(one.count()).toBe(1)
      one.pass(1)
      await one.look(pushed(1))
      expect(one.count()).toBe(2)
      const known = one.sessions.running(PROJECT.id)[0]?.facts ?? null
      if (is.running === false) expect(known).toBeNull()
      else expect(known).toMatchObject(is)
      expect(one.pushes.catches()).toBe(1)
      expect(one.lines[0]).toStartWith(`kehikko: BUG: ${PUSHER} moved a session without saying so`)
    })
  }

  test('(3) a place moved (set_my_place, move_session), its push dropped: the change still lands on the safety read, counted as a bug', async () => {
    const one = rig()
    one.sessions.told(PUSHER, A)
    await one.look(pushed(1))
    expect(one.sessions.running(PROJECT.id)[0]?.place?.epic).toBe('methods')
    /* The session is filed under another space; its module's push never arrives. */
    one.epics.set(A, 'results')
    one.pass(RESTING_MS - 1)
    await one.look(pushed(1))
    expect(one.sessions.running(PROJECT.id)[0]?.place?.epic).toBe('methods')
    one.pass(1)
    await one.look(pushed(1))
    expect(one.sessions.running(PROJECT.id)[0]?.place?.epic).toBe('results')
    expect(one.pushes.catches()).toBe(1)
    expect(one.lines[0]).toContain('(its place)')
  })

  test('(3) a place moved with no push is a catch', () => {
    const before = movedUntold(
      { answered: true, factsAsked: false, placed: true, place: { epic: 'methods', parts: [], kehikko: null, space: ['methods'] }, facts: null },
      { answered: true, factsAsked: false, placed: true, place: { epic: 'results', parts: [], kehikko: null, space: ['results'] }, facts: null },
    )
    expect(before).toBe('its place')
  })

  test('changed paths alone are no catch: a module tells them at a turn’s end, and a hand edit is nobody’s move', () => {
    const at = { answered: true, factsAsked: true, placed: true, place: null }
    expect(movedUntold({ ...at, facts: { running: true, work: [{ folder: '/w', changed: ['a.ts'] }] } }, { ...at, facts: { running: true, work: [{ folder: '/w', changed: ['b.ts'] }] } })).toBeNull()
    expect(movedUntold({ ...at, facts: { running: true, warned: [1] } }, { ...at, facts: { running: true, warned: [1, 2] } })).toBeNull()
  })
})
