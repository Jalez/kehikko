import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'

import { verticalTarget } from '@/host/footerSections.ts'
import { FooterRows } from './FooterRows.tsx'
import { useFooterOrder } from './useFooterOrder.ts'
import { onMac } from '@/host/openSettings.ts'
import { reelChord, REEL_CHORD, reelSaid, steppedTo } from '@/host/kehikkoReel.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { KehikkoMenu } from './Canvases.tsx'
import { IconButton } from './IconButton.tsx'
import { useFooterGesture } from './useFooterGesture.ts'

function itemColors(current: boolean, menuOpen: boolean) {
  if (current) return 'bg-primary text-primary-foreground'
  if (menuOpen) return 'bg-muted text-foreground'
  return 'text-muted-foreground hover:bg-muted hover:text-foreground'
}

export function KehikkoFooter({
  canvases,
  open,
  onOpen,
  onCreate,
  onDelete,
}: {
  canvases: readonly Canvas[]
  open: Canvas | null
  onOpen(id: number): void
  onCreate(): void
  onDelete(id: number): void
}) {
  const strip = useRef<HTMLElement>(null)
  const [menuId, setMenuId] = useState<number | null>(null)
  const menuOpen = canvases.some((one) => one.id === menuId)
  const { rows, order, state, keyboard, drag, suppress, message } = useFooterOrder(canvases, menuOpen)
  const grouped = rows.length > 0
  // React may still be rendering the previous transition when another step arrives.
  const cursor = useRef(open?.id ?? null)
  const choose = (id: number) => {
    cursor.current = id
    onOpen(id)
  }
  const go = (by: -1 | 1) => {
    const to = steppedTo(order, cursor.current, by)
    if (to) choose(to.id)
  }
  const goRef = useRef(go)
  const track = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    goRef.current = go
  })
  useFooterGesture(strip, goRef, !menuOpen && order.length > 1)
  useReveal(track, open?.id, order.map(item => item.id).join(','), state)
  useLayoutEffect(() => {
    cursor.current = open?.id ?? null
  }, [open?.id])


  /* Alt+Shift+[ and Alt+Shift+]; not from a field of the host page, where the keys are its own. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const by = reelChord(event)
      const target = event.target
      if (by === null || (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))) return
      event.preventDefault()
      goRef.current(by)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const said = useId()
  const mac = onMac()
  const previousName = steppedTo(order, open?.id ?? null, -1)?.name
  const next = steppedTo(order, open?.id ?? null, 1)
  const previousLabel = previousName ? reelSaid.previous(previousName) : reelSaid.none
  const nextLabel = next ? reelSaid.next(next.name) : reelSaid.none

  return (
    <footer ref={strip} data-testid="app-footer" className={`app-edge bg-background flex shrink-0 items-center justify-center px-2 max-[300px]:px-1 ${grouped ? 'touch-auto' : 'touch-pinch-zoom touch-pan-y h-7'}`}>
      <div role="group" aria-label="Kehikot" data-kehikko-reel="" className="flex min-w-0 max-w-full items-center gap-0.5">
        <IconButton
          label={previousLabel}
          shortcut={mac ? REEL_CHORD.previousMac : REEL_CHORD.previous}
          side="top"
          disabled={!previousName}
          data-kehikko-reel-step="previous"
          className="size-6 shrink-0"
          onClick={() => go(-1)}
        >
          <ChevronLeft className="size-3.5" />
        </IconButton>
        <div
          ref={track}
          data-kehikko-reel-track=""
          className={grouped
            ? 'flex max-h-[max(1.75rem,min(25vh,7rem))] min-w-0 flex-col overflow-y-auto overscroll-contain'
            : 'flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]'}
          onKeyDown={(event) => {
            if (!event.currentTarget.contains(event.target as Node)) return
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            switch (event.key) {
              case 'ArrowUp':
              case 'ArrowDown': {
                if (!grouped) return
                const id = verticalTarget(rows, cursor.current, event.key === 'ArrowUp' ? -1 : 1)
                if (id !== undefined) choose(id)
                break
              }
              case 'ArrowLeft': go(-1); break
              case 'ArrowRight': go(1); break
              case 'Home': choose(order[0]!.id); break
              case 'End': choose(order[order.length - 1]!.id); break
              default: return
            }
            event.preventDefault()
          }}
        >
          <FooterRows rows={rows}>
          {order.map((one, index) => {
            const current = one.id === open?.id
            return (
              <div key={one.id} data-kehikko-item={one.id}
                className={`group/kehikko flex min-w-0 max-w-full shrink-0 items-center rounded-md ${itemColors(current, menuId === one.id)}`}>
                <button
                  aria-describedby={current ? said : undefined}
                  type="button"
                  title={one.name}
                  data-kehikko-id={one.id}
                  data-kehikko-current-name={current ? '' : undefined}
                  aria-current={current || undefined}
                  tabIndex={current || (!open && index === 0) ? 0 : -1}
                  aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                  onKeyDown={event => keyboard(event, one)}
                  onPointerDown={event => drag(event, one)}
                  onClick={event => {
                    if (!event.detail || !suppress.current) choose(one.id)
                  }}
                  className="focus-visible:outline-ring h-6 min-w-0 max-w-52 truncate rounded-md pl-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
                >
                  {one.name}
                </button>
                <KehikkoMenu canvas={one} current={current} alone={canvases.length < 2}
                  shown={menuId === one.id} onDelete={onDelete}
                  onMenu={(shown) => {
                    setMenuId(shown ? one.id : null)
                  }} />
              </div>
            )
          })}
          </FooterRows>
        </div>
        <IconButton
          label={nextLabel}
          shortcut={mac ? REEL_CHORD.nextMac : REEL_CHORD.next}
          side="top"
          disabled={!next}
          data-kehikko-reel-step="next"
          className="size-6 shrink-0"
          onClick={() => go(1)}
        >
          <ChevronRight className="size-3.5" />
        </IconButton>
        <IconButton label="New kehikko" side="top" data-tour="new-kehikko" className="size-6 shrink-0" onClick={onCreate}>
          <Plus className="size-4" />
        </IconButton>
      </div>
      {/* Which kehikko this is, for the current button; and the change, said once when it happens. */}
      <span role="status" className="sr-only">{message}</span>
      <span id={said} className="sr-only">
        {open ? reelSaid.current(open.name) : 'No kehikko'}
      </span>
      <span aria-live="polite" className="sr-only" data-kehikko-reel-live="">
        {open ? reelSaid.moved(open.name) : ''}
      </span>
    </footer>
  )
}

/** Keep the caret with its name. Reordering after Escape must leave the trigger in view. */
function useReveal(track: RefObject<HTMLDivElement | null>, openId: number | undefined, ids: string, sections: object) {
  const previous = useRef(openId)
  useLayoutEffect(() => {
    const switched = previous.current !== openId
    previous.current = openId
    const row = track.current
    const active = row?.querySelector<HTMLButtonElement>('[aria-current="true"]')
    if (!row || !active) return
    const reveal = () => {
      const focused = document.activeElement
      const item = focused && row.contains(focused) && focused.hasAttribute('data-kehikko-menu') ? focused : active
      item.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    if (row.contains(document.activeElement) && (switched || !document.activeElement?.hasAttribute('data-kehikko-menu'))) active.focus({ preventScroll: true })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    observer.observe(active)
    return () => observer.disconnect()
  }, [openId, ids, sections])
}
