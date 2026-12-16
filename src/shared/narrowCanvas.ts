import { COLUMNS } from './fit.ts'
import { drawnWidth, type Box } from './columns.ts'

/*
 * A narrow canvas drawn as one column (gh#847): a container 86 pixels wide pushed its fold button out of its header.
 * `useLaid` draws it; nothing here is written down.
 */

/**
 * Under this many pixels a container's header no longer holds its controls (an 86-pixel container drew its fold
 * button outside its header, gh#847): the canvas then draws every container in one column instead (`stacksAt`).
 */
export const STACK_UNDER_PX = 120

/** How wide `columns` of the canvas are drawn, in pixels, on a canvas `width` wide with `gap` between columns. */
export function columnsPx(columns: number, width: number, gap: number, of = COLUMNS): number {
  const column = (width - gap * (of + 1)) / of
  return columns * column + Math.max(0, columns - 1) * gap
}

/**
 * Whether the canvas is drawn as one column: some container — a tile aside, which is small on purpose and draws no
 * header — would be drawn under `STACK_UNDER_PX` wide at this canvas width.
 */
export function stacksAt(boxes: readonly Pick<Box, 'w' | 'tiled'>[], width: number, gap: number): boolean {
  return boxes.some((box) => !box.tiled && columnsPx(box.w, width, gap) < STACK_UNDER_PX)
}

/**
 * Every container in one column, the whole width, in the order the grid reads them (by row, then column), each at
 * its own height, one under the other. Only DRAWN: the arrangement stays as it is stored, and comes back as it was
 * when the window is wide again; while stacked nothing is dragged or resized, so nothing is written from it.
 */
export function stackedColumn<T extends Box>(boxes: readonly T[]): T[] {
  let y = 0
  const at = new Map<string, T>()
  for (const box of [...boxes].sort((one, two) => one.y - two.y || one.x - two.x)) {
    at.set(box.i, { ...box, x: 0, w: box.tiled ? drawnWidth(box) : COLUMNS, y })
    y += box.h
  }
  return boxes.map((box) => at.get(box.i)!)
}

/** The fewest columns drawn at least `STACK_UNDER_PX` wide at this canvas width (all of them, when none are). */
export function leastColumns(width: number, gap: number): number {
  for (let columns = 1; columns <= COLUMNS; columns += 1) if (columnsPx(columns, width, gap) >= STACK_UNDER_PX) return columns
  return COLUMNS
}
