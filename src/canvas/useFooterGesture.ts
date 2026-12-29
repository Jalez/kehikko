import { useEffect, type RefObject } from 'react'

import { footerGesture } from '@/host/kehikkoReel.ts'

// Leave horizontal movement to a section that can scroll under the pointer.
function scrollingRow(event: Event) {
  const row = event.target instanceof Element && event.target.closest('[data-footer-scroll-row]')
  return row && row.scrollWidth > row.clientWidth
}

export function useFooterGesture(strip: RefObject<HTMLElement | null>, go: RefObject<(by: -1 | 1) => void>, enabled: boolean) {
  useEffect(() => {
    const footer = strip.current
    if (!footer || !enabled) return
    const push = footerGesture()
    const wheel = (event: WheelEvent) => {
      if (scrollingRow(event) || event.ctrlKey || event.metaKey || event.altKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.25) return
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? footer.clientWidth : 1
      const by = push(event.deltaX * unit, event.timeStamp)
      if (by) go.current(by)
    }
    let start: Touch | undefined
    const begin = (event: TouchEvent) => {
      start = !scrollingRow(event) && event.touches.length === 1 ? event.touches[0] : undefined
    }
    const move = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (!start || !touch || event.touches.length !== 1) return
      const dx = start.clientX - touch.clientX
      const dy = start.clientY - touch.clientY
      if (Math.abs(dy) > Math.max(8, Math.abs(dx))) start = undefined
      if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.25) return
      event.preventDefault()
      go.current(dx > 0 ? 1 : -1)
      start = touch
    }
    footer.addEventListener('wheel', wheel, { passive: false })
    footer.addEventListener('touchstart', begin)
    footer.addEventListener('touchmove', move, { passive: false })
    return () => {
      footer.removeEventListener('wheel', wheel)
      footer.removeEventListener('touchstart', begin)
      footer.removeEventListener('touchmove', move)
    }
  }, [strip, go, enabled])
}
