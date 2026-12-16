import { rowsHolding } from './fit.ts'

/*
 * How tall a folded container is drawn: `FOLDED_ROWS` (or `FOLDED_TWO_ROWS`), and never under 24 pixels a row it
 * keeps (gh#847). Out of `columns.ts`, which says it again, so the arithmetic of a column there stays one thing.
 */

/**
 * The height of a folded container: a header and nothing under it.
 *
 * Two of the fifty-six — what one row of the old twenty-eight was, to the pixel
 * (`fit.ts`) — and the point of it is that nothing is reserved that is not drawn — see
 * the essay on the folded container in `canvas/Container.tsx`, which is where
 * the two-row version was measured and rejected: the emptiness did not go away,
 * it moved outside the container, and a person folding something to reclaim
 * space got twenty-two pixels of nothing between it and its neighbour.
 *
 * It is a count and not a computed number of rows. A row is `room /
 * CANVAS_ROWS` — 8 pixels on the canvas these arrangements were built for
 * (two of them and the gap between are the 24 one old row was), about 13 on a
 * tall monitor, 2 or less on a short window — and the header goes dense when folded, which is a change to one CSS
 * rule rather than to the grid. A folded container is TWO of whatever a row
 * is, in the same sense that a full-width container is every column. Making it depend on the drawn row height would put the
 * arrangement back in the business of reading its own scale, which is the
 * loop `fit.ts` exists to keep shut.
 *
 * It lives here, beside `SQUEEZED_ROWS`, because the two are one judgement seen
 * from two sides: two rows are what a container becomes when its owner folds it,
 * and six the least it may be pushed to by anybody else. Nothing is drawn
 * shorter than a folded container, whatever the arithmetic says. And it is what a
 * DRAG is measured against: a corner pulled up to this height is a fold, and a
 * folded container's corner pulled past it is an unfold — see `dragged`.
 */
export const FOLDED_ROWS = 2

/**
 * The height of a container folded to TWO rows (`foldRows: 2`, `shared/rows.ts`):
 * its header and its footer, each as dense as a one-row fold's header. Twice
 * `FOLDED_ROWS`, and for the same reason a count: two of whatever a row is,
 * and the gap between them.
 */
export const FOLDED_TWO_ROWS = 4

/**
 * The least a folded container is drawn, in pixels, a row at a time: its header's controls are 24 pixels
 * (`size-6`), and a header shorter than them pushed every control out of it — the 13-pixel folded header
 * WebKit drew on a 700-pixel window, where a row is under three pixels (gh#847). A two-row fold is twice it.
 */
export const FOLDED_LEAST_PX = 24

/** The row height the canvas draws with, and the gap between rows (`rowHeightFor` in `fit.ts`). */
export interface RowsAt {
  rowHeight: number
  gap: number
}

/**
 * How many rows a fold is drawn at: `FOLDED_ROWS` (or `FOLDED_TWO_ROWS`), and on a canvas whose rows are short,
 * as many as hold `FOLDED_LEAST_PX` (twice that for two rows) — at least max(2 rows, 24 px). Still a count: the
 * row height is the window's (`fit.ts`), never the arrangement's, so nothing here can feed back into it.
 */
export function foldedRowsAt(at: RowsAt | undefined, foldRows: 1 | 2 | undefined = 1): number {
  const rows = foldRows === 2 ? FOLDED_TWO_ROWS : FOLDED_ROWS
  if (!at) return rows
  return Math.max(rows, rowsHolding(FOLDED_LEAST_PX * (foldRows === 2 ? 2 : 1), at.rowHeight, at.gap))
}

/** How tall this container is drawn while folded: one row's height, or two — at least 24 pixels a row where `at` is known. */
export function foldedHeight(box: { foldRows?: 1 | 2 | undefined }, at?: RowsAt): number {
  return foldedRowsAt(at, box.foldRows)
}
