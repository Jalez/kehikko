import { granted, SQUEEZED_ROWS, tops } from '../../src/shared/columns.ts'
import { CANVAS_ROWS } from '../../src/shared/fit.ts'
import type { Placement } from './canvases.ts'

/**
 * The new container's `h` made what the column will actually draw — or
 * `null`, when placing it would cost somebody else rows.
 *
 * ## Squeezing nobody is the rule, and it is the line from the essay applied
 *
 * `granted` will always find an answer: a column that is full gives the new
 * container the floor by taking rows from the containers above it. That is
 * right for a person, who can see what they are doing and drags things back.
 * It is exactly wrong for this door, because the rows taken are somebody's
 * arrangement — the height they dragged a container to — and "may not take
 * away or move anything a person put where it is" is the whole of what
 * separates this tool from the ones that are not here. So the arrangement is
 * granted before and after, and if any existing container's drawn height or
 * top edge differs, the placement is refused with a sentence rather than
 * made. The same refusal covers the new container getting less than the
 * floor and a canvas whose floors alone do not fit.
 *
 * ## What is stored, once it is allowed
 *
 * `x`, `w` and `y` from `place` — the page's own rule, so the record is the
 * one the page would have written — and `h` from `granted`, so the stored
 * rectangle never claims more than will be drawn. `wish` stays the twenty rows
 * `place` gave it: that is what was asked for, and `columns.ts` is explicit
 * that a drawn height must never be written into a wish.
 */
export function fittedIn(before: readonly Placement[], after: Placement[], id: string): Placement[] | null {
  const heightsBefore = granted(before)
  const topsBefore = tops(before)
  const heightsAfter = granted(after)
  const topsAfter = tops(after)
  for (const p of before) {
    if (heightsAfter.get(p.i) !== heightsBefore.get(p.i) || topsAfter.get(p.i) !== topsBefore.get(p.i)) return null
  }
  const h = heightsAfter.get(id)
  const top = topsAfter.get(id)
  if (h === undefined || top === undefined) return null
  if (h < SQUEEZED_ROWS || top + h > CANVAS_ROWS) return null
  return after.map((p) => (p.i === id ? { ...p, h } : p))
}
