import { LoaderCircle, TriangleAlert } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { RunItem } from '@/shared/header.ts'
import type { SignalForm } from '@/host/headerOffer.ts'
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
 *
 * With `form`, it is the module's signal (protocol 2.197.0): the one run the
 * module marks as what the person should see now, drawn in the row at every
 * width and folded, ahead of the name (`layoutOf` in `host/headerOffer.ts`
 * keeps it there). Text, never colour alone: its icon AND its words ("2 others
 * working") where the header has room, its short form ("2") where it is
 * narrow, cut with an ellipsis if it must be; the words are in the tooltip
 * too, under the label, which says what a press does. A signal is never a
 * confirmed run (the protocol refuses one), so it is never armed.
 */
export function PinnedRun({ item, rows, word, form }: { item: RunItem; rows: Pressable; word: Said | null; form?: SignalForm }) {
  const quiet = useRef(false)
  const ref = useRef<HTMLButtonElement>(null)
  const armed = rows.armed === item.id
  const busy = item.state === 'busy'
  const inert = item.disabled !== null || busy || rows.pending.includes(item.id)
  const words = form && item.signal ? item.signal.words : undefined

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

  const shown: Said | null = word ?? (armed ? { item: item.id, menu: 'run', text: `${item.label} — press again to confirm`, tone: 'noted' } : null)

  return (
    <IconButton
      size="default"
      label={item.label}
      about={words !== undefined && !item.disabled ? words : aboutOf(item, armed)}
      said={shown}
      quiet={quiet}
      side="bottom"
      align="end"
      ref={ref}
      aria-disabled={inert || undefined}
      aria-busy={busy || undefined}
      data-pinned-run={form ? undefined : item.id}
      data-signal-run={form ? item.id : undefined}
      data-signal-form={form}
      /* A signal shows words: a folded header keeps its width instead of squaring it to 18 px (`index.css`). */
      data-chip={form ? '' : undefined}
      data-armed={armed ? 'true' : undefined}
      data-state-run={item.state}
      {...modal}
      className={`pointer-events-auto aria-disabled:hover:bg-transparent shrink-0 cursor-default ${KEYBOARD_RING} ${form ? signalLook(item, form) : runLook(item, armed)}`}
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
      <Glyph item={item} plain={words !== undefined} />
      {words !== undefined ? (
        <span className="min-w-0 truncate text-[11px] leading-none font-medium" data-signal-words>
          {form === 'words' ? words : item.signal!.short}
        </span>
      ) : null}
    </IconButton>
  )
}

/** What the tooltip says under the label: the run's reason, state or result; nothing while armed, where `said` says to press again. */
function aboutOf(item: RunItem, armed: boolean): string | undefined {
  if (armed) return undefined
  if (item.disabled) return item.disabled
  if (item.state === 'busy') return 'running'
  if (item.state === 'failed') return `the last run failed${item.result ? `: ${item.result}` : ''}`
  return item.result || undefined
}

/** A pinned run's look: a 24 px square, red when armed or failed, dimmed when disabled. */
function runLook(item: RunItem, armed: boolean): string {
  const tone = armed
    ? 'bg-destructive/15 text-destructive ring-destructive ring-1'
    : item.state === 'failed'
      ? 'text-destructive hover:text-destructive'
      : 'text-muted-foreground hover:text-foreground'
  return `size-6 p-0 ${tone} ${item.disabled !== null ? 'opacity-50' : ''}`
}

/** A signal's look: a chip, with a ceiling within the room `SIGNAL_ROOM` keeps for it (`roomFor`), so the name keeps its letters. */
function signalLook(item: RunItem, form: SignalForm): string {
  return `bg-accent/60 hover:bg-accent mr-1 h-6 w-auto min-w-0 gap-1 rounded px-1.5 ${form === 'words' ? 'max-w-[8rem]' : 'max-w-[5rem]'} ${
    item.disabled !== null ? 'text-muted-foreground' : 'text-foreground'
  }`
}

/** The run's icon: a spinner when busy, the triangle when failed, its own, or its initials (a signal has words instead). */
function Glyph({ item, plain }: { item: RunItem; plain: boolean }) {
  const Drawn = item.icon === undefined ? undefined : HEADER_ICONS.get(item.icon)
  if (item.state === 'busy') return <LoaderCircle className="size-3 shrink-0 motion-safe:animate-spin" aria-hidden />
  if (item.state === 'failed') return <TriangleAlert className="size-3 shrink-0" aria-hidden />
  if (Drawn) return <Drawn className="size-3 shrink-0" aria-hidden data-icon={item.icon} />
  if (plain) return null
  return (
    <span className="text-[10px] leading-none font-semibold" aria-hidden data-initials>
      {initials(item.label)}
    </span>
  )
}

/** The signal of a header's layout, drawn, or nothing when the module declares none; what was said about its press beside it. */
export function SignalSlot({ signal, form, rows, said }: { signal: RunItem | null; form: SignalForm; rows: Pressable; said: Said | null }) {
  return signal ? <PinnedRun item={signal} rows={rows} word={said?.item === signal.id ? said : null} form={form} /> : null
}
