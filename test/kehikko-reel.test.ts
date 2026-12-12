import { describe, expect, test } from 'bun:test'

import { heldOrder, reelChord, reelMode, reelOf, reelSaid, slideOf, steppedTo } from '../src/host/kehikkoReel.ts'

/* The kehikko reel's rules (`host/kehikkoReel.ts`); the footer itself is `kehikko-reel-dom.test.tsx`. */

const k = (id: number, name = `K${id}`) => ({ id, name })
const four = [k(1), k(2), k(3), k(4)]

describe('the reel', () => {
  test('the open one between its neighbours, wrapping at the ends', () => {
    expect(reelOf(four, 2)).toEqual({ previous: k(1), current: k(2), next: k(3) })
    expect(reelOf(four, 1)).toEqual({ previous: k(4), current: k(1), next: k(2) })
    expect(reelOf(four, 4)).toEqual({ previous: k(3), current: k(4), next: k(1) })
  })

  test('two kehikot: the other one once, as the next; one alone: no neighbour', () => {
    expect(reelOf([k(1), k(2)], 1)).toEqual({ previous: null, current: k(1), next: k(2) })
    expect(reelOf([k(1)], 1)).toEqual({ previous: null, current: k(1), next: null })
    expect(reelOf([], null)).toEqual({ previous: null, current: null, next: null })
  })

  test('a step wraps; with nothing else there is no step', () => {
    expect(steppedTo(four, 4, 1)).toEqual(k(1))
    expect(steppedTo(four, 1, -1)).toEqual(k(4))
    expect(steppedTo(four, 2, 1)).toEqual(k(3))
    expect(steppedTo([k(1), k(2)], 1, -1)).toEqual(k(2))
    expect(steppedTo([k(1)], 1, 1)).toBeNull()
    expect(steppedTo([], null, 1)).toBeNull()
  })

  test('the order is held through a visit, and taken again on a new set, a new sort or the menu opening', () => {
    const was = { sort: 'recent', ids: [1, 2, 3] }
    /* Stepping to 2 makes it the most recent: the menu would put it first, the reel does not. */
    expect(heldOrder(was, 'recent', [2, 1, 3], false)).toBe(was)
    expect(heldOrder(was, 'recent', [2, 1, 3], true)).toEqual({ sort: 'recent', ids: [2, 1, 3] })
    expect(heldOrder(was, 'az', [1, 2, 3], false)).toEqual({ sort: 'az', ids: [1, 2, 3] })
    expect(heldOrder(was, 'recent', [1, 2, 3, 4], false)).toEqual({ sort: 'recent', ids: [1, 2, 3, 4] })
    expect(heldOrder(null, 'recent', [3, 1], false)).toEqual({ sort: 'recent', ids: [3, 1] })
  })

  test('the slide comes from the side the switch came from, the short way round', () => {
    expect(slideOf([1, 2, 3, 4], 1, 2)).toBe('right')
    expect(slideOf([1, 2, 3, 4], 2, 1)).toBe('left')
    expect(slideOf([1, 2, 3, 4], 4, 1)).toBe('right')
    expect(slideOf([1, 2, 3, 4], 1, 4)).toBe('left')
    expect(slideOf([1, 2], 1, 1)).toBeNull()
    expect(slideOf([1, 2], null, 1)).toBeNull()
  })
})

describe('the chord and the widths', () => {
  const key = (code: string, more: Partial<KeyboardEvent> = {}) => ({ code, altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, ...more })
  test('Alt+Shift+[ and Alt+Shift+], and nothing with another modifier or without one', () => {
    expect(reelChord(key('BracketLeft'))).toBe(-1)
    expect(reelChord(key('BracketRight'))).toBe(1)
    expect(reelChord(key('BracketRight', { metaKey: true }))).toBeNull()
    expect(reelChord(key('BracketRight', { shiftKey: false }))).toBeNull()
    /* History's ⌘[ and the Inbox's Alt+Shift+N are not this. */
    expect(reelChord({ code: 'BracketLeft', altKey: false, shiftKey: false, ctrlKey: false, metaKey: true })).toBeNull()
    expect(reelChord(key('KeyN'))).toBeNull()
  })

  test('under 300 pixels only the open one and the arrows', () => {
    expect(reelMode(900)).toBe('full')
    expect(reelMode(380)).toBe('full')
    expect(reelMode(280)).toBe('current')
    expect(reelMode(200)).toBe('current')
    /* Not measured yet: drawn whole. */
    expect(reelMode(0)).toBe('full')
  })

  test('the words', () => {
    expect(reelSaid.previous('Writing')).toBe('Previous kehikko: Writing')
    expect(reelSaid.next('Review')).toBe('Next kehikko: Review')
    expect(reelSaid.current('Journey')).toBe('Current kehikko: Journey')
    expect(reelSaid.moved('Review')).toBe('Now on kehikko Review')
  })
})
