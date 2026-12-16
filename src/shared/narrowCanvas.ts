import { COLUMNS } from './fit.ts'

/*
 * How narrow a container may be resized (gh#847): a container 86 pixels wide pushed its fold button out of its
 * header. A canvas is never redrawn as one column: that grew the page past the window. Nothing here is written down.
 */

/** Under this many pixels a container's header no longer holds its controls (gh#847): none is resized narrower. */
export const STACK_UNDER_PX = 120

/** How wide `columns` of the canvas are drawn, in pixels, on a canvas `width` wide with `gap` between columns. */
export function columnsPx(columns: number, width: number, gap: number, of = COLUMNS): number {
  const column = (width - gap * (of + 1)) / of
  return columns * column + Math.max(0, columns - 1) * gap
}

/** The fewest columns drawn at least `STACK_UNDER_PX` wide at this canvas width (all of them, when none are). */
export function leastColumns(width: number, gap: number): number {
  for (let columns = 1; columns <= COLUMNS; columns += 1) if (columnsPx(columns, width, gap) >= STACK_UNDER_PX) return columns
  return COLUMNS
}
