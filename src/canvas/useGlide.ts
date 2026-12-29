import { useLayoutEffect, useRef, type RefObject } from 'react'

import type { Rect } from '@/host/framing.ts'
import { boxKeyframes, chromeKeyframes, fadeKeyframes, GLIDE_EASING, moved, startedAt, type Glide } from '@/host/glide.ts'
import { LEFT_MODULE } from '@/host/switching.ts'

/*
 * The two halves of a glide that touch the page (`host/glide.ts` has the rule): the containers' chrome,
 * driven once as the glide starts, and each page's box, as it is released to its new place.
 */

/**
 * As a glide starts, the chrome: each container on both kehikot is drawn by its still copy, which moves
 * from its old place to the new one and stays there until the copy is cleared as the switch is shown,
 * while the incoming container is held invisible under it for the glide. The incoming grid itself is
 * never moved, so every measurement of where a container's body is (`useRects`, which places the pages)
 * reads where it IS, not a frame of an animation. A container only on the kehikko arriving fades in; one
 * only on the kehikko left fades out in the copy. Under reduced motion nothing moves: the copy of a
 * container on both is taken away and the incoming one is drawn at once.
 */
export function useGlideChrome(glide: Glide | null, incoming: RefObject<HTMLElement | null>, outgoing: RefObject<HTMLElement | null>): void {
  const on = glide !== null
  const ms = glide?.ms ?? 0
  const moves = glide?.moves ?? false
  const startsAt = glide?.startsAt ?? 0
  useLayoutEffect(() => {
    if (!on) return
    /* Every part of it on the switch's clock (`Glide.startsAt`), never from whenever its first frame is drawn; drawn
       at its first keyframe until then (`backwards`, `both`). */
    const animations: Animation[] = []
    const animate = (element: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) =>
      animations.push(startedAt(element.animate(keyframes, options), startsAt))
    const grid = incoming.current
    const copy = outgoing.current
    if (!grid || !copy) return
    const left = new Map<string, Element>()
    for (const one of copy.querySelectorAll(`[${LEFT_MODULE}]`)) left.set(one.getAttribute(LEFT_MODULE)!, itemOf(one))
    /* Batch geometry reads before removing copies or starting animations. */
    const pairs = Array.from(grid.querySelectorAll<HTMLElement>('[data-module]'), (container) => {
      const id = container.dataset.module ?? ''
      const item = itemOf(container)
      const was = left.get(id)
      left.delete(id)
      const bounds = moves && was ? { from: drawnAt(was), to: drawnAt(item) } : null
      return { item, was, bounds }
    })
    for (const { item, was, bounds } of pairs) {
      if (!canAnimate(item)) continue
      if (!was) {
        animate(item, fadeKeyframes(true), { duration: ms, fill: 'backwards' })
        continue
      }
      if (!bounds || !moved(bounds.from, bounds.to) || !canAnimate(was)) {
        was.remove()
        continue
      }
      animate(was, chromeKeyframes(bounds.from, bounds.to, was.style.transform), { duration: ms, easing: GLIDE_EASING, fill: 'both' })
      /* Under the copy for the glide, and a frame less: the two overlap for a frame at the end rather than leave one with neither. */
      animate(item, HIDDEN, { duration: Math.max(0, ms - FRAME_MS), fill: 'backwards' })
    }
    /* Not on the kehikko arriving: faded out where it was, and kept faded until the copy is cleared. */
    for (const gone of left.values()) if (canAnimate(gone)) animate(gone, fadeKeyframes(false), { duration: ms, fill: 'both' })
    return () => {
      for (const animation of animations) animation.cancel()
    }
  }, [on, ms, moves, startsAt, incoming, outgoing])
}

const HIDDEN: Keyframe[] = [{ opacity: 0 }, { opacity: 0 }]
const FRAME_MS = 16

/**
 * A page's box in a glide: from where it was to where it is when both are seen, faded out when it stops
 * being seen and in when it starts, on the switch's clock (`Glide.startsAt`), so it lands as the switch is
 * shown. Outside a glide it does nothing, and a page is put where it goes.
 */
export function useBoxGlide(element: RefObject<HTMLElement | null>, box: Rect, seen: boolean, glide: Glide | null): void {
  const last = useRef<{ box: Rect; seen: boolean } | null>(null)
  const running = useRef<Animation | null>(null)
  /* A reversal starts preparing immediately. Retire this switch's transforms
     and opacity before its successor paints, even if the box did not change. */
  useLayoutEffect(() => () => {
    running.current?.cancel()
    running.current = null
  }, [glide])
  useLayoutEffect(() => {
    const was = last.current
    last.current = { box, seen }
    const at = element.current
    if (!glide || !at || !canAnimate(at)) return
    if (was?.seen && seen && glide.moves && moved(was.box, box)) {
      /* Moved again while it glides (the release, then the measure after it): on from where it is drawn now, and
         landing when the glide does — never later. A second full glide outlasted the switch's `arriving`, and a
         page still crossing its neighbours once the switch was shown took their pointer. */
      const going = running.current?.playState === 'running' ? running.current : null
      const from = (going ? drawnBox(at) : null) ?? was.box
      running.current?.cancel()
      /* On the switch's clock (`Glide.startsAt`): begun with it, or — taking over — now, for what is left of it. */
      const begins = going ? performance.now() : glide.startsAt
      running.current = startedAt(at.animate(boxKeyframes(from, box), { duration: Math.max(FRAME_MS, glide.startsAt + glide.ms - begins), easing: going ? 'ease-out' : GLIDE_EASING, fill: 'backwards' }), begins)
    } else if ((was?.seen ?? false) !== seen) {
      running.current?.cancel()
      running.current = startedAt(at.animate(fadeKeyframes(seen), { duration: glide.ms, fill: 'backwards' }), glide.startsAt)
    }
  }, [element, box.x, box.y, box.width, box.height, seen, glide]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The grid's own item a container is drawn in, which is what the grid places. */
function itemOf(element: Element): Element {
  return element.closest('.react-grid-item') ?? element
}

function canAnimate(element: Element): element is HTMLElement {
  return typeof (element as HTMLElement).animate === 'function'
}

function drawnAt(element: Element): Rect {
  const box = element.getBoundingClientRect()
  return { x: box.left, y: box.top, width: box.width, height: box.height }
}

/** A page box's place as drawn mid-animation: its computed `matrix(sx, 0, 0, sy, x, y)` over its size. */
function drawnBox(element: HTMLElement): Rect | null {
  const style = getComputedStyle(element)
  const matrix = /^matrix\(([^)]+)\)$/.exec(style.transform)
  const parts = matrix?.[1]?.split(',').map(Number)
  const width = parseFloat(style.width)
  const height = parseFloat(style.height)
  if (!parts || parts.length !== 6 || parts.some(Number.isNaN) || Number.isNaN(width) || Number.isNaN(height)) return null
  return { x: parts[4]!, y: parts[5]!, width: width * parts[0]!, height: height * parts[3]! }
}
