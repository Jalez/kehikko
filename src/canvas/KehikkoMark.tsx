import { LayoutGrid } from 'lucide-react'

/**
 * The kehikko a row names, beside its space (`SpaceRow`): in the space picker, the kehikko each space uses; in the
 * pinned places, the kehikko the pin goes to.
 *
 * The person's words (18 Dec 2026): "the kehikko should be highlighted with its own borders so that people know
 * that's the kehikko of that space". So a space's OWN kehikko — the one it uses (`kehikkoOfSpace`) — is drawn in a
 * border of its own, and says so in words (its tooltip, and to a screen reader): never by colour alone. A pin onto
 * another kehikko of the space is the name alone, muted, with no border.
 *
 * The kehikko on screen now keeps its separate mark: a filled dot before its name, the name in the foreground, and
 * "on screen now" in its words. Both marks hold in light and dark (the theme's `border` and `primary` tokens).
 *
 * The space's name wins the room: the name takes at most a fifth of the row and truncates first. Under 480 pixels the
 * name gives its room away, and an own kehikko keeps its bordered mark as an icon (its name in its words), so the
 * border still reads at 380, 280 and 200 pixels; another kehikko is left out there.
 */

export interface RowKehikko {
  name: string
  /** It is the space's own kehikko: the one the space uses. */
  own: boolean
  /** It is the kehikko on screen now. */
  current: boolean
}

/** The words a kehikko mark says: its tooltip and what a screen reader hears. Text, never markup. */
export function kehikkoMarkSaid({ name, own, current }: RowKehikko, space: string): string {
  const what = own ? `${space}'s own kehikko: ${name}` : `The kehikko ${name}, not the one ${space} uses`
  return current ? `${what} (on screen now)` : what
}

export function KehikkoMark({ kehikko, space }: { kehikko: RowKehikko | null; space: string }) {
  if (!kehikko) return null
  const { name, own, current } = kehikko
  const said = kehikkoMarkSaid(kehikko, space)
  return (
    <bdi
      data-space-kehikko={name}
      data-kehikko-own={own || undefined}
      data-kehikko-current={current || undefined}
      title={said}
      className={[
        'flex max-w-[20%] min-w-0 shrink-[10] items-center gap-1 truncate text-[11px]',
        own ? 'border-primary/60 rounded-sm border px-1 leading-[14px] max-[480px]:max-w-none max-[480px]:shrink-0 max-[480px]:px-0.5' : 'max-[480px]:hidden',
        current ? 'text-foreground font-medium' : 'text-muted-foreground font-normal',
      ].join(' ')}
    >
      {current ? <span aria-hidden data-kehikko-here className="bg-primary size-1.5 shrink-0 rounded-full" /> : null}
      {own ? <LayoutGrid aria-hidden className="hidden size-2.5 shrink-0 max-[480px]:block" /> : null}
      <span aria-hidden className="min-w-0 truncate max-[480px]:hidden">
        {name}
      </span>
      <span className="sr-only">{said}</span>
    </bdi>
  )
}
