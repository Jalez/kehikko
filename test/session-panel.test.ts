import { describe, expect, test } from 'bun:test'

import { landingFor } from '../src/app/Adopting.tsx'
import {
  LAST_MOST,
  NO_PANEL,
  SESSION_MOST,
  backToList,
  cannotShow,
  framedIn,
  holdShown,
  keepsContract,
  keptWarm,
  listLine,
  mapGoTarget,
  openSession,
  panelShows,
  sessionsAt,
  stepWheel,
  viewAddress,
  waitingOf,
} from '../src/host/sessionPanel.ts'
import { agentViews } from '../server/agents/agentViews.ts'
import type { Entry } from '../src/shared/inbox.ts'

/*
 * The Spaces Map's side panel (protocol 2.121.0), its rules: which sessions a node has and which wait, 1 of N, the list
 * whose last line is the Inbox's activity text and never the conversation's, the view's address with the session
 * encoded and kept on the module's origin, the fallback for a module older than the contract, and what one framed
 * view's landing captures.
 */

let n = 0
/** An Inbox entry of a module's session, placed in Auth › Login on the kehikko `dev` unless said otherwise. */
export function entry(over: Partial<Entry> = {}): Entry {
  n += 1
  return {
    module: 'kehikot.a',
    name: 'A',
    id: `item-${n}`,
    state: 'working',
    label: `doing ${n}`,
    place: { epic: 'auth', parts: [], space: ['auth', 'login'], kehikko: 'dev' },
    priority: 'normal',
    refs: [],
    session: 's1',
    entered: 1000 + n,
    opened: 1000 + n,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
    origin: 'activity',
    ...over,
  } as Entry
}

const ask = (over: Partial<Entry> = {}) => entry({ state: 'attention', question: { text: 'Force-push the branch?', choices: [] }, label: 'Asks you', ...over })

describe('the sessions of a node', () => {
  test('one per module conversation placed there, newest activity first; other spaces, the host and no session left out', () => {
    const list = sessionsAt(
      [
        entry({ session: 's1', label: 'old', entered: 10 }),
        entry({ session: 's1', label: 'ran the tests', entered: 30 }),
        entry({ module: 'kehikot.b', name: 'B', session: 's2', label: 'reading', entered: 20 }),
        entry({ session: 's3', place: { epic: 'auth', parts: [], space: ['auth', 'store'] } }),
        entry({ session: undefined }),
        entry({ module: 'kehikko.starts', origin: 'host', session: 's9' }),
      ],
      ['auth', 'login'],
    )
    expect(list.map((one) => [one.module, one.session, one.last, one.kehikko])).toEqual([
      ['kehikot.a', 's1', 'ran the tests', 'dev'],
      ['kehikot.b', 's2', 'reading', 'dev'],
    ])
  })

  test('the last line is the newest activity text, one line, clamped — never the question or anything of the conversation', () => {
    const [one] = sessionsAt([ask({ label: '  Waits\nfor   you ', question: { text: 'SECRET: the conversation said this', choices: [] } })], ['auth', 'login'])
    expect(one!.last).toBe('Waits for you')
    expect(JSON.stringify(listLine(one!, () => 'Development'))).not.toContain('SECRET')
    expect(listLine(one!, () => 'Development')).toEqual({ title: 'Development · A', last: 'Waits for you' })
    const [long] = sessionsAt([entry({ label: 'x'.repeat(500) })], ['auth', 'login'])
    expect(long!.last.length).toBe(LAST_MOST)
    expect(listLine({ ...long!, kehikko: null, last: '' }, () => null)).toEqual({ title: 'A', last: 'Nothing said yet.' })
  })

  test('waiting: a live question in its conversation, not one answered, seen away or of the host', () => {
    const list = sessionsAt(
      [
        ask({ session: 'w1', entered: 50 }),
        ask({ session: 'w2', entered: 40 }),
        ask({ session: 'done', answered: { entered: 0, at: 1, text: 'yes' }, entered: 0 }),
        ask({ session: 'away', dismissed: 60, entered: 60 }),
        entry({ session: 'busy' }),
      ],
      ['auth', 'login'],
    )
    expect(waitingOf(list).map((one) => one.session)).toEqual(['w2', 'w1'])
  })
})

describe('1 of N, the list, and holding what is shown', () => {
  const sessions = sessionsAt([ask({ session: 'w1', entered: 10 }), ask({ session: 'w2', entered: 20 }), ask({ session: 'w3', entered: 30 }), entry({ session: 'quiet', entered: 40 })], ['auth', 'login'])
  const key = (session: string) => sessions.find((one) => one.session === session)!.key

  test('one waits or more: the first framed, 1 of N; ▸ and ◂ go round and hold the one shown', () => {
    const first = panelShows(sessions, NO_PANEL)
    expect(first).toMatchObject({ kind: 'session', index: 0, of: 3 })
    expect(first.kind === 'session' && first.session.session).toBe('w1')
    let state = stepWheel(NO_PANEL, sessions, 1)
    expect(panelShows(sessions, state)).toMatchObject({ index: 1 })
    state = stepWheel(state, sessions, 1)
    state = stepWheel(state, sessions, 1)
    expect(panelShows(sessions, state)).toMatchObject({ index: 0 })
    state = stepWheel(state, sessions, -1)
    expect(state.pinned).toBe(key('w3'))
  })

  test('none waits: the list; the person opens one; ← Sessions is the list whatever waits', () => {
    const calm = sessions.filter((one) => !one.waiting)
    expect(panelShows(calm, NO_PANEL)).toEqual({ kind: 'list' })
    expect(panelShows(calm, openSession(key('quiet')))).toMatchObject({ kind: 'session', index: -1, of: 0 })
    expect(panelShows(sessions, backToList(openSession(key('w2'))))).toEqual({ kind: 'list' })
    expect(stepWheel(NO_PANEL, calm, 1)).toMatchObject({ listing: true, pinned: null })
  })

  test('a framed session is held once shown, so answering it does not swap the frame away; ▸ from it is the first waiting', () => {
    const shows = panelShows(sessions, NO_PANEL)
    const held = holdShown(NO_PANEL, shows)
    expect(held.pinned).toBe(key('w1'))
    expect(holdShown(held, panelShows(sessions, held))).toBe(held)
    const answered = sessions.map((one) => (one.session === 'w1' ? { ...one, waiting: null } : one))
    expect(panelShows(answered, held)).toMatchObject({ kind: 'session', index: -1, of: 2 })
    expect(stepWheel(held, answered, 1).pinned).toBe(key('w2'))
    expect(stepWheel(held, answered, -1).pinned).toBe(key('w3'))
    expect(holdShown(NO_PANEL, { kind: 'list' })).toBe(NO_PANEL)
  })

  test('one frame live and one kept warm', () => {
    expect(keptWarm([], 'a')).toEqual(['a'])
    expect(keptWarm(['a'], 'b')).toEqual(['b', 'a'])
    expect(keptWarm(['b', 'a'], 'c')).toEqual(['c', 'b'])
    expect(keptWarm(['c', 'b'], 'b')).toEqual(['b', 'c'])
    expect(keptWarm(['c', 'b'], null)).toEqual(['c', 'b'])
  })
})

describe('the view’s address', () => {
  const entryAt = 'http://agent.kehikot.localhost:4170/app?x=1'

  test('the session URL-encoded where {session} is, on the module’s origin', () => {
    expect(viewAddress(entryAt, '/app?session={session}', '0b6c5a1e-9a43')).toBe('http://agent.kehikot.localhost:4170/app?session=0b6c5a1e-9a43')
    expect(viewAddress(entryAt, '/app?view=1&session={session}', 'a b/ü')).toBe('http://agent.kehikot.localhost:4170/app?view=1&session=a%20b%2F%C3%BC')
  })

  test('hostile ids stay inside the query, or are not framed at all', () => {
    for (const hostile of ['../../etc/passwd', '//evil.example/x', 'a&session=b#frag', '%2e%2e%2f', 'javascript:alert(1)', '"><script>', '?x=1&y=2']) {
      const address = viewAddress(entryAt, '/app?session={session}', hostile)!
      const at = new URL(address)
      expect([hostile, at.origin, at.pathname, at.searchParams.get('session'), at.hash]).toEqual([hostile, 'http://agent.kehikot.localhost:4170', '/app', hostile, ''])
    }
    expect(viewAddress(entryAt, '/app?session={session}', '')).toBeNull()
    expect(viewAddress(entryAt, '/app?session={session}', 'a\nb')).toBeNull()
    expect(viewAddress(entryAt, '/app?session={session}', 'a\u0000')).toBeNull()
    expect(viewAddress(entryAt, '/app?session={session}', 'x'.repeat(SESSION_MOST + 1))).toBeNull()
    expect(viewAddress(entryAt, '/app', 's1')).toBeNull()
    expect(viewAddress('not an address', '/app?session={session}', 's1')).toBeNull()
  })
})

describe('a module older than the contract', () => {
  test('framed only from 2.121.0; unknown is older; it says so in one line', () => {
    expect([keepsContract('2.121.0'), keepsContract('2.122.3'), keepsContract('3.0.0')]).toEqual([true, true, true])
    expect([keepsContract('2.120.9'), keepsContract('2.115.1'), keepsContract(null), keepsContract(undefined), keepsContract('x')]).toEqual([false, false, false, false, false])
    expect(cannotShow('Codex')).toBe("Codex can't show this conversation here yet.")
    const views = new Map([
      ['kehikot.a', { module: 'kehikot.a', name: 'A', view: '/app?session={session}', current: true }],
      ['kehikot.b', { module: 'kehikot.b', name: 'B', view: '/app?session={session}', current: false }],
    ])
    expect([framedIn(views, 'kehikot.a'), framedIn(views, 'kehikot.b'), framedIn(views, 'kehikot.c')]).toEqual([true, false, false])
  })

  test('the host lists each agent module’s view and whether its build keeps the contract, naming none of them', () => {
    const tasks = { name: 'T', program: 'p', start: '/api/start', view: '/app?session={session}' }
    expect(
      agentViews([
        { id: 'kehikot.new', name: 'New', services: { 'agent.tasks': tasks }, build: { protocol: '2.121.0' } },
        { id: 'kehikot.old', name: 'Old', services: { 'agent.tasks': tasks }, build: { protocol: '2.115.1' } },
        { id: 'kehikot.none', name: 'None', services: { 'agent.tasks': tasks }, build: null },
        { id: 'kehikot.broken', name: 'Broken', services: { 'agent.tasks': { ...tasks, view: '/app' } }, build: { protocol: '2.121.0' } },
        { id: 'kehikot.notes', name: 'Notes', build: { protocol: '2.121.0' } },
      ]),
    ).toEqual([
      { module: 'kehikot.new', name: 'New', view: '/app?session={session}', current: true },
      { module: 'kehikot.none', name: 'None', view: '/app?session={session}', current: false },
      { module: 'kehikot.old', name: 'Old', view: '/app?session={session}', current: false },
    ])
  })
})

describe('what one framed view lands on', () => {
  test('the newest question of that module’s session, and only its conversation’s open entries captured', () => {
    const mine = ask({ session: 'c-1', entered: 5 })
    const newer = ask({ session: 'c-1', entered: 9 })
    const sibling = entry({ session: 'c-1', entered: 7 })
    const other = ask({ session: 'c-2' })
    const elsewhere = ask({ module: 'kehikot.b', session: 'c-1' })
    const cleared: unknown[] = []
    const land = landingFor([mine, newer, sibling, other, elsewhere], 'kehikot.a', 'c-1', (keys) => void cleared.push(keys))!
    expect(land.item).toBe(newer.id)
    expect(land.keys.map((one) => one.id).sort()).toEqual([mine.id, newer.id, sibling.id].sort())
    expect(land.keys.every((one) => one.module === 'kehikot.a')).toBe(true)
    expect(landingFor([sibling, other], 'kehikot.a', 'c-1', () => undefined)).toBeNull()
  })
})

describe('Inbox Go to it into the Map', () => {
  const views = new Map([
    ['kehikot.a', { module: 'kehikot.a', name: 'A', view: '/app?session={session}', current: true }],
    ['kehikot.b', { module: 'kehikot.b', name: 'B', view: '/app?session={session}', current: false }],
  ])
  test('a question of a module whose view the panel frames, in a space: its node, framing that session', () => {
    const question = ask({ session: 'c-1' })
    expect(mapGoTarget(question, views)).toEqual({ path: ['auth', 'login'], thread: 'kehikot.a\u0000c-1' })
  })
  test('otherwise the place as ever: an older module, none, not a question, no session, no space', () => {
    expect(mapGoTarget(ask({ module: 'kehikot.b' }), views)).toBeNull()
    expect(mapGoTarget(ask({ module: 'kehikot.c' }), views)).toBeNull()
    expect(mapGoTarget(entry(), views)).toBeNull()
    expect(mapGoTarget(ask({ session: undefined }), views)).toBeNull()
    expect(mapGoTarget(ask({ place: undefined }), views)).toBeNull()
  })
})
