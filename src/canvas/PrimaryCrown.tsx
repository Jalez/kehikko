import { Check, Crown } from 'lucide-react'
import { useRef, type ReactNode } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { focusIsInModule } from '@/host/headerFocus.ts'
import type { FrameEntry, MenuMode } from '@/host/headerOffer.ts'
import { focusAfter, type Closing } from '@/shared/header.ts'
import { AgentBadge, roleLabel, SilverCrown } from './AgentBadge.tsx'
import { PRIMARY_CROWN, makePrimarySaid, switchPrimarySaid } from '@/shared/kehikkoSettings.ts'
import type { PrimaryParts } from './frameParts.ts'
import { Hint } from './Hint.tsx'
import { IconButton } from './IconButton.tsx'
import { ROW } from './HeaderRow.tsx'
import { KEYBOARD_RING, modal, returning, useOpen } from './menuFocus.ts'

/*
 * The crown on the container of a kehikko's primary agent: the agent its starts and its shared news go to
 * (`kehikko_settings`, per project and kehikko key, read once for the page in `host/primaryStore.ts`).
 *
 * Two forms, by the header's room (`layoutOf` in `host/headerOffer.ts`):
 *
 *  - With words (300 px and wider, open): a gold crown button between the icon and the name, inside the box the name
 *    gives way in, so it never pushes the Container menu, fold or remove out of the row. Pressed, it lists this
 *    kehikko's agents, the primary ticked, and any other one is made primary with one press.
 *  - Compact (icons under 300, the "⋯" under 220, folded): the module's icon carries a small crown in its corner, with
 *    the same words. The switch is then the Container menu's rows (`PrimaryRows`), which are there at every width.
 *
 * Gold is the theme's `--gold`, light and dark; the crown is never the only signal — its tooltip and name say it.
 */

/** The crown button beside the name, with the menu that switches the primary. */
export function PrimaryCrown({ name, primary }: { name: string; primary: PrimaryParts }) {
  if (primary.secondary || primary.tertiary) {
    const role = primary.secondary ? 'secondary' : 'tertiary'
    return (
      <Hint label={roleLabel[role]} side="bottom">
        <span className="inline-flex shrink-0"><AgentBadge role={role} /></span>
      </Hint>
    )
  }
  return <PrimaryMenu name={name} primary={primary} />
}

function PrimaryMenu({ name, primary }: { name: string; primary: PrimaryParts }) {
  const closing = useRef<Closing>('dismissed')
  const quiet = useRef(false)
  const [open, setOpen] = useOpen(() => {}, closing)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={PRIMARY_CROWN}
          about={primary.others.length ? 'Press to make another agent here primary.' : undefined}
          side="bottom"
          align="start"
          quiet={quiet}
          data-primary-crown=""
          {...modal}
          className={`text-gold hover:text-gold data-[state=open]:bg-accent pointer-events-auto relative size-5 shrink-0 cursor-default ${KEYBOARD_RING}`}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <Crown className="size-3.5" fill="currentColor" aria-hidden />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-w-64 min-w-48"
        data-menu-content="primary"
        onCloseAutoFocus={(event) => {
          const to = focusAfter(closing.current, focusIsInModule(document.activeElement))
          closing.current = 'dismissed'
          if (to === 'trigger') returning(quiet)
          else event.preventDefault()
        }}
      >
        <DropdownMenuLabel className="py-1 text-[11px] font-normal">{PRIMARY_CROWN}</DropdownMenuLabel>
        <DropdownMenuItem className={ROW} disabled data-primary-agent="current" title={`${name} is ${PRIMARY_CROWN.toLowerCase()}`}>
          <Check className="size-3.5" aria-hidden />
          <span className="flex-1 truncate">{name}</span>
          <span className="text-muted-foreground text-[10px]">current</span>
        </DropdownMenuItem>
        {primary.others.length ? <DropdownMenuSeparator /> : null}
        {primary.others.map((other) => (
          <DropdownMenuItem key={other.id} className={ROW} data-primary-agent={other.id} title={makePrimarySaid(other.name)} onSelect={() => primary.onMake(other.id)}>
            <span className="size-3.5" aria-hidden />
            <span className="flex-1 truncate">{other.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * How the primary agent's crown is drawn in a header (`ContainerHeader.tsx`): a button beside the name where the
 * header has its words and is open; a badge on the icon where it is compact (icons, the "⋯", folded); none on a
 * container that is not the kehikko's primary agent. The button stands in the box the name gives way in, so it never
 * pushes anything on the right out of the row.
 */
export function crownFor(primary: PrimaryParts | undefined, mode: MenuMode, collapsed: boolean): 'button' | 'badge' | null {
  if (primary?.inTile || (!primary?.crowned && !primary?.secondary && !primary?.tertiary)) return null
  return mode === 'words' && !collapsed ? 'button' : 'badge'
}

/** The module's icon, with a small crown in its corner when `crowned` (the compact header). */
export function CrownedIcon({ crowned = true, tertiary, secondary, children }: { tertiary?: boolean; secondary?: boolean; crowned?: boolean; children: ReactNode }) {
  if (!crowned) return <>{children}</>
  const role = tertiary ? 'tertiary' : secondary ? 'secondary' : 'primary'
  return (
    <Hint label={roleLabel[role]} side="bottom" align="start">
      <span className="relative inline-flex shrink-0 cursor-default">
        {children}
        <span className="absolute -top-2 -right-1 inline-flex">
          <AgentBadge role={role} small />
        </span>
      </span>
    </Hint>
  )
}

/**
 * The Container menu's rows about the primary agent, at every width and folded: on any other agent "Make primary
 * agent", one press; on the primary itself the row says it is the current one, and each other agent here can be made
 * primary from it.
 */
export function PrimaryRows({ name, primary, entries }: { name: string; primary: PrimaryParts | undefined; entries: readonly FrameEntry[] }) {
  if (!primary || !entries.includes('primary')) return null
  if (!primary.crowned) {
    return (
      <>
        <DropdownMenuItem className={ROW} data-frame="primary" data-primary="make" title={makePrimarySaid(name)} onSelect={() => primary.onMake()}>
          <Crown className="text-muted-foreground size-3.5" aria-hidden />
          <span className="flex-1">Make primary agent</span>
        </DropdownMenuItem>
        {primary.onSecondary ? (
          <DropdownMenuItem className={ROW} data-frame="secondary" data-secondary={primary.secondary ? 'clear' : 'make'}
            title="The secondary can take new work when the primary runs out of usage. Clearing it also clears the tertiary." onSelect={primary.onSecondary}>
            <SilverCrown className="size-3.5" />
            <span className="flex-1">{primary.secondary ? 'Clear secondary agent' : 'Make secondary agent'}</span>
          </DropdownMenuItem>
        ) : null}
      </>
    )
  }
  return (
    <>
      <DropdownMenuItem className={ROW} disabled data-frame="primary" data-primary="current" title={`${name} is ${PRIMARY_CROWN.toLowerCase()}`}>
        <Crown className="text-gold size-3.5" fill="currentColor" aria-hidden />
        <span className="flex-1">Primary agent</span>
        <span className="text-muted-foreground text-[10px]">current</span>
      </DropdownMenuItem>
      {primary.others.map((other) => (
        <DropdownMenuItem key={other.id} className={ROW} data-primary-switch={other.id} title={makePrimarySaid(other.name)} onSelect={() => primary.onMake(other.id)}>
          <span className="size-3.5" aria-hidden />
          <span className="flex-1 truncate">{switchPrimarySaid(other.name)}</span>
        </DropdownMenuItem>
      ))}
    </>
  )
}
