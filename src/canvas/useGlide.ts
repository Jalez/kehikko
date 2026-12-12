import { useLayoutEffect, useRef, type RefObject } from 'react'

import type { Rect } from '@/host/framing.ts'
import { boxKeyframes, chromeKeyframes, fadeKeyframes, GLIDE_EASING, moved, type Glide } from '@/host/glide.ts'
import { LEFT_MODULE } from '@/host/switching.ts'

/*
 * The two halves of a glide that touch the page (`host/glide.ts` has the rule): the containers' chrome,
 * driven once as the glide starts, and each page's box, as it is released to its new place.
 */

/**
 * As a glide starts: each container on both kehikot is taken out of the still copy and its incoming
 * chrome moves from where the copy had it to its own place; one only on the kehikko arriving fades in.
 * What stays in the copy — the containers not on the kehikko arriving — fades out with it.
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
      const item = itemOf(container) as HTMLElement
      const was = left.get(container.dataset.module ?? '')
      if (!canAnimate(item)) continue
      if (!was) {
        item.animate(fadeKeyframes(true), { duration: ms, easing: 'ease-out' })
        continue
      }
      const from = drawnAt(was)
      const to = drawnAt(item)
      was.remove()
      if (moves && moved(from, to)) item.animate(chromeKeyframes(from, to), { duration: ms, easing: GLIDE_EASING })
    }
  }, [on, ms, moves, incoming, outgoing])
}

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
      /* Moved again while it glides (the release, then the measure after it): on from where it is drawn now. */
      const from = (running.current?.playState === 'running' ? drawnBox(at) : null) ?? was.box
      running.current?.cancel()
      running.current = at.animate(boxKeyframes(from, box), { duration: glide.ms, easing: GLIDE_EASING })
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

/** A page box's place as drawn mid-animation: its computed `translate(x, y)` and size. */
function drawnBox(element: HTMLElement): Rect | null {
  const style = getComputedStyle(element)
  const matrix = /^matrix\(([^)]+)\)$/.exec(style.transform)
  const parts = matrix?.[1]?.split(',').map(Number)
  const width = parseFloat(style.width)
  const height = parseFloat(style.height)
  if (!parts || parts.length !== 6 || parts.some(Number.isNaN) || Number.isNaN(width) || Number.isNaN(height)) return null
  return { x: parts[4]!, y: parts[5]!, width, height }
}
