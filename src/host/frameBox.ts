import type { Rect } from './framing.ts'

/**
 * Where a page's wrapper is drawn, and how big, from its container's measured body (`rects.ts`): the
 * rule `Frames.tsx` draws every page by, and the page `dev/visual/wk` photographs in a real WKWebView.
 *
 * A container that is not on screen has no body to measure, and its page has no rect.
 */
export const NOWHERE: Rect = { x: 0, y: 0, width: 0, height: 0 }

/** One page's box keeper: called with its rect on every render, it answers the box to draw. */
export function keeper(): (rect: Rect | null) => Rect {
  return (rect) => rect ?? NOWHERE
}

/** The wrapper's place and size as a style: placed by transform, so moving it lays nothing out. */
export function boxStyle(box: Rect): { transform: string; width: number; height: number } {
  return { transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, height: box.height }
}
