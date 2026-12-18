import { ArrowDown, ArrowUp, Pin, PinOff } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { SpaceNode } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { endsGesture } from '@/host/gestures.ts'
import { useVisits } from '@/host/pickerStore.ts'
import { spaceLives, type SpaceActivity, type SpaceLife } from '@/host/spaceRecency.ts'
import { movedBy, movedOnto, PIN_CHORD, PINNED_SAYS, spaceOf, type PinnedPlace } from '@/shared/pinnedPlaces.ts'
import { keyOf, type LevelRow } from '@/shared/spaces.ts'
import type { RowKehikko } from './KehikkoMark.tsx'
import { SpaceRow } from './SpaceRow.tsx'
import { Hint } from './Hint.tsx'
import { HIT_AREA } from './Menu.tsx'
import type { PinnedView } from './usePinnedPlaces.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The pinned places, right after the breadcrumb, and the Pin button beside
 * them (`src/shared/pinnedPlaces.ts` has every rule).
 *
 * Each pin is drawn by the space picker's own row (`SpaceRow`, `kind: 'menu'`), so a pin shows what its space's row
 * shows — its name, where it is, how it is (its dot and its words, for a pin in the open project), its kehikko in its
 * own border when it is the space's own, the eye when it is where you are — and a change to that row is a change here.
 * What only a pin has is passed in: its move up and down, its Unpin, and why it cannot be gone to.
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
export function PinnedMenu({ view, spaces = null }: { view: PinnedView; spaces?: PinnedSpaces | null }) {
  const [dragging, setDragging] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const ids = view.places.map((one) => one.id)
  const count = view.places.length
  const said = `${PINNED_SAYS.menu} — ${count}`
  const lives = usePinLives(open ? spaces : null)

  /* A reorder drag ends however the hand lets go: released outside the menu or the window, the window left, Escape. */
  const held = dragging !== null
  useEffect(() => (held ? endsGesture(window, () => setDragging(null)) : undefined), [held])

  /* Nothing pinned: no menu, no trigger, only the Pin button beside it. */
  if (count === 0) return null

  return (
    <DropdownMenu
      onOpenChange={(next) => {
        setDragging(null)
        setOpen(next)
        if (next) view.onOpen()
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
      <DropdownMenuContent align="start" className="max-h-[60vh] w-80 max-w-[calc(100vw-8px)] overflow-auto" data-testid="pinned-list">
        <DropdownMenuLabel>{PINNED_SAYS.menu.toLowerCase()}</DropdownMenuLabel>
        {view.places.map((pin, i) => {
          const up = i > 0
          const down = i < count - 1
          const stale = pin.stale !== null
          const { ids: path } = spaceOf(pin.target)
          const inOpen = lives !== null && pin.target.project === lives.project
          /* What the space row says of a space, said of the pin's: its name, where it is, how it is, its kehikko. */
          const row: LevelRow = pin.crumbs
            ? { ids: path, name: pin.crumbs.name, children: 0, above: pin.crumbs.above }
            : { ids: path, name: pin.label, children: 0, above: [] }
          return (
            <SpaceRow
              key={pin.id}
              kind="menu"
              row={row}
              current={view.here?.id === pin.id}
              life={inOpen ? lives.of.get(keyOf(path)) : undefined}
              now={lives?.now ?? 0}
              kehikko={pinKehikko(pin, view)}
              said={pin.label}
              dim={stale}
              tools={
                <>
                  <Tool label={PINNED_SAYS.upRow(pin.label)} shortcut="Alt+↑" off={!up} onPress={() => view.onOrder(movedBy(ids, pin.id, -1))}>
                    <ArrowUp className="size-3" />
                  </Tool>
                  <Tool label={PINNED_SAYS.downRow(pin.label)} shortcut="Alt+↓" off={!down} onPress={() => view.onOrder(movedBy(ids, pin.id, 1))}>
                    <ArrowDown className="size-3" />
                  </Tool>
                </>
              }
              end={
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
              }
              after={pin.stale || pin.note ? <PinWhy pin={pin} onRepin={() => view.onRepin(pin.id)} /> : null}
              onPick={(event) => {
                /* A stale pin goes nowhere; the menu stays for its unpin. */
                if (stale) {
                  event?.preventDefault()
                  return
                }
                view.onGo(pin)
              }}
              attrs={{
                'data-pinned': pin.id,
                'data-stale': stale || undefined,
                'aria-disabled': stale || undefined,
                style: dragging === pin.id ? { opacity: 0.5 } : undefined,
                draggable: true,
                onDragStart: (event) => {
                  setDragging(pin.id)
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', String(pin.id))
                },
                onDragOver: (event) => {
                  if (dragging === null || dragging === pin.id) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                },
                onDrop: (event) => {
                  event.preventDefault()
                  if (dragging !== null && dragging !== pin.id) view.onOrder(movedOnto(ids, dragging, pin.id))
                  setDragging(null)
                },
                onDragEnd: () => setDragging(null),
                onKeyDown: (event) => {
                  const moving = event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                  if (event.key !== 'Delete' && event.key !== 'Backspace' && !moving) return
                  event.preventDefault()
                  if (!moving) view.onUnpin(pin.id)
                  else if (event.key === 'ArrowUp' && up) view.onOrder(movedBy(ids, pin.id, -1))
                  else if (event.key === 'ArrowDown' && down) view.onOrder(movedBy(ids, pin.id, 1))
                },
              }}
            />
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** What the pinned rows read of the open project, to say of a pin in it what the space picker says of its space. */
export interface PinnedSpaces {
  project: number | null
  tree: readonly SpaceNode[]
  activity?: readonly SpaceActivity[]
}

/** How each space of the open project is (`spaceLives`, as the space picker reads it), read while the menu is open. */
function usePinLives(spaces: PinnedSpaces | null): { project: number; of: Map<string, SpaceLife>; now: number } | null {
  const visits = useVisits()
  /* The clock is read again each time the menu opens; the visits are the space picker's own. */
  const now = useMemo(() => Date.now(), [spaces !== null]) // eslint-disable-line react-hooks/exhaustive-deps
  const tree = spaces?.tree
  const project = spaces?.project ?? null
  const activity = spaces?.activity
  const of = useMemo(() => (tree && project !== null ? spaceLives(tree, project, visits, activity ?? [], now) : null), [tree, project, visits, activity, now])
  return of && project !== null ? { project, of, now } : null
}

/** A pin's kehikko as the row marks it: bordered when it is its space's own, marked again when it is on screen. */
export function pinKehikko(pin: PinnedPlace, view: Pick<PinnedView, 'spaceKehikko' | 'kehikkoHere'>): RowKehikko | null {
  const key = pin.target.kehikko
  if (key === null) return null
  const name = pin.crumbs?.kehikko ?? key
  return { name, own: view.spaceKehikko?.(pin) === key, current: view.kehikkoHere != null && view.kehikkoHere === key }
}

/** Under a pin's row: why it cannot be gone to, or what of it is gone, and the nearest place to pin instead. */
function PinWhy({ pin, onRepin }: { pin: PinnedPlace; onRepin(): void }) {
  return (
    <div className="flex flex-col pr-1 pb-1 pl-7">
      <span className="text-muted-foreground text-[11px] leading-snug whitespace-normal" data-testid="pinned-row-why">
        {pin.stale ?? pin.note}
      </span>
      {pin.stale && pin.instead ? (
        <span
          role="button"
          tabIndex={-1}
          data-testid="pinned-instead"
          className="text-foreground mt-0.5 cursor-pointer self-start text-[11px] underline underline-offset-2 whitespace-normal"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onRepin()
          }}
        >
          {PINNED_SAYS.instead(pin.instead.label)}
        </span>
      ) : null}
    </div>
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
