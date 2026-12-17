import type { Rect } from './framing.ts'

/**
 * Where a page's wrapper is drawn, how big, and how it is hidden, from its container's measured body
 * (`rects.ts`): the rule `Frames.tsx` draws every page by, and the page `dev/visual/wk` photographs in
 * a real WKWebView.
 *
 * ## A page is never collapsed to 0×0, and never hidden with `visibility`
 *
 * In WebKit (the desktop app's WKWebView) a page on another origin, scrolled down, whose wrapper is
 * hidden with `visibility` and shown again comes back composited EMPTY — its card colour and its
 * scrollbar, none of its content — until the person scrolls it, at any size. That is how a page
 * whose container left the screen was put away (with its box collapsed to 0×0 as well). Measured in
 * a real WKWebView by `frames-wkwebview` (visual.yml), on a plain page and on a module's real page,
 * every time, with or without the opacity nudge that used to run on un-hide. A page hidden with
 * `opacity: 0` is drawn whole when it is shown again.
 *
 * So a page is hidden with opacity (`seenStyle`), and `Frames.tsx` takes it out of reach with
 * `pointer-events`, `inert` and `aria-hidden`. It keeps the last box its container was measured at
 * while it has none (`keeper`): collapsing it reflowed every page left on a kehikko switch to nothing
 * and back and handed each module two resize events. A page never measured is held at
 * `UNMEASURED`, hidden, until it is. While a page is away its box does not change, so React writes
 * no style and the browser lays nothing out.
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

/**
 * Shown or hidden: by opacity, never `visibility` (see above), and clipped to nothing while hidden.
 *
 * Opacity alone left a hidden page in the way of the wheel. WebKit's scrolling thread picks what a wheel scrolls from
 * the composited layers, where `pointer-events: none` and `inert` on an iframe's wrapper say nothing of the layers of
 * the document inside: a page of a kehikko left, transparent over a page of the one shown, took the wheel meant for it
 * — scrolling itself, unseen, or nothing — while `elementFromPoint` named the right page. A clipped layer is passed
 * over. `fading`: a page on its way out of a glide (`useBoxGlide`) is still drawn, so it is clipped once that ends.
 */
export function seenStyle(seen: boolean, fading = false): { opacity: 0 | 1; clipPath: 'none' | 'inset(100%)' } {
  return { opacity: seen ? 1 : 0, clipPath: seen || fading ? 'none' : 'inset(100%)' }
}

/**
 * A page given back to the pointer is laid out again, so that its document scrolls.
 *
 * WebKit reads whether a frame's document can be scrolled as it lays it out, and answers no while its iframe is out of
 * the pointer's reach (`pointer-events: none`, or `inert`). It does not read it again when the iframe is given back:
 * a page that scrolls its whole document, loaded under its cover as every page is, took no wheel until something in it
 * happened to lay out. Setting `scrolling` has it laid out; the page's size, and so the page, is told nothing.
 */
export function scrollsAgain(frame: HTMLIFrameElement | null): void {
  if (!frame) return
  frame.setAttribute('scrolling', 'no')
  void frame.offsetWidth
  frame.setAttribute('scrolling', 'auto')
}
