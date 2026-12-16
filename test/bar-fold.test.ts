import { describe, expect, test } from 'bun:test'

import { BAR_FOLD_UNDER, BAR_TRAIL, NEVER_FOLDS, barTrailFor } from '../src/host/barFold.ts'

/*
 * The window bar's trailing controls in a narrow window (gh#847): at 400, 320 and 280 pixels Help, the tools, Kehikko
 * modules, Settings, Updates and the Inbox lay outside the bar, where nobody could press them. The person's rule:
 * the Inbox control never folds; the rest fold into one "⋯" under 480 pixels.
 */
describe('the bar’s fold', () => {
  test('at 480 pixels and wider every control is its own', () => {
    for (const width of [480, 640, 1400]) expect(barTrailFor(width)).toEqual({ out: [...BAR_TRAIL], folded: [] })
  })

  test('under 480 the Inbox stays and the rest are rows of the "⋯", in the bar’s order', () => {
    expect(BAR_FOLD_UNDER).toBe(480)
    for (const width of [479, 400, 320, 280, 200]) {
      const trail = barTrailFor(width)
      expect(trail.out).toEqual(['inbox'])
      expect(trail.folded).toEqual(['updates', 'settings', 'help', 'tools', 'modules'])
    }
  })

  test('the Inbox never folds, at any width, fitting or not', () => {
    expect(NEVER_FOLDS).toEqual(['inbox'])
    for (let width = 0; width <= 2000; width += 20) {
      expect(barTrailFor(width).folded).not.toContain('inbox')
      expect(barTrailFor(width, false).folded).not.toContain('inbox')
    }
  })

  test('wider than 480, a bar whose controls do not fit folds the same way', () => {
    expect(barTrailFor(640, false)).toEqual(barTrailFor(320))
    expect(barTrailFor(640, true)).toEqual({ out: [...BAR_TRAIL], folded: [] })
  })

  test('nothing is lost: every control is out or folded, never both', () => {
    for (const width of [200, 479, 480, 1400]) {
      const { out, folded } = barTrailFor(width)
      expect([...out, ...folded].sort()).toEqual([...BAR_TRAIL].sort())
      expect(out.filter((one) => folded.includes(one))).toEqual([])
    }
  })
})
