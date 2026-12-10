import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import { besideOf, crumbModeFor, crumbsOf, insideOf, laidOut, navModeFor } from '../src/host/placeCrumbs.ts'
import { spaceHere } from '../src/shared/spaces.ts'

/*
 * The breadcrumbs' rules (`host/placeCrumbs.ts`): the parts, what is beside and inside each, and how they fold
 * as the bar narrows to 380, 280 and 200 pixels.
 */

const leaf = (id: string, name: string, children: SpaceNode[] = []): SpaceNode => ({ id, name, children })
const TREE = [leaf('support', 'SUPPORT', [leaf('tools', 'Tool requests', [leaf('drafting', 'Drafting'), leaf('review', 'Review')]), leaf('bugs', 'Bugs')]), leaf('sales', 'Sales')]
const deep = spaceHere(TREE, { epic: 'support', parts: ['tools'], space: { ids: ['support', 'tools', 'drafting'], picked: [] } })
const names = (crumbs: { name: string }[]) => crumbs.map((one) => one.name)

describe('the parts', () => {
  test('the project first, by its name, then the path down to where the page stands', () => {
    const crumbs = crumbsOf({ name: 'Project' }, deep, false)
    expect(names(crumbs.path)).toEqual(['Project', 'SUPPORT', 'Tool requests', 'Drafting'])
    expect(crumbs.path.map((one) => one.ids.join('/'))).toEqual(['', 'support', 'support/tools', 'support/tools/drafting'])
    expect(crumbs.via).toBeNull()
  })
  test('the whole project, or no space: the project alone', () => {
    expect(names(crumbsOf({ name: 'Project' }, null, false).path)).toEqual(['Project'])
    expect(names(crumbsOf({ name: 'Project' }, deep, true).path)).toEqual(['Project'])
  })
  test('a space reached through another parent says the way it came, kept for `alsoUnder` (protocol 2.160.0)', () => {
    const via = [{ ids: [], name: 'Project' }, { ids: ['sales'], name: 'Sales' }]
    expect(crumbsOf({ name: 'Project' }, deep, false, via).via).toEqual(via)
  })
})

describe('beside and inside', () => {
  test('beside a part are its siblings, itself left out; the project has none in the tree (the other projects are)', () => {
    expect(names(besideOf(TREE, ['support']))).toEqual(['Sales'])
    expect(names(besideOf(TREE, ['support', 'tools', 'drafting']))).toEqual(['Review'])
    expect(besideOf(TREE, [])).toEqual([])
  })
  test('inside a part are its children; inside the project its top-level spaces', () => {
    expect(names(insideOf(TREE, ['support', 'tools']))).toEqual(['Drafting', 'Review'])
    expect(names(insideOf(TREE, []))).toEqual(['SUPPORT', 'Sales'])
    expect(insideOf(TREE, ['sales'])).toEqual([])
  })
})

describe('the crumbs collapse at each width', () => {
  const path = crumbsOf({ name: 'Project' }, deep, false).path
  test('wide: every part', () => {
    const at = laidOut(path, crumbModeFor(1280, path.length))
    expect([names(at.before), names(at.folded), at.last.name]).toEqual([['Project', 'SUPPORT', 'Tool requests'], [], 'Drafting'])
  })
  test('380: the project, "…" for the middle, and where you are', () => {
    expect(crumbModeFor(380, path.length)).toBe('folded')
    const at = laidOut(path, 'folded')
    expect([names(at.before), names(at.folded), at.last.name]).toEqual([['Project'], ['SUPPORT', 'Tool requests'], 'Drafting'])
    /* Two parts have no middle to fold. */
    expect(crumbModeFor(380, 2)).toBe('full')
  })
  test('280 and 200: only where you are, the whole way there in its menu', () => {
    for (const width of [280, 200]) {
      expect(crumbModeFor(width, path.length)).toBe('current')
      expect(crumbModeFor(width, 1)).toBe('current')
    }
    const at = laidOut(path, 'current')
    expect([names(at.before), names(at.folded), at.last.name]).toEqual([[], ['Project', 'SUPPORT', 'Tool requests'], 'Drafting'])
  })
  test('a deep path folds its middle at any width', () => {
    const deeper = [...path, { ids: ['support', 'tools', 'drafting', 'x'], name: 'X' }]
    expect(crumbModeFor(1280, deeper.length)).toBe('folded')
  })
  test('Back, Forward and Reload fold into one "⋯" at the narrowest only', () => {
    expect([navModeFor(380), navModeFor(280), navModeFor(200)]).toEqual(['buttons', 'buttons', 'menu'])
  })
})
