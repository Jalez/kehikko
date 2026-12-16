import { useLayoutEffect, useRef, type RefObject } from 'react'

import type { Rect } from '@/host/framing.ts'
import { boxKeyframes, chromeKeyframes, fadeKeyframes, GLIDE_EASING, moved, type Glide } from '@/host/glide.ts'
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
  useLayoutEffect(() => {
    if (!on) return
    const grid = incoming.current
    const copy = outgoing.current
    if (!grid || !copy) return
    const left = new Map<string, Element>()
    for (const one of copy.querySelectorAll(`[${LEFT_MODULE}]`)) left.set(one.getAttribute(LEFT_MODULE)!, itemOf(one))
    for (const container of grid.querySelectorAll<HTMLElement>('[data-module]')) {
      const id = container.dataset.module ?? ''
      const item = itemOf(container)
      const was = left.get(id)
      left.delete(id)
      if (!canAnimate(item)) continue
      if (!was) {
        item.animate(fadeKeyframes(true), { duration: ms, easing: 'ease-out' })
        continue
      }
      const from = drawnAt(was)
      const to = drawnAt(item)
      if (!moves || !moved(from, to) || !canAnimate(was)) {
        was.remove()
        continue
      }
      was.animate(chromeKeyframes(from, to, (was as HTMLElement).style.transform), { duration: ms, easing: GLIDE_EASING, fill: 'forwards' })
      /* Under the copy for the glide, and a frame less: the two overlap for a frame at the end rather than leave one with neither. */
      item.animate(HIDDEN, { duration: Math.max(0, ms - FRAME_MS) })
    }
    /* Not on the kehikko arriving: faded out where it was, and kept faded until the copy is cleared. */
    for (const gone of left.values()) if (canAnimate(gone)) gone.animate(fadeKeyframes(false), { duration: ms, easing: 'ease-in', fill: 'forwards' })
  }, [on, ms, moves, incoming, outgoing])
}

const HIDDEN: Keyframe[] = [{ opacity: 0 }, { opacity: 0 }]
const FRAME_MS = 16

/**
 * A page's box in a glide: from where it was to where it is when both are seen, faded out when it stops
 * being seen and in when it starts. Outside a glide it does nothing, and a page is put where it goes.
 */
export function useBoxGlide(element: RefObject<HTMLElement | null>, box: Rect, seen: boolean, glide: Glide | null): void {
  const last = useRef<{ box: Rect; seen: boolean } | null>(null)
  const running = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    const was = last.current
    last.current = { box, seen }
    const at = element.current
    if (!glide || !was || !at || !canAnimate(at)) return
    if (was.seen && seen && glide.moves && moved(was.box, box)) {
      /* Moved again while it glides (the release, then the measure after it): on from where it is drawn now, and
         landing when the glide it took over would have — never later. A second full glide outlasted the switch's
         `arriving`, and a page still crossing its neighbours once the switch was shown took their pointer. */
      const going = running.current?.playState === 'running' ? running.current : null
      const from = (going ? drawnBox(at) : null) ?? was.box
      const left = going ? Math.max(FRAME_MS, glide.ms - Number(going.currentTime ?? 0)) : glide.ms
      running.current?.cancel()
      running.current = at.animate(boxKeyframes(from, box), { duration: left, easing: going ? 'ease-out' : GLIDE_EASING })
    } else if (was.seen !== seen) {
      running.current?.cancel()
      running.current = at.animate(fadeKeyframes(seen), { duration: glide.ms, easing: seen ? 'ease-out' : 'ease-in' })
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
