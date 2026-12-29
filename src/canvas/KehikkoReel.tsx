import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

import { onMac } from '@/host/openSettings.ts'
import { heldOrder, reelChord, REEL_CHORD, reelSaid, steppedTo } from '@/host/kehikkoReel.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { Canvases, useKehikkoOrder } from './Canvases.tsx'
import { IconButton } from './IconButton.tsx'
import { useFooterGesture } from './useFooterGesture.ts'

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
  const { listed, sort } = useKehikkoOrder(canvases)
  const [held, setHeld] = useState<{ sort: string; ids: readonly number[] } | null>(null)
  const [retake, setRetake] = useState(0)
  /* While the menu is open the reel is held as it is, whatever changes (a new kehikko, the sort, a visit read again):
     the names beside the menu never move under it (`menu-no-layout-shift`, docs/ui-rules.md). It is taken again as the
     menu closes. */
  const [menuOpen, setMenuOpen] = useState(false)
  const ids = listed.map((one) => one.id)
  const kept = menuOpen && held ? held : heldOrder(held, sort, ids, false)
  useEffect(() => {
    if (kept !== held) setHeld(kept)
  }, [kept, held])
  useEffect(() => {
    if (retake) setHeld(heldOrder(null, sort, listed.map((one) => one.id), true))
    // Only when the menu closes: a visit alone never reorders the reel, and the reel never moves behind the open menu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retake])
  const byId = new Map(canvases.map((one) => [one.id, one]))
  const order = kept.ids.map((id) => byId.get(id)).filter((one): one is Canvas => one !== undefined)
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
  useLayoutEffect(() => {
    cursor.current = open?.id ?? null
    const row = track.current
    const active = row?.querySelector<HTMLButtonElement>('[aria-current="true"]')
    if (!row || !active) return
    const reveal = () => active.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (row.contains(document.activeElement)) active.focus({ preventScroll: true })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    observer.observe(active)
    return () => observer.disconnect()
  }, [open?.id, kept.ids])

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
    <footer ref={strip} data-testid="app-footer" className="touch-pan-y touch-pinch-zoom app-edge bg-background flex h-7 shrink-0 items-center justify-center px-2 max-[300px]:px-1">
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
          className="flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            switch (event.key) {
              case 'ArrowLeft': go(-1); break
              case 'ArrowRight': go(1); break
              case 'Home': choose(order[0]!.id); break
              case 'End': choose(order[order.length - 1]!.id); break
              default: return
            }
            event.preventDefault()
          }}
        >
          {order.map((one, index) => {
            const current = one.id === open?.id
            return (
              <button
                key={one.id}
                type="button"
                title={one.name}
                data-kehikko-id={one.id}
                data-kehikko-current-name={current ? '' : undefined}
                aria-current={current || undefined}
                tabIndex={current || (!open && index === 0) ? 0 : -1}
                onClick={() => choose(one.id)}
                className="text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground focus-visible:outline-ring h-6 max-w-[min(13rem,100%)] shrink-0 truncate rounded-md px-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
              >
                {one.name}
              </button>
            )
          })}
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
        <Canvases
          canvases={canvases}
          open={open}
          onOpen={choose}
          onCreate={onCreate}
          onDelete={onDelete}
          onMenu={(shown) => {
            setMenuOpen(shown)
            if (!shown) setRetake((n) => n + 1)
          }}
          describedBy={said}
        />
      </div>
      {/* Which kehikko this is, for the menu's button; and the change, said once when it happens. */}
      <span id={said} className="sr-only">
        {open ? reelSaid.current(open.name) : 'No kehikko'}
      </span>
      <span aria-live="polite" className="sr-only" data-kehikko-reel-live="">
        {open ? reelSaid.moved(open.name) : ''}
      </span>
    </footer>
  )
}
