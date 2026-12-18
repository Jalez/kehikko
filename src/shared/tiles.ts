import { CANVAS_ROWS, COLUMNS } from './fit.ts'

/** What of a container's place tiling reads: its column, its width, and whether it is a tile (`Box` in `columns.ts`). */
export interface TileBox {
  x: number
  w: number
  tiled?: boolean
}

/**
 * A container made a TILE: a small square cell, its module's icon, name and footer readout, or the
 * module's own tile where it draws one (`canvas/Tile.tsx`). The other thing the collapse button can
 * do, as Settings › Appearance says (`shared/appearance.ts`).
 *
 * Counts, like `FOLDED_ROWS`, and for the same reason: two of whatever a row is, never a number of
 * pixels read off the screen. Three of the twenty-four columns and twelve of the fifty-six rows are
 * about a square at the sizes this canvas is drawn at (180 by 170 pixels on a 1440-wide window).
 *
 * Like a fold it is a STATE, not a size: `w` keeps the width its owner chose and `wish` the height,
 * and the tile is drawn from the flag (`drawnWidth`, `granted`), so restoring it is clearing the
 * flag and the container comes back at exactly the size it had.
 */
export const TILE_COLUMNS = 3
export const TILE_ROWS = 12

/**
 * The least a tile is drawn at when more tiles are stacked in a column than `TILE_ROWS` each would fit:
 * six rows, as `SQUEEZED_ROWS` in `columns.ts` — a header and something under it at every row height
 * (the essay there), which is the module's icon and its name.
 */
export const TILE_LEAST_ROWS = 6

/**
 * How tall every tile on a canvas is drawn: `TILE_ROWS`, or — once more tiles are stacked in one
 * column than that fits in `rows` — the rows shared out evenly among the most stacked anywhere, never
 * under `TILE_LEAST_ROWS`. One height for every tile, so tiles side by side stay in rows.
 *
 * Four tiles a column fit at twelve rows (fifty-six); a fifth used to be squeezed alone, to eight, and
 * a ninth past the bottom. Shared, tiling scales with the count: five a column are eleven rows each,
 * nine are six — eight across, seventy-two modules (`tilesHeld`).
 */
export function tileRows(boxes: readonly TileBox[], rows = CANVAS_ROWS): number {
  const stacked = new Array<number>(COLUMNS).fill(0)
  for (const box of boxes) {
    if (!box.tiled) continue
    for (let x = Math.max(0, box.x); x < Math.min(COLUMNS, box.x + drawnWidth(box)); x += 1) stacked[x]! += 1
  }
  const most = Math.max(1, ...stacked)
  return Math.min(rows, TILE_ROWS, Math.max(TILE_LEAST_ROWS, Math.floor(rows / most)))
}

/** How many tiles one canvas holds side by side and stacked at `TILE_LEAST_ROWS`: the count tiling is held to. */
export function tilesHeld(rows = CANVAS_ROWS): number {
  return Math.floor(COLUMNS / TILE_COLUMNS) * Math.floor(rows / TILE_LEAST_ROWS)
}

/** How wide a container is drawn: its width, or a tile's (never wider than it was). */
export function drawnWidth(box: Pick<TileBox, 'w' | 'tiled'>): number {
  return box.tiled ? Math.min(TILE_COLUMNS, box.w) : box.w
}
