import type { Rect } from './framing.ts'

/**
 * Where a page's wrapper is drawn, and how big, from its container's measured body (`rects.ts`): the
 * rule `Frames.tsx` draws every page by, and the page `dev/visual/wk` photographs in a real WKWebView.
 *
 * ## A page is never collapsed to 0×0
 *
 * A container that is not on screen — on another kehikko, or not measured yet — has no body, and its
 * page has no rect. The page used to be drawn at 0×0 then, and sized back when its container
 * returned. In WebKit (the desktop app's WKWebView), a page scrolled down that is collapsed to 0×0
 * and sized back is composited EMPTY: its card colour and its scrollbar, none of its content, until
 * the person scrolls it. Measured in a real WKWebView (`frames-wkwebview` in visual.yml), every
 * time, with or without the opacity nudge that used to run on un-hide; drawn whole when the page
 * was kept at its size.
 *
 * So a page keeps the last box its container was measured at while it has none, and is hidden with
 * `visibility` only (`Frames.tsx`). A page never measured is held at `UNMEASURED`, hidden, until it
 * is. Collapsing also reflowed every page left on a kehikko switch to nothing and back, and handed
 * each module two resize events. Keeping the box costs nothing: while a page is away its box does
 * not change, so React writes no style and the browser lays nothing out.
 */
export const UNMEASURED: Rect = { x: 0, y: 0, width: 480, height: 360 }

/**
 * One page's box keeper: called with its rect on every render, it answers the box to draw — the rect,
 * or the last one there was, or `UNMEASURED`. The same object while nothing changed.
 */
export function keeper(): (rect: Rect | null) => Rect {
  let last: Rect = UNMEASURED
  return (rect) => {
    if (rect && !same(rect, last)) last = rect
    return last
  }
}

const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** The wrapper's place and size as a style: placed by transform, so moving it lays nothing out. */
export function boxStyle(box: Rect): { transform: string; width: number; height: number } {
  return { transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, height: box.height }
}
