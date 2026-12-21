import { isValidElement, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { firstSentence } from '@/host/moduleMenu.ts'
import { Hint } from './Hint.tsx'
import { IntroButton } from './IntroButton.tsx'

/* One row of the module list (`Modules.tsx`): a registered module, or an official one not on this machine. */

/**
 * One row, folded or open. Folded it is one line: the dot, the icon, the NAME — which wraps before it
 * is ever cut, and never gives way to anything beside it — and at most one short status at the end,
 * then the "?". Badges follow the name one by one, "What's new" (just updated) first, each wrapping under it only
 * when it does not fit beside it. Opened (a click on the name, Right or
 * Enter) it says one sentence, the one thing to do, how far an install has got, and at the foot
 * Remove and Uninstall side by side. Everything longer — what it is, its introduction, how to use
 * it, what it works with, its version — is in the "What <name> is" dialog the "?" opens.
 *
 * Every row has a border, transparent; a row with an update waiting (`offered`) draws it in the
 * info colour, and a row just updated (`updated`) in the success colour, so the row is the same size
 * every way and nothing moves when an update arrives or goes. Each says it in words on its first
 * line — the Update button, the "What's new" badge: the border is never the only signal.
 */
export function RowShell({
  id,
  name,
  open,
  onToggle,
  dot,
  icon,
  status,
  badges,
  onIntro,
  children,
  progress = null,
  under = null,
  muted = false,
  offered = false,
  updated = false,
}: {
  id: string
  name: string
  open: boolean
  onToggle(): void
  dot: ReactNode
  icon: ReactNode
  status: ReactNode
  badges: ReactNode[]
  onIntro?(): void
  children: ReactNode
  /** An install or update on its way: inside this row, under its name, folded or open. */
  progress?: ReactNode
  /** Its update and what it brings: inside this row's item, under its name, folded or open — never a sibling item. */
  under?: ReactNode
  muted?: boolean
  /** An update is waiting for its press: the row's border in the info colour. */
  offered?: boolean
  /** It was just updated: the row's border in the success colour, beside its "What's new" badge. */
  updated?: boolean
}) {
  const body = `module-row-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`
  const shown = badges.filter(Boolean)
  return (
    <li data-module-row={id} data-open={open ? '' : undefined} data-offered={offered ? '' : undefined} data-updated={updated && !offered ? '' : undefined} className="p-0.5">
      {/* The border is on a box inside the item: the item's own top border is the list's divider. */}
      <div data-module-row-box="" className={`rounded-md border px-1.5 py-1 ${offered ? 'border-info' : updated ? 'border-success' : 'border-transparent'}`}>
        {/* The name's line keeps at least 9rem: where the status, the Update button and the "?" would
            leave it less, they go under it together, at the right, and it is the status word that is cut
            if even that line is too narrow — never the name, which is not squeezed to a letter a line. */}
        <div className="flex flex-wrap items-start gap-x-1.5">
          {/* The name and its badges flow as one line, and so does each badge: a badge comes after the
              name when it fits and wraps under it when it does not, one at a time, so "What's new" (the first)
              stays beside the name while there is room for it even when the others do not fit. The name is
              a flex item that wraps its own words, so it is never cut for the badges: it is the badges that move. */}
          <div data-module-line="" className="flex min-w-36 flex-1 flex-wrap items-start gap-x-1.5 gap-y-0.5">
            <button
              type="button"
              data-module-row-toggle=""
              aria-expanded={open}
              aria-controls={open ? body : undefined}
              onClick={onToggle}
              className="hover:bg-muted/50 focus-visible:ring-ring/50 flex max-w-full min-w-0 items-start gap-1.5 rounded px-1 py-0.5 text-left outline-none focus-visible:ring-2"
            >
              <ChevronRight className={`text-muted-foreground mt-1 size-3 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
              <span className="mt-1.5 flex shrink-0">{dot}</span>
              <span className={`mt-0.5 flex shrink-0 ${muted ? 'opacity-70' : ''}`}>{icon}</span>
              {/* The name gets the room: it wraps, and is never truncated for the status or the badges beside it. */}
              <span data-module-name="" className={`min-w-0 flex-1 text-sm leading-snug font-medium [overflow-wrap:anywhere] ${muted ? 'text-muted-foreground' : ''}`}>
                {name}
              </span>
            </button>
            {shown.length ? (
              /* `contents`: the group draws no box of its own, so each badge is an item of the line. */
              <div data-module-badges="" className="contents">
                {shown.map((badge, at) => (
                  <span key={isValidElement(badge) && badge.key !== null ? badge.key : at} data-module-badge="" className="mt-1 flex shrink-0 items-center">
                    {badge}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          {status || onIntro ? (
            <div data-module-trail="" className="ml-auto flex max-w-full min-w-0 items-start gap-1.5">
              {status ? <span className="flex min-h-6 min-w-0 items-center">{status}</span> : null}
              {onIntro ? <IntroButton name={name} onIntro={onIntro} /> : null}
            </div>
          ) : null}
        </div>
        {/* The job's step and bar first, right under the name; then its update's detail, which leaves the bar to this. */}
        {progress ? (
          <div data-module-progress="" className="mt-1 pr-1 pl-[3.25rem]">
            {progress}
          </div>
        ) : null}
        {under ? (
          <div data-module-under="" className="pr-1 pl-[3.25rem]">
            {under}
          </div>
        ) : null}
        {open ? (
          <div id={body} data-module-row-body="" className="mt-1 space-y-1.5 pr-1 pb-1 pl-[3.25rem]">
            {children}
          </div>
        ) : null}
      </div>
    </li>
  )
}

/** The one short status at the end of a folded row; it is what gives way when room runs out, never the name. */
export function Status({ children, tone = 'muted', label }: { children: ReactNode; tone?: 'muted' | 'warn'; label?: string }) {
  return (
    <span
      data-row-status=""
      title={label}
      className={`max-w-[7rem] truncate text-[11px] ${tone === 'warn' ? 'text-amber-800 dark:text-amber-400' : 'text-muted-foreground'}`}
    >
      {children}
    </span>
  )
}

/** The foot of an open row: Remove (from this kehikko) and Uninstall (from this computer), side by side. */
export function RowFoot({ children }: { children: ReactNode }) {
  return (
    <div data-row-foot="" className="flex flex-wrap items-start gap-x-3 gap-y-1 pt-0.5">
      {children}
    </div>
  )
}

/** A small button of a row's foot. */
export function FootButton({ children, onClick, hint }: { children: ReactNode; onClick(): void; hint: string }) {
  return (
    <Hint label={hint} side="bottom">
      <button type="button" className="text-muted-foreground hover:text-foreground text-[11px] underline" onClick={onClick}>
        {children}
      </button>
    </Hint>
  )
}

export const REMOVE_HINT = 'take it off this kehikko — it stays registered, and stays on any other kehikko'
export const UNINSTALL_HINT = 'take it off this computer: stopped, and everything Kehikot put here for it removed (the “remove” button only takes it off this kehikko)'

/** The one sentence an open row says. */
export function Sentence({ text }: { text: string }) {
  const said = firstSentence(text)
  return said ? <p className="text-muted-foreground text-xs leading-relaxed" data-row-sentence="">{said}</p> : null
}
