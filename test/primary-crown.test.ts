import { expect, test } from 'bun:test'

import { layoutOf, modeFor, pinsFor, reachable, FRAME_ENTRIES } from '../src/host/headerOffer.ts'
import { crowned, primaryOffer, PRIMARY_CROWN } from '../src/shared/kehikkoSettings.ts'

/* The crown on a kehikko's primary agent (`src/canvas/PrimaryCrown.tsx`): who wears it, and where its row is. */

const agents = [
  { id: 'kehikot.alpha', name: 'Alpha', icon: null },
  { id: 'kehikot.beta', name: 'Beta', icon: null },
]

test('the primary agent wears the crown, and no other module does', () => {
  const answer = { agents, primary: 'kehikot.alpha' }
  expect(crowned('kehikot.alpha', answer)).toBe(true)
  expect(crowned('kehikot.beta', answer)).toBe(false)
  expect(crowned('kehikot.notes', answer)).toBe(false)
})

test('with two agents and none chosen, nobody wears it; the only agent there does, as the kehikko menu names it', () => {
  expect(crowned('kehikot.alpha', { agents, primary: null })).toBe(false)
  expect(crowned('kehikot.beta', { agents, primary: null })).toBe(false)
  expect(crowned('kehikot.alpha', { agents: agents.slice(0, 1), primary: 'kehikot.alpha' })).toBe(true)
})

test('a primary that is not on this kehikko crowns nobody here', () => {
  expect(crowned('kehikot.gamma', { agents, primary: 'kehikot.gamma' })).toBe(false)
  expect(crowned('kehikot.alpha', null)).toBe(false)
})

test('an agent module is offered the others to switch to; a module that is no agent is offered nothing', () => {
  const answer = { agents, primary: 'kehikot.alpha' }
  expect(primaryOffer('kehikot.alpha', answer)).toEqual({ crowned: true, others: [{ id: 'kehikot.beta', name: 'Beta' }] })
  expect(primaryOffer('kehikot.beta', answer)).toEqual({ crowned: false, others: [{ id: 'kehikot.alpha', name: 'Alpha' }] })
  expect(primaryOffer('kehikot.notes', answer)).toBeNull()
  expect(primaryOffer('kehikot.alpha', null)).toBeNull()
})

test('its words are the ones asked for', () => {
  expect(PRIMARY_CROWN).toBe('Primary agent of this kehikko')
})

test('“Make primary agent” is a Container row at every width and folded, in one place each time', () => {
  expect(FRAME_ENTRIES).toContain('primary')
  for (const width of [380, 280, 200, 160]) {
    for (const fold of [0, 1, 2] as const) {
      const layout = layoutOf({ items: [], frame: ['primary', 'prompts', 'remove'] }, modeFor(width), pinsFor(width), fold)
      expect(reachable(layout)).toContain('frame:primary')
    }
  }
})
