import { describe, expect, test } from 'bun:test'

import {
  FOLDED_LEAST_PX,
  FOLDED_ROWS,
  FOLDED_TWO_ROWS,
  dragged,
  foldedRowsAt,
  granted,
  type Wished,
} from '../src/shared/columns.ts'
import { STACK_UNDER_PX, columnsPx, leastColumns, stackedColumn, stacksAt } from '../src/shared/narrowCanvas.ts'
import { COLUMNS, FLOOR_ROW, NOMINAL_ROW, rowHeightFor } from '../src/shared/fit.ts'

/*
 * gh#847: a folded container drawn 13 pixels tall on a 700-pixel window in WebKit pushed every control out of its
 * header, and a container 86 pixels wide pushed its fold button out of its own. The person's rules: a fold is at
 * least max(2 rows, 24 px), and containers stack into one column below about 120 pixels.
 */
const GAP = 8
const drawn = (rows: number, row: number) => rows * row + (rows - 1) * GAP

describe('a fold is at least max(2 rows, 24 px)', () => {
  test('on the canvas the arrangements were built on it is the two rows it always was', () => {
    expect(foldedRowsAt({ rowHeight: NOMINAL_ROW, gap: GAP })).toBe(FOLDED_ROWS)
    expect(foldedRowsAt({ rowHeight: NOMINAL_ROW, gap: GAP }, 2)).toBe(FOLDED_TWO_ROWS)
    expect(foldedRowsAt(undefined)).toBe(FOLDED_ROWS)
  })

  test('at every row height down to the floor, never under 24 pixels a row it keeps, never under its rows', () => {
    for (let row = FLOOR_ROW; row <= 30; row += 0.25) {
      const one = foldedRowsAt({ rowHeight: row, gap: GAP })
      const two = foldedRowsAt({ rowHeight: row, gap: GAP }, 2)
      expect(one).toBeGreaterThanOrEqual(FOLDED_ROWS)
      expect(two).toBeGreaterThanOrEqual(FOLDED_TWO_ROWS)
      expect(drawn(one, row)).toBeGreaterThanOrEqual(FOLDED_LEAST_PX - 1e-6)
      expect(drawn(two, row)).toBeGreaterThanOrEqual(2 * FOLDED_LEAST_PX - 1e-6)
      /* And no taller than it must be: one row less would be under 24 pixels, or under its rows. */
      if (one > FOLDED_ROWS) expect(drawn(one - 1, row)).toBeLessThan(FOLDED_LEAST_PX)
    }
  })

  test('the 700-pixel window of header-fit: not the 13-pixel header', () => {
    const row = rowHeightFor({ room: 620, gap: GAP })
    expect(drawn(FOLDED_ROWS, row)).toBeLessThan(FOLDED_LEAST_PX)
    expect(drawn(foldedRowsAt({ rowHeight: row, gap: GAP }), row)).toBeGreaterThanOrEqual(FOLDED_LEAST_PX)
  })

  test('the column grants a fold that height, and a corner pulled to it is a fold', () => {
    const at = { rowHeight: FLOOR_ROW, gap: GAP }
    const rows = foldedRowsAt(at)
    const boxes: Wished[] = [
      { i: 'a', x: 0, y: 0, w: 12, h: 20, wish: 20, collapsed: true },
      { i: 'b', x: 0, y: 20, w: 12, h: 20, wish: 20, collapsed: false },
    ]
    expect(granted(boxes, undefined, undefined, at).get('a')).toBe(rows)
    expect(granted(boxes).get('a')).toBe(FOLDED_ROWS)
    expect(dragged({ h: 20, wish: 20, collapsed: false }, rows, false, at)).toEqual({ wish: 20, collapsed: true })
    expect(dragged({ h: 20, wish: 20, collapsed: false }, rows + 1, false, at)).toEqual({ wish: rows + 1, collapsed: false })
  })
})

describe('a narrow canvas is one column', () => {
  const box = (i: string, x: number, y: number, w: number, h = 10, tiled = false) => ({ i, x, y, w, h, ...(tiled ? { tiled } : {}) })

  test('a container that would be drawn under 120 pixels stacks the canvas; one at 120 or wider does not', () => {
    const width = 900
    const narrow = leastColumns(width, GAP)
    expect(columnsPx(narrow, width, GAP)).toBeGreaterThanOrEqual(STACK_UNDER_PX)
    expect(columnsPx(narrow - 1, width, GAP)).toBeLessThan(STACK_UNDER_PX)
    expect(stacksAt([box('a', 0, 0, narrow)], width, GAP)).toBe(false)
    expect(stacksAt([box('a', 0, 0, narrow - 1)], width, GAP)).toBe(true)
  })

  test('a container under 120 pixels, as space-checkouts drew one at 86, stacks', () => {
    /* A quarter of a 400-pixel canvas: 6 of 24 columns, about 90 pixels. */
    expect(columnsPx(6, 400, GAP)).toBeLessThan(STACK_UNDER_PX)
    expect(stacksAt([box('a', 0, 0, 6), box('b', 6, 0, 18)], 400, GAP)).toBe(true)
  })

  test('a tile is small on purpose and stacks nothing', () => {
    expect(stacksAt([box('t', 0, 0, 3, 12, true), box('a', 3, 0, 21)], 1400, GAP)).toBe(false)
  })

  test('stacked, every container is the whole width, one under the other, in the order the grid reads them', () => {
    const laid = stackedColumn([box('b', 12, 0, 12, 8), box('a', 0, 0, 12, 10), box('c', 0, 10, 24, 6)])
    expect(laid.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }))).toEqual([
      { i: 'b', x: 0, y: 10, w: COLUMNS, h: 8 },
      { i: 'a', x: 0, y: 0, w: COLUMNS, h: 10 },
      { i: 'c', x: 0, y: 18, w: COLUMNS, h: 6 },
    ])
  })

  test('a drag cannot make a container narrower than 120 pixels', () => {
    for (const width of [400, 640, 900, 1400, 2560]) {
      const least = leastColumns(width, GAP)
      if (least < COLUMNS) expect(columnsPx(least, width, GAP)).toBeGreaterThanOrEqual(STACK_UNDER_PX)
    }
    /* Under 120 pixels of canvas, the whole width is the least there is. */
    expect(leastColumns(100, GAP)).toBe(COLUMNS)
  })
})
