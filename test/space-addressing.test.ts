import { describe, expect, test } from 'bun:test'

import { startAgentRefusal } from '../server/agents/startAgentHere.ts'
import { startedPlace } from '../server/agents/startedPlace.ts'
import { conversationPlaceAt, namesRoot, refsHeldAt, spaceArgOf, spaceNamed } from '../src/shared/spaceAddress.ts'
import type { HeldNode } from '../src/shared/spaceHeld.ts'

/*
 * One reading of a space for every tool, Root included, after any move (#701, #703, #709), and the two places a
 * start's space was lost: a start queued onto a kehikko with no agent (#704), and a started conversation asking where
 * it is before its module has its record (#705).
 */

const node = (id: string, children: HeldNode[] = [], more: Partial<HeldNode> = {}): HeldNode => ({ id, name: id.toUpperCase(), children, ...more })

/* SUPPORT holds Assisted triage; Traceable failures was a top-level space moved under it, so it keeps its own key. */
const tree: HeldNode[] = [
  node('support', [
    node('triage', [node('dashboard')]),
    node('traceable', [node('refs')], { held: { epic: 'traceable' } }),
  ]),
  node('other'),
]

describe('a space argument, the same for every tool', () => {
  test('Root is [] or "/", a path or one id otherwise; left out is undefined; anything else is not a space', () => {
    expect(namesRoot([])).toBe(true)
    expect(namesRoot(' / ')).toBe(true)
    expect(namesRoot(['a'])).toBe(false)
    expect(spaceArgOf({ space: [] })).toEqual({ ids: [] })
    expect(spaceArgOf({ space: '/' })).toEqual({ ids: [] })
    expect(spaceArgOf({ space: 'support/triage' })).toEqual({ ids: ['support', 'triage'] })
    expect(spaceArgOf({ space: 'triage' })).toEqual({ id: 'triage' })
    expect(spaceArgOf({})).toBeUndefined()
    expect(spaceArgOf({ space: null })).toBeUndefined()
    expect(spaceArgOf({ space: 7 })).toBeNull()
  })

  test('found in the tree, Root included', () => {
    expect(spaceNamed(tree, { ids: [] })).toEqual({ ok: true, ids: [], path: [] })
    expect(spaceNamed(tree, { id: 'traceable' })).toMatchObject({ ok: true, ids: ['support', 'traceable'] })
    expect(spaceNamed(tree, { ids: ['traceable'] }).ok).toBe(false)
  })
})

describe('where refs filed in a space are kept: its holding key, never its position (#701)', () => {
  test('a space moved under another parent keeps its own epic; its children are its parts', () => {
    expect(refsHeldAt(tree, ['support', 'traceable'])).toEqual({ epic: 'traceable', parts: [] })
    expect(refsHeldAt(tree, ['support', 'traceable', 'refs'])).toEqual({ epic: 'traceable', parts: ['refs'] })
  })
  test('a space that was never moved: the epic and part its position says', () => {
    expect(refsHeldAt(tree, ['support'])).toEqual({ epic: 'support', parts: [] })
    expect(refsHeldAt(tree, ['support', 'triage'])).toEqual({ epic: 'support', parts: ['triage'] })
    expect(refsHeldAt(tree, ['support', 'triage', 'dashboard'])).toEqual({ epic: 'support', parts: ['triage'] })
  })
  test('Root holds none, and a path the tree does not have names none', () => {
    expect(refsHeldAt(tree, [])).toBeNull()
    expect(refsHeldAt(tree, ['nowhere'])).toBeNull()
  })
  test('a conversation filed there records its path whenever position cannot say it', () => {
    expect(conversationPlaceAt(tree, ['support', 'triage'], 'k')).toEqual({ epic: 'support', parts: ['triage'], kehikko: 'k' })
    expect(conversationPlaceAt(tree, ['support', 'traceable'], 'k')).toEqual({ epic: 'support', parts: ['traceable'], kehikko: 'k', space: ['support', 'traceable'] })
    expect(conversationPlaceAt(tree, ['support', 'triage', 'dashboard'], null)).toMatchObject({ space: ['support', 'triage', 'dashboard'] })
    expect(conversationPlaceAt(tree, [], 'k')).toEqual({ epic: null, parts: [], kehikko: 'k' })
  })
})

describe('a parent start onto a kehikko with no agent is refused at once (#704)', () => {
  const agent = { module: 'kehikot.agent', name: 'Agent' }
  const at = { id: 12, name: 'Feature cards' }
  test('an agent on it: started', () => {
    expect(startAgentRefusal({ agent, choose: [], update: [], placed: true }, at, ['a', 'b'])).toBeNull()
  })
  test('none on it: refused, naming the space, its kehikko and number, and what to do; nothing queued', () => {
    const said = startAgentRefusal({ agent, choose: [], update: [], placed: false }, at, ['a', 'b'])!
    expect(said).toContain('kehikko Feature cards (number 12)')
    expect(said).toContain('space a/b')
    expect(said).toContain('place_modules { kehikko: 12')
    expect(said).toContain('Nothing was started or queued')
    expect(startAgentRefusal(null, null, [])).toContain('the root space has no kehikko')
  })
  test('several on it and none primary: the person chooses, as before', () => {
    expect(startAgentRefusal({ agent: null, choose: [agent, { module: 'kehikot.b', name: 'B' }], update: [], placed: true }, at, ['a'])).toContain('Agent')
  })
})

describe('a started conversation knows its space from its first call (#705)', () => {
  const place = { epic: 'news', parts: ['cards'], kehikko: 'k1', space: ['news', 'cards'] }
  const issued = { module: 'kehikot.agent', token: 't'.repeat(24) }
  test('the one start it may be: that start\'s place', () => {
    expect(startedPlace(() => [{ project: 3, place }], issued, 3)).toEqual(place)
  })
  test('never a guess: two places, another project, none, or no record of starts', () => {
    expect(startedPlace(() => [{ project: 3, place }, { project: 3, place: { ...place, parts: ['other'], space: ['news', 'other'] } }], issued, 3)).toBeNull()
    expect(startedPlace(() => [{ project: 4, place }], issued, 3)).toBeNull()
    expect(startedPlace(() => [], issued, 3)).toBeNull()
    expect(startedPlace(undefined, issued, 3)).toBeNull()
    expect(
      startedPlace(
        () => {
          throw new Error('no table')
        },
        issued,
        3,
      ),
    ).toBeNull()
  })
})
