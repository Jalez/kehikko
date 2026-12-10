import { describe, expect, test } from 'bun:test'

import type { Origin, Place } from '../src/shared/jump.ts'
import { arrived, canStep, current, HISTORY_STEPS, historyChord, historyChordSaid, landed, moved, NO_HISTORY, previous, stepped, stoppedShort, type PlaceHistory } from '../src/host/placeHistory.ts'
import { reloadedAll } from '../src/host/kehikkoReload.ts'

/*
 * The page's Back and Forward (`host/placeHistory.ts`): one history of the places this page showed, which the
 * person's own moves and an agent's jumps both go into, and which the jump mark's Go back reads.
 */

const names = { project: 'Thesis', space: null, kehikko: 'Main' }
const at = (place: Partial<Place>): Origin => ({ place: { project: 1, kehikko: 'main', epic: null, parts: [], step: null, ...place }, names })
const root = at({})
const auth = at({ epic: 'auth' })
const login = at({ epic: 'auth', parts: ['login'] })
const where = (history: PlaceHistory) => current(history)?.place.parts.join('/') || current(history)?.place.epic || 'root'

describe('it pushes, goes back and goes forward', () => {
  test('every place the page shows is a step; the same place again is not', () => {
    let history = arrived(NO_HISTORY, root)
    history = arrived(history, auth)
    history = arrived(history, auth)
    history = arrived(history, login)
    expect(history.entries).toHaveLength(3)
    expect(where(history)).toBe('login')
    expect(previous(history)).toEqual(auth)
  })

  test('Back and Forward step through it; a new place after Back drops what was ahead, as a browser does', () => {
    let history = arrived(arrived(arrived(NO_HISTORY, root), auth), login)
    history = stepped(history, -1)!
    expect(where(history)).toBe('auth')
    history = stepped(history, -1)!
    expect(where(history)).toBe('root')
    history = stepped(history, 1)!
    expect(where(history)).toBe('auth')
    history = arrived(history, at({ epic: 'billing' }))
    expect(history.entries.map((one) => one.place.epic)).toEqual([null, 'auth', 'billing'])
    expect(canStep(history, 1)).toBe(false)
  })

  test('a step to another kehikko or project is a step; the step or the picks alone rewrite the one stood on, keeping its scroll', () => {
    let history = arrived(NO_HISTORY, { ...auth, scroll: { top: 40, left: 0 } })
    history = arrived(history, at({ epic: 'auth', step: 3, selection: ['#1'] }))
    expect(history.entries).toHaveLength(1)
    expect(current(history)!.place.selection).toEqual(['#1'])
    expect(current(history)!.scroll).toEqual({ top: 40, left: 0 })
    history = arrived(history, at({ epic: 'auth', kehikko: 'side' }))
    history = arrived(history, at({ project: 2, epic: 'auth' }))
    expect(history.entries).toHaveLength(3)
  })

  test('an agent’s jump is a step of its own even when only the step changed; one Back undoes it', () => {
    let history = arrived(NO_HISTORY, auth)
    history = moved(history, auth, at({ epic: 'auth', step: 7 }), true)
    expect(history.entries).toHaveLength(2)
    expect(stepped(history, -1)!.entries[0]).toEqual(auth)
    /* A jump that lands where the person already is makes none. */
    expect(moved(history, at({ epic: 'auth', step: 7 }), at({ epic: 'auth', step: 7 }), true).entries).toHaveLength(2)
  })

  test('two jumps in a row are two steps, so Back undoes them one at a time', () => {
    let history = arrived(NO_HISTORY, root)
    history = moved(history, root, auth, true)
    history = moved(history, auth, login, true)
    expect(where(stepped(history, -1)!)).toBe('auth')
    expect(where(stepped(stepped(history, -1)!, -1)!)).toBe('root')
  })

  test('a go the page already showed is not pushed twice: how it was left goes into the step before', () => {
    let history = arrived(NO_HISTORY, root)
    history = arrived(history, login)
    history = moved(history, { ...root, scroll: { top: 300, left: 0 } }, login, true)
    expect(history.entries).toHaveLength(2)
    expect(history.entries[0]!.scroll).toEqual({ top: 300, left: 0 })
  })

  test('a go that landed rewrites its step; one that stopped short stands where it got to', () => {
    const history = arrived(arrived(arrived(NO_HISTORY, root), auth), login)
    const back = landed(history, 1, at({ epic: 'auth', selection: ['#2'] }))
    expect([back.at, current(back)!.place.selection]).toEqual([1, ['#2']])
    /* Went for Auth from Login, and nothing moved: still on Login. */
    expect(stoppedShort({ ...history, at: 1 }, 2, login).at).toBe(2)
    /* Went for Auth and got only to the root: a new step after Login. */
    const short = stoppedShort({ ...history, at: 1 }, 2, root)
    expect([short.entries.length, where(short)]).toEqual([4, 'root'])
  })

  test('it is held to a hundred steps, the oldest going first', () => {
    let history = NO_HISTORY
    for (let i = 0; i < HISTORY_STEPS + 20; i++) history = arrived(history, at({ epic: `s${i}` }))
    expect(history.entries).toHaveLength(HISTORY_STEPS)
    expect(history.entries[0]!.place.epic).toBe('s20')
  })
})

describe('the buttons are disabled at the ends', () => {
  test('nothing seen: neither; the first place: neither; after a step: Back; after Back: Forward', () => {
    expect([canStep(NO_HISTORY, -1), canStep(NO_HISTORY, 1)]).toEqual([false, false])
    const one = arrived(NO_HISTORY, root)
    expect([canStep(one, -1), canStep(one, 1)]).toEqual([false, false])
    const two = arrived(one, auth)
    expect([canStep(two, -1), canStep(two, 1)]).toEqual([true, false])
    const back = stepped(two, -1)!
    expect([canStep(back, -1), canStep(back, 1)]).toEqual([false, true])
    expect(stepped(back, -1)).toBeNull()
    expect(previous(back)).toBeNull()
  })
})

describe('the shortcuts', () => {
  const key = (init: Partial<KeyboardEvent>) => ({ key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init })
  test('⌘[ and ⌘] on a Mac, Ctrl+[ and Ctrl+] elsewhere', () => {
    expect(historyChord(key({ key: '[', code: 'BracketLeft', metaKey: true }), true)).toBe(-1)
    expect(historyChord(key({ key: ']', code: 'BracketRight', metaKey: true }), true)).toBe(1)
    expect(historyChord(key({ key: '[', code: 'BracketLeft', ctrlKey: true }), false)).toBe(-1)
    expect(historyChord(key({ key: ']', code: 'BracketRight', ctrlKey: true }), false)).toBe(1)
    /* The other platform's modifier is not it. */
    expect(historyChord(key({ key: '[', ctrlKey: true }), true)).toBeNull()
    expect(historyChord(key({ key: '[', metaKey: true }), false)).toBeNull()
  })
  test('a layout that types the bracket with Option still has it; by its place only when nothing else is held', () => {
    expect(historyChord(key({ key: '[', code: 'Digit8', metaKey: true, altKey: true }), true)).toBe(-1)
    expect(historyChord(key({ key: 'ü', code: 'BracketLeft', metaKey: true }), true)).toBe(-1)
    expect(historyChord(key({ key: '“', code: 'BracketLeft', metaKey: true, altKey: true }), true)).toBeNull()
  })
  test('never with Shift, and never the Inbox’s Alt+Shift+N', () => {
    expect(historyChord(key({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }), true)).toBeNull()
    expect(historyChord(key({ key: 'N', code: 'KeyN', altKey: true, shiftKey: true }), true)).toBeNull()
    expect(historyChord(key({ key: 'N', code: 'KeyN', altKey: true, shiftKey: true, ctrlKey: true }), false)).toBeNull()
  })
  test('said in the tooltip and to assistive technology', () => {
    expect(historyChordSaid(true)).toEqual({ back: '⌘[', forward: '⌘]', backAria: 'Meta+[', forwardAria: 'Meta+]' })
    expect(historyChordSaid(false).back).toBe('Ctrl+[')
  })
})

describe('Reload this kehikko reloads its frames only', () => {
  test('one more document for each module on the kehikko, and nothing else touched', () => {
    const was = { 'x.paper': 2, 'x.notes': 0, 'x.elsewhere': 5 }
    const next = reloadedAll(was, ['x.paper', 'x.notes', 'x.paper', 'x.new'])
    expect(next).toEqual({ 'x.paper': 3, 'x.notes': 1, 'x.elsewhere': 5, 'x.new': 1 })
    expect(was).toEqual({ 'x.paper': 2, 'x.notes': 0, 'x.elsewhere': 5 })
    expect(reloadedAll(was, [])).toEqual(was)
  })
})
