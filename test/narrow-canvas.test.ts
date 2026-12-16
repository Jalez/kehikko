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
import { readFileSync } from 'node:fs'

import { STACK_UNDER_PX, columnsPx, leastColumns } from '../src/shared/narrowCanvas.ts'
import { COLUMNS, NOMINAL_ROW, rowHeightFor, rowsFor, SHORTEST_ROW } from '../src/shared/fit.ts'

/*
 * gh#847: a folded container drawn 13 pixels tall on a 700-pixel window in WebKit pushed every control out of its
 * header, and a container 86 pixels wide pushed its fold button out of its own. The person's rules: a fold is at
 * least max(2 rows, 24 px), and no container is resized narrower than about 120 pixels. A canvas is never redrawn
 * as one column: that drew every container the whole width, one under the other, past the bottom of the window, and
 * the kehikko scrolled (0.20.0). Everything on a kehikko fits inside the app.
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
    for (let row = SHORTEST_ROW; row <= 30; row += 0.25) {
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

  test('on a short window, where the gap gives way too, never under 24 pixels a row it keeps', () => {
    for (let room = 140; room <= 568; room += 1) {
      const { rowHeight, rowGap } = rowsFor(room)
      for (const fold of [1, 2] as const) {
        const rows = foldedRowsAt({ rowHeight, gap: rowGap }, fold)
        expect(rows * rowHeight + (rows - 1) * rowGap).toBeGreaterThanOrEqual(FOLDED_LEAST_PX * fold - 1e-6)
      }
    }
  })

  test('the 700-pixel window of header-fit: not the 13-pixel header', () => {
    const row = rowHeightFor({ room: 620, gap: GAP })
    expect(drawn(FOLDED_ROWS, row)).toBeLessThan(FOLDED_LEAST_PX)
    expect(drawn(foldedRowsAt({ rowHeight: row, gap: GAP }), row)).toBeGreaterThanOrEqual(FOLDED_LEAST_PX)
  })

  test('the column grants a fold that height, and a corner pulled to it is a fold', () => {
    const at = { rowHeight: SHORTEST_ROW, gap: GAP }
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

describe('a kehikko fits the app at every width', () => {
  test('the canvas is drawn as its kehikko arranges it: never redrawn as one column, whatever its width', () => {
    const laid = readFileSync(new URL('../src/app/useLaid.ts', import.meta.url), 'utf8')
    expect(laid).not.toMatch(/stackedColumn|stacksAt|static: true/)
    expect(laid).toMatch(/return \{ laid, onLayout: onLayoutChange \}/)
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
