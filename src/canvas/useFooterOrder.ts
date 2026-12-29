import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { footerRows, itemKey, manualOrder, positionItem } from '@/host/footerSections.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { useFooterSections } from './useFooterSections.ts'
import { useKehikkoOrder } from './Canvases.tsx'

export function useFooterOrder(canvases: readonly Canvas[], menuOpen: boolean) {
  const { listed } = useKehikkoOrder(canvases)
  const { state, save } = useFooterSections(canvases[0]?.project ?? null)
  // Freeze the visible set behind a menu. Newly created entries appear on close.
  const held = useRef(listed)
  useLayoutEffect(() => {
    if (!menuOpen) held.current = listed
  }, [menuOpen, listed])
  const seed = menuOpen ? held.current.filter(item => listed.some(one => one.id === item.id)) : listed
  const items = manualOrder(state, seed)
  const rows = footerRows(state, items)
  const order = rows.length ? rows.flatMap(row => row.items) : items
  const [message, announce] = useState('')
  const keys = items.map(itemKey)
  useEffect(() => {
    if (menuOpen || !keys.length) return
    if (state.order?.length === keys.length && keys.every((key, index) => state.order?.[index] === key)) return
    if (!save({ ...state, order: keys })) announce('Could not save footer order on this device.')
  }, [menuOpen, keys, state, save])

  function move(source: Canvas, target: Canvas, after: boolean) {
    const next = positionItem(state, items, source, target, after)
    if (!save(next)) return announce('Could not save footer order on this device.')
    announce(source.name + (after ? ' moved after ' : ' moved before ') + target.name)
  }

  function keyboard(event: KeyboardEvent, item: Canvas) {
    if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return
    const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!by) return
    event.preventDefault()
    const target = order[order.indexOf(item) + by]
    if (target) move(item, target, by > 0)
  }

  const suppress = useRef(false)
  const drag = useFooterDrag(order, move, suppress, state)
  return { rows, order, state, message, keyboard, drag, suppress }
}

type Spot = { target: Canvas; after: boolean }

function locate(track: HTMLElement, x: number, y: number, order: Canvas[], scroll: boolean): Spot | undefined {
  const bounds = track.getBoundingClientRect()
  if (y < bounds.top || y > bounds.bottom || x < bounds.left || x > bounds.right) return
  const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-footer-scroll-row]') ?? track
  const rect = row.getBoundingClientRect()
  if (scroll && track.scrollHeight > track.clientHeight) track.scrollTop += edge(y, bounds.top, bounds.bottom)
  if (scroll) row.scrollLeft += edge(x, rect.left, rect.right)
  let last: Spot | undefined
  for (const node of row.querySelectorAll<HTMLElement>('[data-kehikko-item]')) {
    const box = node.getBoundingClientRect()
    if (y < box.top - 2 || y > box.bottom + 2) continue
    const target = order.find(item => item.id === Number(node.dataset.kehikkoItem))
    if (!target) continue
    if (x < box.left + box.width / 2) return { target, after: false }
    last = { target, after: true }
  }
  return last
}

function edge(at: number, start: number, end: number) {
  const width = Math.min(24, (end - start) / 4)
  return at < start + width ? -7 : at > end - width ? 7 : 0
}

function useFooterDrag(order: Canvas[], move: (from: Canvas, to: Canvas, after: boolean) => void, suppress: { current: boolean }, state: object) {
  const cleanup = useRef<() => void>(() => {})
  const ids = order.map(item => item.id).join(',')
  useLayoutEffect(() => () => cleanup.current(), [ids, state])
  return (event: PointerEvent<HTMLButtonElement>, source: Canvas) => {
    cleanup.current()
    suppress.current = false
    if (event.pointerType === 'touch' || event.button !== 0 || order.length < 2) return
    const button = event.currentTarget
    const track = button.closest<HTMLElement>('[data-kehikko-reel-track]')!
    let x = event.clientX
    let y = event.clientY
    let frame = 0
    let marker: HTMLElement | null = null
    function paint() {
      const spot = locate(track, x, y, order, true)
      marker?.removeAttribute('data-insert')
      if (spot && spot.target !== source) {
        marker = track.querySelector<HTMLElement>('[data-kehikko-item="' + spot.target.id + '"]')
        marker?.setAttribute('data-insert', spot.after ? 'after' : 'before')
      }
      frame = requestAnimationFrame(paint)
    }
    function motion(e: globalThis.PointerEvent) {
      x = e.clientX
      y = e.clientY
      if (frame || Math.hypot(x - event.clientX, y - event.clientY) < 5) return
      suppress.current = true
      button.style.opacity = '0.5'
      paint()
    }
    function stop() {
      cancelAnimationFrame(frame)
      marker?.removeAttribute('data-insert')
      button.style.opacity = ''
      button.removeEventListener('pointermove', motion)
      button.removeEventListener('pointerup', finish)
      button.removeEventListener('lostpointercapture', stop)
      window.removeEventListener('blur', stop)
      window.removeEventListener('keydown', escape)
      cleanup.current = () => {}
    }
    function escape(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') stop()
    }
    function finish(e: globalThis.PointerEvent) {
      const spot = frame && locate(track, e.clientX, e.clientY, order, false)
      stop()
      if (spot && spot.target !== source) move(source, spot.target, spot.after)
    }
    button.setPointerCapture(event.pointerId)
    button.addEventListener('pointermove', motion)
    button.addEventListener('pointerup', finish)
    button.addEventListener('lostpointercapture', stop)
    window.addEventListener('blur', stop)
    window.addEventListener('keydown', escape)
    cleanup.current = stop
  }
}
