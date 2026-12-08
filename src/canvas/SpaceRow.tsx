import { Check, ChevronRight, Eye, FolderInput, Pencil, Plus, Workflow, X } from 'lucide-react'
import type { ReactNode } from 'react'

import { Checkbox } from '@/components/ui/checkbox.tsx'
import { BUCKET_WORDS, lifeWords, type Bucket, type SpaceLife } from '@/host/spaceRecency.ts'
import { PARENT_WORDS } from '@/shared/orchestrator.ts'
import { keyOf, type LevelRow } from '@/shared/spaces.ts'
import { ActivityDot } from './Activity.tsx'
import { RowCheckouts, type CheckoutRows } from './SpaceCheckouts.tsx'

/**
 * One space in the space picker's list, and the ONLY way a space is drawn there: the space the list shows (its
 * head, the root space — the project — included) and each of its children alike. What differs is data: the head
 * is not gone into and stands above its children; an action that cannot apply to a space is absent from its
 * `actions` (the root space has no rename, Finish or Delete), never a second component.
 */

/** What may be done to a space from its row. Each absent where it does not apply. */
export interface SpaceRowActions {
  add?: () => void
  rename?: () => void
  /** "Finish space": only on the space gone into, never on the root. */
  finish?: () => void
  /** "Move to…": only on the space gone into, never on the root; opens the destinations under the row. */
  move?: { open: boolean; press(): void }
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
  index: number
  /** The space the list shows, above its children: it is where the list is, so it has no way in. */
  head: boolean
  focused: boolean
  current: boolean
  holdsCurrent: boolean
  /** A child of the space the project is on: a checkbox for picking several, and whether it is ticked. */
  sibling: boolean
  ticked: boolean
  under: number
  life: SpaceLife | undefined
  now: number
  /** The time heading this row opens, if it opens one. */
  bucket: Bucket | undefined
  describedBy: string | undefined
  /** The name of the kehikko in use in the space; null for none. */
  kehikko: string | null
  checkouts: CheckoutRows | null
  /** Null where nothing may be edited. */
  actions: SpaceRowActions | null
  /** A rename box in place of the name, while one is typed. */
  editor: ReactNode
  /** What stands under the row: the sentence of an armed removal, a new space's name box. */
  after: ReactNode
  /** Whether the tour points at its + (the first row). */
  tourAdd: boolean
  onPick(): void
  onInto(): void
  onTicked(): void
  onHover(): void
}

export function SpaceRow(props: SpaceRowProps) {
  const { row, index, head, focused, current, life, now, bucket } = props
  const key = keyOf(row.ids)
  const said = lifeWords(life, now)
  /* A row stands for its whole subtree: its dot is the worst inside it too. */
  const dot = life?.markBelow ?? null
  return (
    <div>
      {bucket ? (
        <div id={`space-heading-${index}`} aria-hidden data-space-heading={bucket} className="text-muted-foreground px-2 pt-1.5 pb-0.5 pl-4 text-[10px] font-medium tracking-wide uppercase">
          {BUCKET_WORDS[bucket]}
        </div>
      ) : null}
      <div
        id={`space-row-${key}`}
        aria-describedby={props.describedBy}
        role="option"
        aria-selected={current || (props.sibling && props.ticked)}
        aria-current={current ? 'location' : undefined}
        data-row={index}
        data-space-row={key}
        data-space-head={head || undefined}
        data-focused={focused || undefined}
        className={`group flex items-center gap-1 rounded-sm py-0.5 pr-1 text-xs ${head ? 'pl-1' : 'pl-3'} ${!focused ? '' : current ? 'ring-ring/60 ring-1 ring-inset' : 'bg-accent'} ${current || head ? 'font-medium' : ''}`}
        /* The current one is not a choice, so the pointer does not light it up. */
        onMouseEnter={() => {
          if (!current) props.onHover()
        }}
      >
        {/* Where you are: an eye in a slot every row keeps, so marking one moves nothing. */}
        <span className="flex size-3 shrink-0 items-center justify-center" title={current ? 'You are here' : undefined} data-space-here={current || undefined}>
          {current ? <Eye aria-hidden className="text-primary size-3" /> : null}
        </span>
        {props.sibling ? <Checkbox checked={props.ticked} onCheckedChange={props.onTicked} aria-label={`pick ${row.name} beside its siblings`} data-space-check /> : null}
        {props.editor ? (
          props.editor
        ) : current ? (
          <span className="min-w-0 flex-1 cursor-default truncate select-none" title={said || undefined}>
            {row.name}
          </span>
        ) : (
          <button type="button" tabIndex={-1} className="min-w-0 flex-1 truncate text-left" title={said || undefined} onClick={props.onPick}>
            {row.name}
          </button>
        )}
        {row.above.length && !props.editor ? (
          <span className="text-muted-foreground max-w-[45%] min-w-0 shrink truncate text-[11px] font-normal" data-space-where title={`in ${row.above.join(' › ')}`}>
            in {row.above.join(' › ')}
          </span>
        ) : null}
        {props.editor ? null : <KehikkoInUse name={props.kehikko} space={row.name} />}
        <RowCheckouts rows={props.checkouts} ids={row.ids} open={false} />
        {dot ? <ActivityDot state={dot} what={dot === life?.mark ? row.name : `inside ${row.name}`} /> : null}
        {props.actions && !props.editor ? <RowActions actions={props.actions} name={row.name} tourAdd={props.tourAdd} /> : null}
        {head ? null : (
          /* Into the space: its children, the same way, and its own Finish and Mark for deletion. Every space has one;
             its count says how many spaces are under it, when there are any. */
          <button
            type="button"
            tabIndex={-1}
            aria-label={`go into ${row.name}${props.under ? `, ${props.under} space${props.under === 1 ? '' : 's'} under it` : ''}${props.holdsCurrent ? ' (contains the current space)' : ''}`}
            title={props.under ? `${props.under} space${props.under === 1 ? '' : 's'} under it` : `Go into ${row.name}`}
            className="text-muted-foreground hover:text-foreground relative flex shrink-0 items-center tabular-nums"
            onClick={props.onInto}
            data-space-into
          >
            {/* In a very narrow window the count gives its room to the name; it is still in the arrow's name. */}
            {props.under ? <span className="max-[300px]:hidden">{props.under}</span> : null}
            <ChevronRight aria-hidden className="size-3" />
            {props.holdsCurrent ? <span aria-hidden data-space-holds-current className="bg-primary absolute -top-px -right-px size-1.5 rounded-full" /> : null}
          </button>
        )}
      </div>
      {props.after}
    </div>
  )
}

/** A row's own actions, shown under the pointer or the keyboard: each only when it applies to this space. */
function RowActions({ actions, name, tourAdd }: { actions: SpaceRowActions; name: string; tourAdd: boolean }) {
  const { add, rename, finish, move, remove, parent } = actions
  return (
    <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-data-[focused]:flex">
      {add ? (
        <button type="button" tabIndex={-1} aria-label={`add a space under ${name}`} title="Add a space under it" data-tour={tourAdd ? 'space-add' : undefined} data-space-add onClick={add}>
          <Plus className="size-3" />
        </button>
      ) : null}
      {rename ? (
        <button type="button" tabIndex={-1} aria-label={`rename ${name}`} title="Rename" onClick={rename}>
          <Pencil className="size-3" />
        </button>
      ) : null}
      {finish ? (
        <button type="button" tabIndex={-1} aria-label={`finish ${name}`} title="Finish space: fold it away and remove its folder when nothing would be lost" data-space-finish onClick={finish}>
          <Check className="size-3" />
        </button>
      ) : null}
      {parent ? (
        <button
          type="button"
          tabIndex={-1}
          role="switch"
          aria-checked={parent.on}
          aria-label={`${parent.name}: ${PARENT_WORDS.switchOn.toLowerCase()}`}
          title={parent.on ? `${PARENT_WORDS.switchOn}: on. Press to turn it off.` : PARENT_WORDS.switchOff(parent.name)}
          className={parent.on ? 'text-emerald-600' : 'text-muted-foreground'}
          data-space-parent={parent.on ? 'on' : 'off'}
          onClick={parent.press}
        >
          <Workflow className="size-3" />
        </button>
      ) : null}
      {move ? (
        <button type="button" tabIndex={-1} aria-label={`move ${name} to another space`} aria-expanded={move.open} title="Move to…" data-space-move onClick={move.press}>
          <FolderInput className="size-3" />
        </button>
      ) : null}
      {remove ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={remove.armed ? `really delete ${name}` : `delete ${name}`}
          title={remove.armed ? 'Press again to delete it' : 'Delete space…'}
          className={remove.armed ? 'text-destructive' : ''}
          data-space-remove
          onClick={remove.press}
        >
          <X className="size-3" />
        </button>
      ) : null}
    </span>
  )
}

/**
 * The kehikko in use in a space, beside it: muted text, never a link, and nothing when the space has none. The space's
 * name wins the room: this takes at most a fifth of it, truncates first, and is left out in a narrow window.
 */
function KehikkoInUse({ name, space }: { name: string | null; space: string }) {
  if (!name) return null
  return (
    <bdi data-space-kehikko className="text-muted-foreground max-w-[20%] min-w-0 shrink-[10] truncate text-[11px] font-normal max-[480px]:hidden" title={`The kehikko in use in ${space}: ${name}`}>
      {name}
    </bdi>
  )
}
