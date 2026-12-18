import type { Framing, Rect } from './framing.ts'

/**
 * A switch between two kehikot that share modules, as a glide: what is on both MOVES to its place on
 * the kehikko arriving, and only what comes or goes fades.
 *
 * ## What the person saw
 *
 * "If the kehikko we switch to has same modules as previous one, the modules should just move to the
 * places they have in that kehikko, no? Right now it looks like it reloads everything every time."
 *
 * Measured on a scratch host (`dev/keep-frames.drive.mjs`: three stand-ins on two kehikot of one
 * project, and a third kehikko with two of them; Chromium and WebKit on bee), a module on both kehikot
 * was NOT reloaded: the same iframe element, no `load`, no request for its page. Its page already
 * outlives the grid (`canvas/Frames.tsx`). What read as a reload was the switch itself
 * (`host/switching.ts`): every page faded out where it was, blurred, to nothing (opacity 0 on every
 * switch in Chromium), and faded in at its new place while every container crossed with a blur —
 * what a page loading again looks like, for about half a second. And a page held through the switch
 * was told the new kehikko's prompt and filters with the old kehikko's context, then the new context:
 * two `kehikot.context` where one is due (`held`, `toldAt`).

 * ## What is done instead
 *
 * As the switch stops preparing — the kehikko arriving is drawn and settled, out of sight — the pages
 * that glide are known (`gliders`): seen on the kehikko left, shown on the one arriving, in the same
 * project (`Framing.slot`, protocol 2.133.0; another space of it glides too). When there is one, the switch skips its fade out (`leaving`) and `arriving` is a glide of `glideMs`:
 *
 *   - a page that glides stays drawn, and its box moves and resizes from where it was to where it is
 *     going (`boxKeyframes`, in `canvas/Frames.tsx`), told the new context once as it is released;
 *   - its container is the SAME element on both kehikot — the grid keeps a container by its module
 *     (`app/CanvasGrid.tsx`), so its header and body are never drawn again from nothing; through the
 *     glide it is drawn by the still copy, which moves to the new place while the container itself,
 *     already at its new place, waits invisible under it (`chromeKeyframes`, in `canvas/useGlide.ts`): the
 *     incoming grid is never animated, so what measures it to place the pages reads where it is;
 *   - a page on only the kehikko left fades out where it was, with its chrome in the still copy, and
 *     one on only the kehikko arriving fades in, with its chrome.
 *
 * Under `prefers-reduced-motion` nothing moves: what glides is put in its place at once, never faded,
 * and what comes and goes fades (`STILL`). A switch with nothing on both kehikot, or into another
 * project, is the crossfade it was.
 *
 * Animations are the Web Animations API's: they run on the compositor where they can, need no timer of
 * ours, and leave the inline styles React wrote alone — when one ends, what is drawn is what React put
 * there.
 */

/** What a page is told beside the canvas's context: per container, and frozen with the context while a switch holds the pages. */
export type Told = Pick<Framing, 'away' | 'prompt' | 'filters' | 'state' | 'scope' | 'pinned'>

/** Each page's `Told` and instance slot as a switch begins. */
export type Snapshot = ReadonlyMap<string, Told & { slot: string | null }>

export function toldAt(framings: readonly Framing[]): Map<string, Told & { slot: string | null }> {
  const at = new Map<string, Told & { slot: string | null }>()
  for (const one of framings) {
    const { away, prompt, filters, state, scope, pinned } = one
    at.set(one.module.id, { away, prompt, filters, state, scope, pinned, slot: one.slot ?? null })
  }
  return at
}

/**
 * The pages that glide: seen on the kehikko left (`seen`), shown on the one arriving (`framings`, as
 * they are now), and in the same project on both, as when the switch began (`was`).
 *
 * A switch of SPACE glides too. The person's words: "why does switching space re-render the whole space
 * when many modules are the same and only move?" A module on the kehikot of two spaces is one page
 * (`canvas/Frames.tsx` keys it by module, never by space), so it is the same document whichever space it
 * shows: it moves to its place and is told the new space as it is released, and shows what it showed
 * until its answer to that is drawn. Only another project is another set of pages for the person, and
 * crosses as it did. A slot not known on either side (`null`) is the project's alone.
 */
export function gliders(seen: ReadonlyMap<string, Rect> | null, was: Snapshot | null, framings: readonly Framing[]): Set<string> {
  const ids = new Set<string>()
  if (!seen || !was) return ids
  for (const one of framings) {
    const id = one.module.id
    if (!one.shown || !seen.has(id) || !was.has(id)) continue
    if (projectOfSlot(one.slot ?? null) !== projectOfSlot(was.get(id)!.slot)) continue
    ids.add(id)
  }
  return ids
}

/** The project part of an instance slot (`project|space`, `shared/instances.ts`); `null` for none. */
export function projectOfSlot(slot: string | null): string | null {
  if (slot === null) return null
  const bar = slot.indexOf('|')
  return bar < 0 ? slot : slot.slice(0, bar)
}

/** How a glide runs, for the pages and the chrome: its length, and whether things move (not under reduced motion). */
export interface Glide {
  ms: number
  moves: boolean
  /**
   * When the glide began, on the document timeline (`timelineNow`): as `arriving` began, never after it.
   * Every animation of the glide is started at it (`startTime`), so they land `ms` after it, as the switch is shown.
   *
   * Left to start themselves, they landed late. Chromium starts an animation's clock on the first frame it is drawn,
   * and the frame that draws the kehikko arriving can be long: in CI (`drives (switch-frames)`) the switch was shown
   * with the glide's animations 100 ms into their 180, and the page that moves across the canvas was drawn 10 to 85 px
   * from its container (`dev/switch-frames.drive.mjs` logs each such frame). Started at the switch's own clock, a long
   * frame is a frame the glide skips, never time it adds.
   */
  startsAt: number
}

/** How long a part of a glide that begins at `now` may take: what is left of the glide, and at least a frame. */
export function glideLeft(glide: Pick<Glide, 'startsAt' | 'ms'>, now: number, frame = 16): number {
  return Math.max(frame, Math.round(glide.startsAt + glide.ms - now))
}

/**
 * Now on the document timeline, which an animation's `startTime` is on: the time of the frame being made (in a frame's
 * callback, that frame's), at or before `performance.now()`.
 */
export function timelineNow(): number {
  const time = typeof document === 'undefined' ? null : document.timeline?.currentTime
  return typeof time === 'number' ? time : performance.now()
}

/**
 * An animation of the glide, started at `at` on the document timeline rather than whenever its first frame is drawn.
 * Where a browser will not take a start time, it runs as made.
 */
export function startedAt<T extends { startTime: number | null | CSSNumberish }>(animation: T, at: number): T {
  try {
    animation.startTime = at
  } catch {}
  return animation
}

/** The curve of a glide: quick to leave, gentle to land. */
export const GLIDE_EASING = 'cubic-bezier(0.2, 0, 0, 1)'

/** How much bigger `to` is than `from`, per axis: 1 where either has no size. */
function scaleOf(from: Rect, to: Rect): [number, number] {
  const ratio = (a: number, b: number) => (a > 0 && b > 0 ? round(a / b) : 1)
  return [ratio(from.width, to.width), ratio(from.height, to.height)]
}

const round = (n: number) => Math.round(n * 10000) / 10000

/**
 * A page's box, from where it was to where it is, as a FLIP on the compositor: the box is already at
 * its new place and size (`boxStyle`, `host/frameBox.ts`, written by React), and is drawn from where it
 * was by a transform alone — a translate and a scale about its top left corner — back to none.
 *
 * Never its `width` and `height`: animated, those laid the canvas out and painted it on every frame of
 * the glide, and resized the module's page on every frame, which reflowed it each time
 * (`dev/space-switch.drive.mjs`, Chromium: layout 12 → 24 ms and paint 18 → 46 ms a switch once a
 * switch of space glided). Scaled, the page is resized once, to where it goes, and stretched on its
 * way there for the glide's 180 ms.
 */
export function boxKeyframes(from: Rect, to: Rect): Keyframe[] {
  const [sx, sy] = scaleOf(from, to)
  return [
    { transform: `translate(${from.x}px, ${from.y}px) scale(${sx}, ${sy})`, transformOrigin: '0 0' },
    { transform: `translate(${to.x}px, ${to.y}px) scale(1, 1)`, transformOrigin: '0 0' },
  ]
}

/**
 * A container's chrome in the still copy, from where it was seen to where its incoming container is,
 * both read on screen: on the compositor too, by a transform that keeps the copied grid item's own
 * (`base`, its `translate(x, y)` as react-grid-layout wrote it) and puts a translate before it and a
 * scale after it, about its top left corner — so the copy moves by the difference and takes the new
 * size without being laid out again.
 */
export function chromeKeyframes(from: Rect, to: Rect, base = ''): Keyframe[] {
  const [sx, sy] = scaleOf(to, from)
  const own = base.trim() === '' || base.trim() === 'none' ? '' : ` ${base.trim()}`
  return [
    { transform: `translate(0px, 0px)${own} scale(1, 1)`, transformOrigin: '0 0' },
    { transform: `translate(${round(to.x - from.x)}px, ${round(to.y - from.y)}px)${own} scale(${sx}, ${sy})`, transformOrigin: '0 0' },
  ]
}

/** A fade, in or out. */
export function fadeKeyframes(into: boolean): Keyframe[] {
  return into ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }]
}

/** Whether two boxes differ by a pixel or more. */
export function moved(a: Rect, b: Rect): boolean {
  return Math.abs(a.x - b.x) >= 1 || Math.abs(a.y - b.y) >= 1 || Math.abs(a.width - b.width) >= 1 || Math.abs(a.height - b.height) >= 1
}
