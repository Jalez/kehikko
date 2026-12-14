import { LoaderCircle, TriangleAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { RunItem } from '@/shared/header.ts'
import { HEADER_ICONS } from './HeaderIcons.tsx'
import type { Pressable, Said } from './HeaderRow.tsx'
import { KEYBOARD_RING, modal } from './menuFocus.ts'
import { IconButton } from './IconButton.tsx'

/** The first one or two letters (or digits) of a label, for a pinned run whose icon is not known. */
export function initials(label: string): string {
  const letters = label.match(/[\p{L}\p{N}]/gu) ?? []
  if (!letters.length) return Array.from(label.trim())[0] ?? '·'
  return letters.length === 1 ? letters[0]!.toUpperCase() : `${letters[0]!.toUpperCase()}${letters[1]!.toLowerCase()}`
}

/**
 * One pinned run (protocol 1.6.0), as an icon button in the header row: the
 * same twenty-four pixels as every other control there, so the row does not
 * grow. Where the button is not drawn the run is a row of the Run menu
 * instead; both go through `rows`, so arming, the pending guard, full screen
 * and `focusAfter` are one path.
 *
 * Never colour alone: disabled is dimmed AND inert AND carries its reason in
 * the tooltip; busy is a spinner; failed is the menu's triangle; armed is a
 * ringed button that holds its tooltip open saying "Press again to confirm".
 * A disabled button is `aria-disabled`, not `disabled`, so it keeps the
 * pointer and the keyboard and its reason can be read.
 */
export function PinnedRun({ item, rows, word }: { item: RunItem; rows: Pressable; word: Said | null }) {
  const quiet = useRef(false)
  const ref = useRef<HTMLButtonElement>(null)
  const armed = rows.armed === item.id
  const busy = item.state === 'busy'
  const failed = item.state === 'failed'
  const waiting = rows.pending.includes(item.id)
  const inert = item.disabled !== null || busy || waiting
  const Drawn = item.icon === undefined ? undefined : HEADER_ICONS.get(item.icon)

  /* Click-away and Escape disarm, as the menu's closing does for its row. */
  useEffect(() => {
    if (!armed) return
    const away = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) rows.disarm()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') rows.disarm()
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', key, true)
    window.addEventListener('blur', rows.disarm)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', rows.disarm)
    }
  }, [armed, rows])

  const hint = armed
    ? 'Press again to confirm'
    : `${item.label}${item.disabled ? ` — ${item.disabled}` : busy ? ' — running' : failed ? ` — the last run failed${item.result ? `: ${item.result}` : ''}` : item.result ? ` — ${item.result}` : ''}`
  const shown: Said | null = word ?? (armed ? { item: item.id, menu: 'run', text: `${item.label} — press again to confirm`, tone: 'noted' } : null)

  return (
    <IconButton
      size="default"
      label={item.label}
      about={hint.startsWith(`${item.label} — `) ? hint.slice(item.label.length + 3) : undefined}
      said={shown}
      quiet={quiet}
      side="bottom"
      align="end"
      ref={ref}
      aria-disabled={inert || undefined}
      aria-busy={busy || undefined}
      data-pinned-run={item.id}
      data-armed={armed ? 'true' : undefined}
      data-state-run={item.state}
      {...modal}
      className={`pointer-events-auto aria-disabled:hover:bg-transparent size-6 shrink-0 cursor-default p-0 ${KEYBOARD_RING} ${
        armed
          ? 'bg-destructive/15 text-destructive ring-destructive ring-1'
          : failed
            ? 'text-destructive hover:text-destructive'
            : 'text-muted-foreground hover:text-foreground'
      } ${item.disabled !== null ? 'opacity-50' : ''}`}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={() => {
        if (inert) return
        if (item.confirm && !armed) {
          rows.arm(item)
          return
        }
        /* A press that was sent puts the keyboard in the module's page, as a
           menu's run does: the person continues in the content. A refused
           one leaves it here, where the reason is said. */
        rows.press(item, undefined, (came) => {
          if (came.ok) rows.keyboard()
        })
      }}
    >
      {busy ? (
        <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden />
      ) : failed ? (
        <TriangleAlert className="size-3" aria-hidden />
      ) : Drawn ? (
        <Drawn className="size-3" aria-hidden data-icon={item.icon} />
      ) : (
        <span className="text-[10px] leading-none font-semibold" aria-hidden data-initials>
          {initials(item.label)}
        </span>
      )}
    </IconButton>
  )
}
