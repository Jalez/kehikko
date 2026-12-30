import { Check, ChevronRight, FileText, FolderInput, Link2, Pencil, Plus, Settings, Unlink, Workflow, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'

import { Checkbox } from '@/components/ui/checkbox.tsx'
import { BUCKET_WORDS, lifeWords, type Bucket, type SpaceLife } from '@/host/spaceRecency.ts'
import { PARENT_WORDS } from '@/shared/orchestrator.ts'
import { keyOf, type LevelRow } from '@/shared/spaces.ts'
import { ActivityDot } from './Activity.tsx'
import { KehikkoMark, type RowKehikko } from './KehikkoMark.tsx'
import { RowButton, tabToRowButton } from './Menu.tsx'
import { MenuRow, type MenuRowProps } from './MenuRow.tsx'
import { RowCheckouts, type CheckoutRows } from './SpaceCheckouts.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * One space in the space picker's list, and the ONLY way a space is drawn there — and in the pinned places, whose rows
 * are this same component (`kind: 'menu'`), so whatever a space row shows a pin shows too. The space the list shows (its
 * head, the root space included) and each of its children alike, in the row every menu of the bar draws
 * (`MenuRow`), with the same look as every other row. What differs is data: the head is not gone into and stands
 * above its children; an action that cannot apply to a space is absent from its `actions` (the root space has no
 * rename, Finish or Delete), never a second component.
 *
 * The list is a grid (`SpacePicker`): a space is a row, its line one cell — the one the keyboard is on, by
 * `aria-activedescendant` — that holds its own buttons, and what opens under it (a name box, where to move it) a
 * second cell. Never an option: an option's contents are its name, and a button in one is a button nobody reaches
 * (`no-control-in-control`, docs/ui-rules.md).
 */

/** What may be done to a space from its row. Each absent where it does not apply. */
export interface SpaceRowActions {
  add?: () => void
  rename?: () => void
  /** "Describe": what the space provides, in at most 10 words (protocol 2.159.0). Never on the root. */
  describe?: () => void
  /** "Finish space": only on the space gone into, never on the root. */
  finish?: () => void
  /** "Move to…": only on the space gone into, never on the root; opens the destinations under the row. */
  move?: { open: boolean; press(): void }
  /** "Also show under…" (#675): only on the space gone into, never on the root; opens the parents to choose under the row. */
  also?: { open: boolean; press(): void }
  /** "Remove from here" (#675): on a space listed in the space shown from its home elsewhere; unlists it here only. */
  unlist?: () => void
  /** "Delete space…": the remove that asks once (armed, with the server's sentence of what goes) and deletes on the second press. */
  remove?: { armed: boolean; press(): void }
  /**
   * "Runs its sub-spaces" (protocol 2.128.0): the switch of a space that has sub-spaces, on the space gone into — the
   * root space by the same rule. `name` is the space as the person reads it (the root space is Root).
   */
  parent?: { on: boolean; name: string; press(): void }
}

export interface SpaceRowProps {
  row: LevelRow
  /**
   * Where the row stands. `list` (the default): a row of the space picker's grid, the keyboard moving by
   * `aria-activedescendant`. `menu`: an item of a Radix menu — the pinned places (`PinnedPlaces.tsx`) — that the arrow
   * keys reach and its own press picks. Everything a row shows is the same in both.
   */
  kind?: 'list' | 'menu'
  index?: number
  /** The space the list shows, above its children: it is where the list is, so it has no way in. */
  head?: boolean
  focused?: boolean
  current: boolean
  holdsCurrent?: boolean
  /** A child of the space the project is on: a checkbox for picking several, and whether it is ticked. */
  sibling?: boolean
  ticked?: boolean
  under?: number
  life: SpaceLife | undefined
  now: number
  /** The time heading this row opens, if it opens one. */
  bucket?: Bucket | undefined
  describedBy?: string | undefined
  /** The kehikko the row names: the space's own, bordered (`KehikkoMark.tsx`); null for none. */
  kehikko: RowKehikko | null
  checkouts?: CheckoutRows | null
  /** Null where nothing may be edited. */
  actions?: SpaceRowActions | null
  /** More of the row's own presses, after its space actions, shown the same way: a pin's move up and down. */
  tools?: ReactNode
  /** At the row's end, always shown: a pin's Unpin. */
  end?: ReactNode
  /** A rename box in place of the name, while one is typed. */
  editor?: ReactNode
  /** What stands under the row: the sentence of an armed removal, a new space's name box, why a pin cannot be gone to. Null for nothing. */
  after?: ReactNode
  /** Whether the tour points at its + (the first row). */
  tourAdd?: boolean
  /** Greyed: a pin whose place cannot be gone to. */
  dim?: boolean
  /** Its whole name, said on hover where the row has no room; absent: its name and how it is. */
  said?: string
  /** A press on it. In a menu, the item's `onSelect` event, to keep the menu open. */
  onPick(event?: Event): void
  /** Into the space: absent, no way in is drawn (a pin). */
  onInto?: () => void
  onTicked?: () => void
  onHover?: () => void
  /** What else the row's element carries, beside its own: a pin's id, its drag and its keys. */
  attrs?: MenuRowProps['attrs']
}

export function SpaceRow(props: SpaceRowProps) {
  const { row, kind = 'list', index = 0, head = false, focused = false, current, life, now, bucket } = props
  const key = keyOf(row.ids)
  const said = props.said ?? lifeWords(life, now)
  /* A row stands for its whole subtree: its dot is the worst inside it too. */
  const dot = life?.markBelow ?? null
  const under = props.under ?? 0
  const sibling = props.sibling ?? false
  const ticked = props.ticked ?? false
  const inList = kind === 'list'
  const line = (
    <MenuRow
      kind={kind}
      current={current}
      focused={focused}
      name={row.name}
      said={said || undefined}
      lead={sibling ? <Checkbox checked={ticked} onCheckedChange={props.onTicked} aria-label={`pick ${row.name} beside its siblings`} data-space-check /> : null}
      marks={
        <>
          {row.above.length ? (
            <span className="text-muted-foreground max-w-[45%] min-w-0 shrink truncate text-[11px] font-normal max-[300px]:max-w-[25%]" data-space-where title={`in ${row.above.join(' › ')}`}>
              in {row.above.join(' › ')}
            </span>
          ) : null}
          <ParentsMark row={row} />
          <KehikkoMark kehikko={props.kehikko} space={row.name} />
        </>
      }
      actions={
        props.editor || (!props.actions && !props.tools) ? null : (
          <>
            {props.actions ? <RowActions actions={props.actions} name={row.name} tourAdd={props.tourAdd ?? false} /> : null}
            {props.tools}
          </>
        )
      }
      pinned={!!props.actions?.remove?.armed}
      editor={props.editor}
      dim={props.dim ?? false}
      trail={
        <>
          {props.checkouts ? <RowCheckouts rows={props.checkouts} ids={row.ids} open={false} /> : null}
          {dot ? <ActivityDot state={dot} what={dot === life?.mark ? row.name : `inside ${row.name}`} /> : null}
          {head || !props.onInto ? null : (
            /* Into the space: its children, the same way, and its own Finish and Delete space…. Every space has one;
               its count says how many spaces are under it, when there are any. */
            <IconButton
              look="bare"
              tabIndex={-1}
              label={`go into ${row.name}${under ? `, ${under} space${under === 1 ? '' : 's'} under it` : ''}${props.holdsCurrent ? ' (contains the current space)' : ''}`}
              className="text-muted-foreground hover:text-foreground relative flex shrink-0 items-center tabular-nums"
              onClick={props.onInto}
              data-space-into
            >
              {/* In a very narrow window the count gives its room to the name; it is still in the arrow's name. */}
              {under ? <span className="max-[300px]:hidden">{under}</span> : null}
              <ChevronRight aria-hidden className="size-3" />
              {props.holdsCurrent ? <span aria-hidden data-space-holds-current className="bg-primary absolute -top-px -right-px size-1.5 rounded-full" /> : null}
            </IconButton>
          )}
          {props.end}
        </>
      }
      onPick={(event) => props.onPick(event)}
      attrs={{
        ...(inList
          ? {
              id: `space-row-${key}`,
              'aria-describedby': props.describedBy,
              role: 'gridcell',
              'aria-selected': current || (sibling && ticked),
              'data-row': index,
            }
          : {}),
        'data-space-row': key,
        'data-space-head': head || undefined,
        /* The current one is not a choice, so the pointer does not light it up. */
        onMouseEnter: () => {
          if (!current) props.onHover?.()
        },
        ...props.attrs,
      }}
    />
  )
  if (!inList)
    return (
      <>
        {line}
        {props.after}
      </>
    )
  return (
    <div role="row">
      {bucket ? (
        <div id={`space-heading-${index}`} aria-hidden data-space-heading={bucket} className="text-muted-foreground px-2 pt-1.5 pb-0.5 pl-6 text-[10px] font-medium tracking-wide uppercase">
          {BUCKET_WORDS[bucket]}
        </div>
      ) : null}
      {line}
      {props.after ? <div role="gridcell">{props.after}</div> : null}
    </div>
  )
}

/** A row's own actions, shown under the pointer or the keyboard: each only when it applies to this space. */
function RowActions({ actions, name, tourAdd }: { actions: SpaceRowActions; name: string; tourAdd: boolean }) {
  const { add, rename, describe, finish, move, also, unlist, remove, parent } = actions
  /* A space listed here from its home elsewhere (#675) is only unlisted here: everything else is done at its home. */
  if (unlist)
    return (
      <IconButton look="bare" tabIndex={-1} label={`remove ${name} from here`} about="It stays at its home and under its other parents." data-space-unlist onClick={unlist}>
        <Unlink className="size-3" />
      </IconButton>
    )
  return (
    <>
      {add ? (
        <IconButton look="bare" tabIndex={-1} label={`add a space under ${name}`} data-tour={tourAdd ? 'space-add' : undefined} data-space-add onClick={add}>
          <Plus className="size-3" />
        </IconButton>
      ) : null}
      {rename ? (
        <IconButton look="bare" tabIndex={-1} label={`rename ${name}`} shortcut="F2" onClick={rename}>
          <Pencil className="size-3" />
        </IconButton>
      ) : null}
      {describe ? (
        <IconButton look="bare" tabIndex={-1} label={`describe ${name}`} about="Say what it provides, in at most 10 words." data-space-describe onClick={describe}>
          <FileText className="size-3" />
        </IconButton>
      ) : null}
      {finish ? (
        <IconButton look="bare" tabIndex={-1} label={`finish ${name}`} about="Fold it away, and remove its folder when nothing would be lost." data-space-finish onClick={finish}>
          <Check className="size-3" />
        </IconButton>
      ) : null}
      {parent ? (
        <IconButton
          look="bare"
          tabIndex={-1}
          role="switch"
          aria-checked={parent.on}
          label={`${parent.name}: ${PARENT_WORDS.switchOn.toLowerCase()}`}
          about={parent.on ? `${PARENT_WORDS.switchOn}: on. Press to turn it off.` : PARENT_WORDS.switchOff(parent.name)}
          className={parent.on ? 'text-emerald-600' : 'text-muted-foreground'}
          data-space-parent={parent.on ? 'on' : 'off'}
          onClick={parent.press}
        >
          <Workflow className="size-3" />
        </IconButton>
      ) : null}
      {move ? (
        <IconButton look="bare" tabIndex={-1} label={`move ${name} to another space`} aria-expanded={move.open} data-space-move onClick={move.press}>
          <FolderInput className="size-3" />
        </IconButton>
      ) : null}
      {also ? (
        <IconButton look="bare" tabIndex={-1} label={`also show ${name} under another space`} aria-expanded={also.open} data-space-also onClick={also.press}>
          <Link2 className="size-3" />
        </IconButton>
      ) : null}
      {remove ? (
        <IconButton
          look="bare"
          tabIndex={-1}
          label={remove.armed ? `really delete ${name}` : `delete ${name}`}
          about={remove.armed ? 'Press again to delete it.' : undefined}
          className={remove.armed ? 'text-destructive' : ''}
          data-space-remove
          onClick={remove.press}
        >
          <X className="size-3" />
        </IconButton>
      ) : null}
    </>
  )
}

/**
 * Where else a space is listed (#675), beside its name, muted text: "home: A › B" on a space listed here from its home
 * elsewhere, "also under X" on a space at its home that other parents list. Nothing for a space with one parent.
 */
function ParentsMark({ row }: { row: LevelRow }) {
  const said = row.home ? `home: ${row.home.length ? row.home.join(' › ') : 'Root'}` : row.alsoUnder?.length ? `also under ${row.alsoUnder.join(', ')}` : null
  if (!said) return null
  return (
    <span data-space-parents={row.home ? 'listed' : 'home'} className="text-muted-foreground max-w-[30%] min-w-0 shrink truncate text-[11px] font-normal max-[300px]:hidden" title={said}>
      {said}
    </span>
  )
}

export function spaceSettingsButton(row: LevelRow, open: ((path: string[]) => void) | undefined, close: () => void) {
  if (!open) return null
  return (
    <RowButton
      label={`Settings for ${row.name}`}
      icon={Settings}
      data-space-settings={keyOf(row.ids)}
      onPress={() => {
        close()
        open(row.ids)
      }}
    />
  )
}

const tabToSettings = tabToRowButton('[data-focused] [data-space-settings]')

export function spaceSettingsKey(event: KeyboardEvent<HTMLDivElement>) {
  tabToSettings(event)
  // Resume grid navigation from the gear. RowButton already handles Enter, Space and Shift+Tab.
  if (event.key !== 'Tab' && event.target instanceof HTMLElement && event.target.hasAttribute('data-space-settings')) {
    event.currentTarget.focus()
  }
}
