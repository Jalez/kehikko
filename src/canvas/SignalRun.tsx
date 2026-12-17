import { LoaderCircle } from 'lucide-react'
import { useRef } from 'react'
import type { RunItem } from '@/shared/header.ts'
import type { SignalForm } from '@/host/headerOffer.ts'
import { HEADER_ICONS } from './HeaderIcons.tsx'
import type { Pressable, Said } from './HeaderRow.tsx'
import { KEYBOARD_RING, modal } from './menuFocus.ts'
import { IconButton } from './IconButton.tsx'

/**
 * A module's signal (protocol 2.197.0): the one run it marks as what the
 * person should see now drawn in the header row at every width and folded,
 * as the run's icon and its text, ahead of the name (`layoutOf` in
 * `host/headerOffer.ts` keeps it there): its words ("2 others working") where
 * the header has room, its short form ("2") where it is narrow.
 *
 * Text, never colour alone: the signal is text beside the icon, cut with an
 * ellipsis if it must be, and its words are in the tooltip, under the run's
 * label, which says what a press does. A press is a press of the run, through `rows`
 * like a pinned run's, so the pending guard and `focusAfter` are one path. A
 * signal is never a confirmed run (the protocol refuses one), so it has no arm.
 *
 * The module's strings are text: rendered as text nodes, never markup.
 */
export function SignalRun({ item, rows, word, form }: { item: RunItem; rows: Pressable; word: Said | null; form: SignalForm }) {
  const quiet = useRef(false)
  const busy = item.state === 'busy'
  const waiting = rows.pending.includes(item.id)
  const inert = item.disabled !== null || busy || waiting
  const Drawn = item.icon === undefined ? undefined : HEADER_ICONS.get(item.icon)
  const words = item.signal?.words ?? ''
  const shown = form === 'words' ? words : (item.signal?.short ?? words)

  return (
    <IconButton
      size="default"
      label={item.label}
      about={item.disabled ? item.disabled : words}
      said={word}
      quiet={quiet}
      side="bottom"
      align="end"
      aria-disabled={inert || undefined}
      aria-busy={busy || undefined}
      data-signal-run={item.id}
      /* It shows words: a folded header keeps its width instead of squaring it to 18 px (`index.css`). */
      data-chip=""
      {...modal}
      data-signal-form={form}
      /* A ceiling within the room `SIGNAL_ROOM` keeps for it (`roomFor`), so the name keeps its letters. */
      className={`pointer-events-auto aria-disabled:hover:bg-transparent bg-accent/60 hover:bg-accent mr-1 flex h-6 w-auto min-w-0 shrink-0 cursor-default items-center gap-1 rounded px-1.5 ${
        form === 'words' ? 'max-w-[8rem]' : 'max-w-[5rem]'
      } ${KEYBOARD_RING} ${item.disabled !== null ? 'text-muted-foreground' : 'text-foreground'}`}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={() => {
        if (inert) return
        rows.press(item, undefined, (came) => {
          if (came.ok) rows.keyboard()
        })
      }}
    >
      {busy ? (
        <LoaderCircle className="size-3 shrink-0 motion-safe:animate-spin" aria-hidden />
      ) : Drawn ? (
        <Drawn className="size-3 shrink-0" aria-hidden data-icon={item.icon} />
      ) : null}
      <span className="min-w-0 truncate text-[11px] leading-none font-medium" data-signal-words>
        {shown}
      </span>
    </IconButton>
  )
}

/** The signal of a header's layout, drawn, or nothing when the module declares none; what was said about its press beside it. */
export function SignalSlot({ signal, form, rows, said }: { signal: RunItem | null; form: SignalForm; rows: Pressable; said: Said | null }) {
  if (!signal) return null
  return <SignalRun item={signal} rows={rows} word={said?.item === signal.id ? said : null} form={form} />
}
