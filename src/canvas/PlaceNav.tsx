import { ArrowLeft, ArrowRight, MoreHorizontal, RotateCw } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { onMac } from '@/host/openSettings.ts'
import { historyChordSaid } from '@/host/placeHistory.ts'
import { navModeFor } from '@/host/placeCrumbs.ts'
import { IconButton } from './IconButton.tsx'

/** What the bar's Back, Forward and Reload need: the page's history (`usePlaceHistory`) and the kehikko's reload. */
export interface PlaceNavView {
  back(): void
  forward(): void
  canBack: boolean
  canForward: boolean
  /** "Reload this kehikko": every container's page on the open kehikko gets a new document; the app stays. */
  onReload(): void
  /** Whether there is a kehikko with containers to reload. */
  canReload: boolean
}

export const RELOAD_KEHIKKO_LABEL = 'Reload this kehikko'

/**
 * Back, Forward and "Reload this kehikko", first in the bar's place, before the breadcrumbs. Back and Forward are
 * the page's history (`host/placeHistory.ts`, ⌘[ and ⌘]); each is disabled at its end. Reload gives the pages on
 * the open kehikko new documents, as each container's own "Reload page" does, and nothing else: the app, the
 * other kehikot and Settings' "Reload page" stay as they are.
 *
 * At the narrowest bar (`navModeFor`) the three fold into one "⋯" menu, the same words and keys in it.
 */
export function PlaceNav({ view, width }: { view: PlaceNavView; width: number }) {
  const said = historyChordSaid(onMac())
  if (navModeFor(width) === 'menu') {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="Back, forward and reload" align="start" className="text-muted-foreground hover:text-foreground size-6 shrink-0" data-place-nav="menu">
            <MoreHorizontal className="size-3" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52 max-w-[calc(100vw-1rem)]">
          <DropdownMenuItem disabled={!view.canBack} onSelect={view.back} data-place-back="" className="text-xs">
            <ArrowLeft className="size-3" />
            Back
            <DropdownMenuShortcut>{said.back}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!view.canForward} onSelect={view.forward} data-place-forward="" className="text-xs">
            <ArrowRight className="size-3" />
            Forward
            <DropdownMenuShortcut>{said.forward}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!view.canReload} onSelect={view.onReload} data-place-reload="" className="text-xs">
            <RotateCw className="size-3" />
            {RELOAD_KEHIKKO_LABEL}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  const look = 'text-muted-foreground hover:text-foreground size-6 shrink-0'
  return (
    <span className="flex shrink-0 items-center" data-place-nav="buttons">
      <IconButton label="Back" shortcut={said.back} aria-keyshortcuts={said.backAria} disabled={!view.canBack} onClick={view.back} className={look} data-place-back="">
        <ArrowLeft className="size-3" />
      </IconButton>
      <IconButton label="Forward" shortcut={said.forward} aria-keyshortcuts={said.forwardAria} disabled={!view.canForward} onClick={view.forward} className={look} data-place-forward="">
        <ArrowRight className="size-3" />
      </IconButton>
      <IconButton label={RELOAD_KEHIKKO_LABEL} disabled={!view.canReload} onClick={view.onReload} className={look} data-place-reload="">
        <RotateCw className="size-3" />
      </IconButton>
    </span>
  )
}

/** The width of the bar, as it is laid out: what decides how much of the place shows. */
export function useWidthOf(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth))
  useEffect(() => {
    const box = ref.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const seen = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width))
    })
    seen.observe(box)
    return () => seen.disconnect()
  }, [ref])
  return width
}
