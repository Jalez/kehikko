import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

import { onMac } from '@/host/openSettings.ts'
import { heldOrder, reelChord, REEL_CHORD, reelMode, reelOf, reelSaid, slideOf, steppedTo } from '@/host/kehikkoReel.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { Canvases, useKehikkoOrder } from './Canvases.tsx'
import { IconButton } from './IconButton.tsx'
import { useWidthOf } from './PlaceNav.tsx'

/**
 * The app's footer: one slim row, the kehikko reel in its middle. The kehikko switcher used to sit in the header,
 * right after the project and space crumbs, where it read as one more of them. The person: "people might confuse it
 * with those. would it be better if it was at the app footer instead?"
 *
 * The reel (`host/kehikkoReel.ts` holds every rule): ‹, the previous kehikko smaller and dimmed, the open one (the
 * kehikko menu, `Canvases`, with its gear, new and the rest), the next one smaller and dimmed, ›. A press on a
 * neighbour or an arrow switches to it, and so do Alt+Shift+[ and Alt+Shift+]. It wraps at the ends. Under 300
 * pixels only the open one and the arrows (`reelMode`). A switch slides the names in from the side it came from;
 * with reduced motion they only fade.
 *
 * This draws and switches, nothing more: which pages stay mounted across a switch is the frames layer's.
 */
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
  const width = useWidthOf(strip)
  const mode = reelMode(width)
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
  const reel = reelOf(order, open?.id ?? null)
  const go = (by: -1 | 1) => {
    const to = steppedTo(order, open?.id ?? null, by)
    if (to) onOpen(to.id)
  }
  const goRef = useRef(go)
  goRef.current = go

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

  /* The slide, played on the track itself (nothing remounts, so the menu's button keeps the keyboard): from the side
     the switch came from; with reduced motion, a fade and no movement. */
  const track = useRef<HTMLDivElement>(null)
  const was = useRef<number | null>(open?.id ?? null)
  const [moved, setMoved] = useState<'left' | 'right' | null>(null)
  useEffect(() => {
    const to = open?.id ?? null
    const way = slideOf(kept.ids, was.current, to)
    was.current = to
    if (!way) return
    setMoved(way)
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    const from = still ? { opacity: 0.4 } : { opacity: 0.4, transform: `translateX(${way === 'right' ? 24 : -24}px)` }
    track.current?.animate?.([from, { opacity: 1, transform: 'translateX(0)' }], { duration: still ? 120 : 180, easing: 'ease-out' })
  }, [open?.id, kept.ids])

  const said = useId()
  const mac = onMac()
  const previousName = reel.previous?.name ?? reel.next?.name ?? null
  const previousLabel = previousName ? reelSaid.previous(previousName) : reelSaid.none
  const nextLabel = reel.next ? reelSaid.next(reel.next.name) : reelSaid.none
  const side = (one: Canvas, label: string, where: 'previous' | 'next') => (
    /* For the pointer: the arrow beside it does the same and carries the name, so this one is not a second stop for the keyboard. */
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      title={label}
      data-kehikko-reel-side={where}
      data-kehikko-id={one.id}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onOpen(one.id)}
      className="text-muted-foreground hover:text-foreground min-w-0 max-w-32 shrink-[3] truncate rounded-sm px-1 text-[11px] opacity-60 outline-none hover:opacity-100"
    >
      {one.name}
    </button>
  )

  return (
    <footer ref={strip} data-testid="app-footer" className="app-edge bg-background flex h-7 shrink-0 items-center justify-center px-2 max-[300px]:px-1">
      <div role="group" aria-label="Kehikot" data-kehikko-reel="" data-mode={mode} className="flex min-w-0 max-w-full items-center gap-0.5">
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
        <div ref={track} data-kehikko-reel-track="" data-slide={moved ?? undefined} className="flex min-w-0 items-center gap-1">
          {mode === 'full' && reel.previous ? side(reel.previous, previousLabel, 'previous') : null}
          <Canvases
            canvases={canvases}
            open={open}
            onOpen={onOpen}
            onCreate={onCreate}
            onDelete={onDelete}
            onMenu={(shown) => {
              setMenuOpen(shown)
              if (!shown) setRetake((n) => n + 1)
            }}
            describedBy={said}
          />
          {mode === 'full' && reel.next ? side(reel.next, nextLabel, 'next') : null}
        </div>
        <IconButton
          label={nextLabel}
          shortcut={mac ? REEL_CHORD.nextMac : REEL_CHORD.next}
          side="top"
          disabled={!reel.next}
          data-kehikko-reel-step="next"
          className="size-6 shrink-0"
          onClick={() => go(1)}
        >
          <ChevronRight className="size-3.5" />
        </IconButton>
      </div>
      {/* Which kehikko this is, for the menu's button; and the change, said once when it happens. */}
      <span id={said} className="sr-only">
        {open ? reelSaid.current(open.name) : 'No kehikko'}
      </span>
      <span aria-live="polite" className="sr-only" data-kehikko-reel-live="">
        {moved && open ? reelSaid.moved(open.name) : ''}
      </span>
    </footer>
  )
}
