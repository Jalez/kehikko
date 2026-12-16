import { describe, expect, test } from 'bun:test'
import type { SpaceNode } from 'kehikot-module-protocol'

import { crumbModeFor, crumbsOf, laidOut, navModeFor } from '../src/host/placeCrumbs.ts'
import { spaceHere } from '../src/shared/spaces.ts'

/*
 * The breadcrumbs' rules (`host/placeCrumbs.ts`): the path of spaces, Root first — the project is a part of its own,
 * drawn before it at every depth — and how the path folds as the bar narrows to 380, 280 and 200 pixels, the root
 * the same as any other depth.
 */

const leaf = (id: string, name: string, children: SpaceNode[] = []): SpaceNode => ({ id, name, children })
const TREE = [leaf('support', 'SUPPORT', [leaf('tools', 'Tool requests', [leaf('drafting', 'Drafting'), leaf('review', 'Review')]), leaf('bugs', 'Bugs')]), leaf('sales', 'Sales')]
const deep = spaceHere(TREE, { epic: 'support', parts: ['tools'], space: { ids: ['support', 'tools', 'drafting'], picked: [] } })
const one = spaceHere(TREE, { epic: 'support', parts: [] })
const names = (crumbs: { name: string }[]) => crumbs.map((one) => one.name)

describe('the parts', () => {
  test('Root first, then the path down to where the page stands', () => {
    const crumbs = crumbsOf(deep, false)
    expect(names(crumbs.path)).toEqual(['Root', 'SUPPORT', 'Tool requests', 'Drafting'])
    expect(crumbs.path.map((one) => one.ids.join('/'))).toEqual(['', 'support', 'support/tools', 'support/tools/drafting'])
    expect(crumbs.via).toBeNull()
  })
  test('the whole project, or no space: Root alone, the picked space, as the space picker calls it', () => {
    expect(names(crumbsOf(null, false).path)).toEqual(['Root'])
    expect(names(crumbsOf(deep, true).path)).toEqual(['Root'])
  })
  test('a space reached through another parent says the way it came, kept for `alsoUnder` (protocol 2.160.0)', () => {
    const via = [{ ids: [], name: 'Root' }, { ids: ['sales'], name: 'Sales' }]
    expect(crumbsOf(deep, false, via).via).toEqual(via)
  })
})

describe('the crumbs collapse at each width, the root as any other depth', () => {
  const path = crumbsOf(deep, false).path
  const rootPath = crumbsOf(null, false).path
  const onePath = crumbsOf(one, false).path
  test('wide: every part', () => {
    const at = laidOut(path, crumbModeFor(1280, path.length))
    expect([names(at.before), names(at.folded), at.last.name]).toEqual([['Root', 'SUPPORT', 'Tool requests'], [], 'Drafting'])
    expect(laidOut(rootPath, crumbModeFor(1280, rootPath.length)).last.name).toBe('Root')
  })
  test('380: "…" for every space above where you are; at the root nothing to fold', () => {
    expect(crumbModeFor(380, path.length)).toBe('folded')
    const at = laidOut(path, 'folded')
    expect([names(at.before), names(at.folded), at.last.name]).toEqual([[], ['Root', 'SUPPORT', 'Tool requests'], 'Drafting'])
    const down = laidOut(onePath, crumbModeFor(380, onePath.length))
    expect([names(down.before), names(down.folded), down.last.name]).toEqual([[], ['Root'], 'SUPPORT'])
    expect(crumbModeFor(380, rootPath.length)).toBe('full')
    expect(names(laidOut(rootPath, 'full').before)).toEqual([])
  })
  test('280 and 200: only where you are, the root too', () => {
    for (const width of [280, 200]) {
      expect(crumbModeFor(width, path.length)).toBe('current')
      expect(crumbModeFor(width, 1)).toBe('current')
    }
    const at = laidOut(path, 'current')
    expect([names(at.before), names(at.folded), at.last.name]).toEqual([[], ['Root', 'SUPPORT', 'Tool requests'], 'Drafting'])
    expect(laidOut(rootPath, 'current').last.name).toBe('Root')
  })
  test('a deep path folds its middle at any width', () => {
    const deeper = [...path, { ids: ['support', 'tools', 'drafting', 'x'], name: 'X' }]
    expect(crumbModeFor(1280, deeper.length)).toBe('folded')
  })
  test('Back, Forward and Reload fold into one "⋯" under 480, with the bar’s other end (gh#847)', () => {
    expect([navModeFor(640), navModeFor(480), navModeFor(479), navModeFor(380), navModeFor(280), navModeFor(200)]).toEqual(['buttons', 'buttons', 'menu', 'menu', 'menu', 'menu'])
  })
  test('under 360 only where you are (gh#847: a folded path at 320 pushed the bar’s last controls out)', () => {
    expect(crumbModeFor(359, path.length)).toBe('current')
    expect(crumbModeFor(360, path.length)).toBe('folded')
  })
})
