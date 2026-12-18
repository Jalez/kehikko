import { Settings as Gear } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { settingsHint, settingsPlaceFor } from '@/shared/moduleSettings.ts'
import { modeFor, type MenuMode } from './HeaderMenus.tsx'
import { IconButton } from './IconButton.tsx'

/* Apart from the settings window (`ModuleSettings.tsx`), so the window loads when first opened. */

/** How wide the header this is drawn in is, as a menu mode, kept as it is resized. */
function useHeaderMode(anchor: RefObject<HTMLElement | null>): MenuMode {
  const [mode, setMode] = useState<MenuMode>('words')
  useLayoutEffect(() => {
    const header = anchor.current?.closest<HTMLElement>('.container-grip')
    if (!header) return
    const measure = () => setMode(modeFor(header.offsetWidth || null))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(measure)
    watching.observe(header)
    return () => watching.disconnect()
  }, [anchor])
  return mode
}

/**
 * The gear in a container's header, for a module that declared settings. Icon-only, with the
 * tooltip "<Module> settings". Under 220 px it is not drawn: "Settings…" is then a Container row in
 * the one "⋯" (`settingsPlaceFor`). `mode` is for tests;
 * left out, the header is measured.
 */
export function SettingsButton({ name, onOpen, mode: asked, side }: { name: string; onOpen(): void; mode?: MenuMode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const measured = useHeaderMode(anchor)
  const place = settingsPlaceFor(asked ?? measured)
  return (
    <span ref={anchor} className="contents" data-settings-place={place}>
      {place === 'button' ? (
        <IconButton
          label={settingsHint(name)}
          side={side}
          data-settings-button
          className="text-muted-foreground hover:text-foreground pointer-events-auto size-6 shrink-0 cursor-default"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={onOpen}
        >
          <Gear className="size-3" aria-hidden />
        </IconButton>
      ) : null}
    </span>
  )
}
