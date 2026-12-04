import { describe, expect, test } from 'bun:test'

import { BOX, layoutSpace, type MapEdge, type MapNode } from '../src/shared/map.ts'

/**
 * The layout of an unfolded space (`layoutSpace`) is bounded whatever it is handed. The protocol refuses a loop of
 * blocks, but a hand-edited `space-links.json` (or a plan) may hold one, and an edge may name a space that is not
 * there: the layout cuts the loop, ignores what it cannot place, and always returns.
 *
 * Run in a process of its own with a deadline: a layout that looped would never let a test in this process fail,
 * only hang, so the parent ends the child and fails in words instead.
 */
const inChild = process.env.MAP_LAYOUT_CHILD === '1'
const LAYOUT_TESTS = 5

if (!inChild) {
  test('the layout, in a process of its own with a deadline', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, MAP_LAYOUT_CHILD: '1' }, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out || 'the layout did not return within 30 s: it loops')
    expect(run.signalCode ?? null).toBeNull()
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${LAYOUT_TESTS} pass`))
  }, 40_000)
}

const node = (key: string): MapNode => ({ key, path: key.split('/'), name: key, state: 'idle', why: '', children: [] })
const blocks = (from: string, to: string): MapEdge => ({ key: `blocks:${from}>${to}`, from, to, kind: 'blocks', source: 'link' })
const columnOf = (layout: ReturnType<typeof layoutSpace>, key: string) => Math.round((layout.boxes.get(key)!.x - BOX.pad) / (BOX.width + BOX.gapX))

describe.if(inChild)('layoutSpace', () => {
  test('lays out by blocks: what waits stands right of what it waits for; shares move nothing', () => {
    const kids = ['a/x', 'a/y', 'a/z'].map(node)
    const layout = layoutSpace(kids, [blocks('a/x', 'a/y'), blocks('a/y', 'a/z'), { key: 'shares:a/x>a/z', from: 'a/x', to: 'a/z', kind: 'shares', source: 'link' }])
    expect(kids.map((one) => columnOf(layout, one.key))).toEqual([0, 1, 2])
    expect(layout.lines).toHaveLength(3)
  })

  test('a loop of blocks is cut, and the layout returns, every box within as many columns as there are boxes', () => {
    const kids = ['a/x', 'a/y', 'a/z'].map(node)
    const layout = layoutSpace(kids, [blocks('a/x', 'a/y'), blocks('a/y', 'a/z'), blocks('a/z', 'a/x')])
    for (const one of kids) expect(columnOf(layout, one.key)).toBeLessThan(kids.length)
    expect(layout.lines).toHaveLength(3)
    expect(Number.isFinite(layout.width) && Number.isFinite(layout.height)).toBe(true)
  })

  test('a large loop and a dense tangle return too', () => {
    const kids = Array.from({ length: 200 }, (_, n) => node(`a/s${n}`))
    const ring = kids.map((one, n) => blocks(one.key, kids[(n + 1) % kids.length]!.key))
    const tangle = kids.flatMap((one, n) => kids.slice(0, 20).map((other) => blocks(one.key, other.key))).filter((edge, n) => n % 3 === 0)
    const layout = layoutSpace(kids, [...ring, ...tangle])
    for (const one of kids) expect(columnOf(layout, one.key)).toBeLessThan(kids.length)
  })

  test('what it cannot place is left out: an edge to itself, to a space not here, a box named twice', () => {
    const kids = [node('a/x'), node('a/y'), node('a/x')]
    const layout = layoutSpace(kids, [blocks('a/x', 'a/x'), blocks('a/x', 'b/elsewhere'), blocks('nowhere', 'a/y'), blocks('a/x', 'a/y')])
    expect(layout.lines.map((one) => one.edge.key)).toEqual(['blocks:a/x>a/y'])
    expect(columnOf(layout, 'a/y')).toBe(1)
  })

  test('no boxes, no lines', () => {
    const layout = layoutSpace([], [blocks('a/x', 'a/y')])
    expect(layout.lines).toEqual([])
    expect(layout.boxes.size).toBe(0)
  })
})
