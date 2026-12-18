import { Eye } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'

import { DropdownMenuItem } from '@/components/ui/dropdown-menu.tsx'

/**
 * An item in a menu: the ONE row the bar's three lists draw — the project menu, the kehikko menu and the space
 * picker — and the rows of what was set aside in a space. The one you are on is a row like the others, in its own
 * place in the list, marked by an eye in a slot every row keeps (so marking one moves nothing), and it is no
 * choice: a press or Enter on it does nothing and leaves the list open. Each row is a name, quiet marks after it,
 * and its actions, shown under the pointer or the keyboard.
 *
 * Where it stands differs, and only that: in a Radix menu (`kind: 'menu'`) the row is an item the arrow keys reach
 * and its own press picks it; in a grid the keyboard moves through by `aria-activedescendant` (`kind: 'list'`)
 * the name is the press. The look, the eye and the rules are the same.
 */

type Data = { [key: `data-${string}`]: string | number | boolean | undefined }

export interface MenuRowProps {
  kind: 'menu' | 'list'
  /** The one you are on: the eye, and no choice. */
  current: boolean
  /** In a list, whether the keyboard is on it (a menu's item has the focus itself). */
  focused?: boolean
  name: ReactNode
  /** Its name in words, whole on hover where there is no room for it. */
  said?: string
  /** Before the name: a checkbox. */
  lead?: ReactNode
  /** After the name: dots, counts, where it is. */
  marks?: ReactNode
  /** Its own actions, shown under the pointer or the keyboard. */
  actions?: ReactNode
  /** Whether its actions stay shown: a removal being asked about. */
  pinned?: boolean
  /** At its end: the way into it. */
  trail?: ReactNode
  /** A box in place of the name, while one is typed. */
  editor?: ReactNode
  /** A press on it (never on the current one). In a menu, the item's `onSelect` event, to keep the menu open. Absent: a row that is not gone to (a name, and its actions). */
  onPick?(event: Event): void
  /** Greyed: a row that cannot be gone to (a pin whose place is gone), still there for its own actions. */
  dim?: boolean
  /** What else the row's element carries: its role, id, aria, data and handlers. */
  attrs?: Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> & Data
}

/** The look of every row: one padding, one size, and the current one in medium weight. */
const LOOK = 'group/row flex min-w-0 items-center gap-1 rounded-sm py-1 pr-1 pl-2 text-xs'

export function MenuRow({ kind, current, focused = false, name, said, lead, marks, actions, pinned = false, trail, editor, dim = false, onPick, attrs }: MenuRowProps) {
  /* The name keeps a floor (`min-w-6`): it is begun, at least, whatever the row's marks and actions take — at 200
     pixels a space's checkout and its actions on hover left it four letters' room less than that. */
  const inner = (
    <>
      {/* Where you are: an eye in a slot every row keeps, so marking one moves nothing. */}
      <span className="flex size-3 shrink-0 items-center justify-center" title={current ? 'You are here' : undefined} data-here={current || undefined}>
        {current ? <Eye aria-hidden className="text-primary size-3" /> : null}
      </span>
      {lead}
      {editor ??
        (kind === 'list' && !current && onPick ? (
          <button type="button" tabIndex={-1} data-row-name className="min-w-6 flex-1 truncate text-left" title={said} onClick={(event) => onPick(event.nativeEvent)}>
            {name}
          </button>
        ) : (
          <span data-row-name className="min-w-6 flex-1 cursor-default truncate select-none" title={said}>
            {name}
          </span>
        ))}
      {editor ? null : marks}
      {actions && !editor ? (
        <span
          className={`${pinned ? 'flex' : 'hidden'} shrink-0 items-center gap-0.5 group-hover/row:flex group-focus/row:flex group-focus-within/row:flex group-data-[focused]/row:flex group-data-[highlighted]/row:flex`}
          data-row-actions
        >
          {actions}
        </span>
      ) : null}
      {trail}
    </>
  )
  const weight = `${current ? 'font-medium' : ''}${dim ? ' text-muted-foreground' : ''}`
  if (kind === 'menu') {
    return (
      <DropdownMenuItem
        aria-current={current ? 'true' : undefined}
        /* The current one is not a choice, so the pointer does not light it up; the keyboard still reaches it. */
        className={`${LOOK} ${weight} ${current ? 'focus:ring-ring/60 focus:bg-transparent focus:ring-1 focus:ring-inset' : ''}`}
        onPointerMove={current ? (event) => event.preventDefault() : undefined}
        onSelect={(event) => {
          if (current) {
            event.preventDefault()
            return
          }
          onPick?.(event)
        }}
        {...attrs}
      >
        {inner}
      </DropdownMenuItem>
    )
  }
  return (
    <div
      aria-current={current ? 'location' : undefined}
      data-focused={focused || undefined}
      className={`${LOOK} ${weight} ${!focused ? '' : current ? 'ring-ring/60 ring-1 ring-inset' : 'bg-accent'}`}
      {...attrs}
    >
      {inner}
    </div>
  )
}
