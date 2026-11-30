import { describe, expect, test } from 'bun:test'

// @ts-expect-error a plain script beside the drives, with no types of its own
import { movesAfterShown, shownAtIn } from '../dev/calm-samples.mjs'

/*
 * The judge of a switch the jump drives share (`dev/calm-samples.mjs`), on made-up frames: what it calls
 * a visible move and what it does not. The one thing it lets pass is a page moved out of sight at the
 * hand-over, with the frames that would have shown it gone dropped.
 */

type Row = { what: string; x: number; y: number; w: number; h: number; seen: number }
const page = (x: number, seen: number): Row => ({ what: 'page a', x, y: 0, w: 100, h: 100, seen })
const container = (x: number, seen: number): Row => ({ what: 'container a', x, y: 0, w: 100, h: 100, seen })
const frames = (...list: [string, ...Row[]][]) => list.map(([phase, ...rows], t) => ({ t: t * 16, phase, rows }))
const moved = (at: number, seen: number) => ({ what: 'page a', from: 'x', to: 'y', seen, at, phase: 'arriving' })
const STALLED = frames(['shown', page(0, 1)], ['preparing', page(0, 1)], ['leaving', page(0, 0.9)], ['arriving', page(50, 0.05)], ['shown', page(50, 1)])

describe('what moved while it could be seen', () => {
  test('a page moved out of sight between two frames of a stalled hand-over did not', () => {
    expect(shownAtIn(STALLED)).toBe(2)
    expect(movesAfterShown({ samples: STALLED, relocated: [moved(3, 0)] })).toEqual([])
  })

  test('the same frames with the page still visible as it was moved did', () => {
    expect(movesAfterShown({ samples: STALLED, relocated: [moved(3, 0.3)] })).toHaveLength(1)
  })

  test('and with nobody having seen it moved out of sight, the frames are judged as they stand', () => {
    expect(movesAfterShown({ samples: STALLED, relocated: [] })).toHaveLength(1)
    expect(movesAfterShown({ samples: STALLED, relocated: [moved(2, 0)] })).toHaveLength(1)
  })

  test('a page moved again once shown did, however it was moved', () => {
    const samples = frames(['preparing', page(0, 1)], ['leaving', page(0, 0)], ['arriving', page(50, 0.2)], ['arriving', page(60, 0.6)], ['shown', page(60, 1)])
    expect(movesAfterShown({ samples, relocated: [moved(2, 0)] })).toHaveLength(1)
    expect(movesAfterShown({ samples, relocated: [moved(2, 0), moved(3, 0.4)] })).toHaveLength(2)
  })

  test('a page seen moving between two frames is a move though every frame agrees', () => {
    const samples = frames(['preparing', page(0, 1)], ['leaving', page(0, 0)], ['arriving', page(50, 0.5)], ['shown', page(50, 1)])
    expect(movesAfterShown({ samples, relocated: [moved(2, 0), moved(3, 0.5), moved(3, 0.5)] })).toHaveLength(2)
  })

  test('a container is never excused, the hand-over included', () => {
    const samples = frames(['preparing', container(0, 0)], ['leaving', container(0, 0.3)], ['arriving', container(50, 0.6)], ['shown', container(50, 1)])
    expect(movesAfterShown({ samples, relocated: [moved(2, 0)] })).toHaveLength(1)
  })

  test('never shown is null, not none', () => {
    expect(movesAfterShown({ samples: frames(['shown', page(0, 1)], ['shown', page(0, 1)]), relocated: [] })).toBeNull()
  })
})
