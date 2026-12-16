import { ArrowDown, ArrowUp, Pin, PinOff } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { endsGesture } from '@/host/gestures.ts'
import { movedBy, movedOnto, PIN_CHORD, PINNED_SAYS } from '@/shared/pinnedPlaces.ts'
import { Hint } from './Hint.tsx'
import { HIT_AREA } from './Menu.tsx'
import type { PinnedView } from './usePinnedPlaces.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The pinned places, right after the breadcrumb, and the Pin button beside
 * them (`src/shared/pinnedPlaces.ts` has every rule).
 *
 * The menu lists each pin by its label — project › epic › parts · kehikko —
 * newest first unless the person put them in another order (drag a row onto
 * another, or its arrows, or Alt+↑/↓). Picking one goes there as the person's
 * own pickers go; a pin whose project, kehikko, epic or parts are gone is
 * greyed with the reason, offers the nearest place that still stands ("Pin …
 * instead", one press), and can still be unpinned (its button, or the ⌫ / Del
 * key). Unpinning only takes the pin away: its words never say delete.
 *
 * With nothing pinned the menu is not drawn at all: only the Pin button shows.
 * On the strip it gives way first: "Pinned" and its count at 900 pixels and
 * wider, the pin alone under it. The Pin button is an icon at every width.
 */
export function PinnedMenu({ view }: { view: PinnedView }) {
  const [dragging, setDragging] = useState<number | null>(null)
  const ids = view.places.map((one) => one.id)
  const count = view.places.length
  const said = `${PINNED_SAYS.menu} — ${count}`

  /* A reorder drag ends however the hand lets go: released outside the menu or the window, the window left, Escape. */
  const held = dragging !== null
  useEffect(() => (held ? endsGesture(window, () => setDragging(null)) : undefined), [held])

  /* Nothing pinned: no menu, no trigger, only the Pin button beside it. */
  if (count === 0) return null

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        setDragging(null)
        if (open) view.onOpen()
      }}
    >
      <Hint label={said} align="start">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={said}
            data-testid="pinned-menu"
            data-tour="pinned"
            className="text-muted-foreground hover:text-foreground h-6 min-w-6 shrink-0 gap-1 px-1.5 text-xs max-[900px]:px-1"
          >
            <Pin className="size-3 shrink-0" />
            <span className="max-[900px]:hidden" data-testid="pinned-label">
              Pinned
            </span>
            <span className="tabular-nums text-[11px] max-[900px]:hidden" aria-hidden>
              {count}
            </span>
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="max-h-[60vh] w-80 overflow-auto" data-testid="pinned-list">
        <DropdownMenuLabel>{PINNED_SAYS.menu.toLowerCase()}</DropdownMenuLabel>
        {view.places.map((pin, i) => {
            const up = i > 0
            const down = i < count - 1
            const stale = pin.stale !== null
            return (
              <DropdownMenuItem
                key={pin.id}
                data-pinned={pin.id}
                data-stale={stale || undefined}
                aria-disabled={stale || undefined}
                draggable
                onDragStart={(event) => {
                  setDragging(pin.id)
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', String(pin.id))
                }}
                onDragOver={(event) => {
                  if (dragging === null || dragging === pin.id) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  if (dragging !== null && dragging !== pin.id) view.onOrder(movedOnto(ids, dragging, pin.id))
                  setDragging(null)
                }}
                onDragEnd={() => setDragging(null)}
                onSelect={(event) => {
                  /* A stale pin goes nowhere; the menu stays for its unpin. */
                  if (stale) {
                    event.preventDefault()
                    return
                  }

                  view.onGo(pin)
                }}
                onKeyDown={(event) => {
                  const moving = event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                  if (event.key !== 'Delete' && event.key !== 'Backspace' && !moving) return
                  event.preventDefault()
                  if (!moving) view.onUnpin(pin.id)
                  else if (event.key === 'ArrowUp' && up) view.onOrder(movedBy(ids, pin.id, -1))
                  else if (event.key === 'ArrowDown' && down) view.onOrder(movedBy(ids, pin.id, 1))
                }}
                className={`group/row items-start ${dragging === pin.id ? 'opacity-50' : ''}`}
              >
                <span className={`flex min-w-0 flex-1 flex-col ${stale ? 'text-muted-foreground' : ''}`}>
                  <span className="truncate" title={pin.label} data-testid="pinned-row-label">
                    {pin.label}
                  </span>
                  {pin.stale || pin.note ? (
                    <span className="text-muted-foreground text-[11px] leading-snug whitespace-normal" data-testid="pinned-row-why">
                      {pin.stale ?? pin.note}
                    </span>
                  ) : null}
                  {pin.stale && pin.instead ? (
                    <span
                      role="button"
                      tabIndex={-1}
                      data-testid="pinned-instead"
                      className="text-foreground mt-0.5 self-start text-[11px] underline underline-offset-2 whitespace-normal"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        view.onRepin(pin.id)
                      }}
                    >
                      {PINNED_SAYS.instead(pin.instead.label)}
                    </span>
                  ) : null}
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5 pt-0.5">
                  <span className="hidden items-center gap-1.5 group-hover/row:inline-flex group-focus/row:inline-flex">
                    <Tool label={PINNED_SAYS.upRow(pin.label)} shortcut="Alt+↑" off={!up} onPress={() => view.onOrder(movedBy(ids, pin.id, -1))}>
                      <ArrowUp className="size-3" />
                    </Tool>
                    <Tool label={PINNED_SAYS.downRow(pin.label)} shortcut="Alt+↓" off={!down} onPress={() => view.onOrder(movedBy(ids, pin.id, 1))}>
                      <ArrowDown className="size-3" />
                    </Tool>
                  </span>
                  <IconButton
                    look="bare"
                    label={PINNED_SAYS.unpinRow(pin.label)}
                    shortcut={PINNED_SAYS.unpinKey}
                    data-testid="pinned-unpin"
                    className={`text-muted-foreground hover:text-foreground relative ${HIT_AREA} shrink-0`}
                    onClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      view.onUnpin(pin.id)
                    }}
                  >
                    <PinOff className="size-3" />
                  </IconButton>
                </span>
              </DropdownMenuItem>
            )
          })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Pin the place on screen, or unpin it: filled while pinned. Alt+Shift+P does the same. */
export function PinButton({ view }: { view: PinnedView }) {
  const pinned = view.here !== null
  return (
    <IconButton
      label={pinned ? PINNED_SAYS.unpin : PINNED_SAYS.pin}
      about={view.canPin ? undefined : PINNED_SAYS.noPlace}
      shortcut={view.canPin ? PIN_CHORD.said : undefined}
      aria-pressed={pinned}
      aria-keyshortcuts={PIN_CHORD.aria}
      disabled={!view.canPin}
      data-testid="pin-here"
      data-tour="pin"
      className={pinned ? 'text-foreground size-6 shrink-0' : 'text-muted-foreground hover:text-foreground size-6 shrink-0'}
      onClick={view.onToggle}
    >
      <Pin className="size-3" fill={pinned ? 'currentColor' : 'none'} />
    </IconButton>
  )
}

/** One of a row's small presses: a span, the click stopped and the pointerdown not, as `RowPencil` in `Menu.tsx` says. */
function Tool({ label, shortcut, off, onPress, children }: { label: string; shortcut: string; off: boolean; onPress(): void; children: ReactNode }) {
  return (
    <IconButton asChild label={label} shortcut={shortcut}>
      <span
        role="button"
        tabIndex={-1}
        aria-disabled={off || undefined}
        className={`${off ? 'text-muted-foreground opacity-30' : 'text-muted-foreground hover:text-foreground'} relative shrink-0 ${HIT_AREA}`}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (!off) onPress()
        }}
      >
        {children}
      </span>
    </IconButton>
  )
}
