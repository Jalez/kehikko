import { ChevronDown, Map as MapIcon, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { nodeAt, type Space, type SpaceNode } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { branchesTo, crumbsTo, deepestOf, focusIn, foundRows, keyOf, levelKey, levelRows, ROOT_SPACE_NAME, spacesUnder, typeAhead, type LevelRow } from '@/shared/spaces.ts'
import { SORT_WORDS, type PickerSort } from '@/shared/pickerOrder.ts'
import { loadVisits, setSort, usePickerSort, useVisits } from '@/host/pickerStore.ts'
import { bucketOf, headings, sortedTree, spaceLives, worstElsewhere, type Bucket, type SpaceActivity } from '@/host/spaceRecency.ts'
import { ActivityDot } from './Activity.tsx'
import { Hint } from './Hint.tsx'
import { NoOthers } from './Menu.tsx'
import type { FinishDoor } from '@/host/finishClient.ts'
import { FinishedFold, useFinishing } from './SpaceFinished.tsx'
import type { SpaceLifeDoor } from '@/host/spaceLifeClient.ts'
import { DeletedFold, useDeleting } from './SpaceDeleted.tsx'
import { useMoving } from './SpaceMove.tsx'
import type { NewSpaceKehikko, SpaceEditAnswer, SpaceEditAsked } from './spaceEdits.ts'
import { describedBy, LooseCheckouts, useCheckoutRows, useCheckouts, type ReadCheckouts } from './SpaceCheckouts.tsx'
import { SpaceRow, type SpaceRowActions } from './SpaceRow.tsx'

/**
 * The space picker in the bar: one breadcrumb, "Space › Sub-space", in place of the epic and parts pickers it
 * replaced.
 *
 * Its list shows ONE space at a time, and works the same in every one: the space itself on top, then its children
 * grouped under its own time headings. The root space is the project's own, called Root — what was "All spaces"
 * — and its children are the project's top-level spaces; nothing else sets the root apart. Every space is drawn by
 * one component (`SpaceRow`); what an action cannot do to a space is left out of its row by data (the root space
 * cannot be renamed here, finished or marked for deletion). A row that holds spaces has a "go into" control (its
 * count and a chevron); going in shows that space the same way, and the breadcrumb above the list goes back up to
 * any space above it. Each time it opens, the list shows the space above the one you are in (`openingAt`: the root
 * for a top-level space or the root), so your row stands among its siblings; after that, where it shows is plain
 * state the person alone changes (`at`). Nothing scrolls for it.
 *
 * The space the project is on is marked where it stands, by an eye on its own row (in a slot every row keeps, so
 * nothing moves), and it is not a choice: pressing its name or Enter on it does nothing and leaves the list open.
 * A row holding it says so in its name and carries a dot. With several siblings picked, what is current is those
 * (ticked); the space above them stays a choice. "Finish space" and "Delete space…" are on the space gone into,
 * never on a child row. "+ new space…" at the foot makes a space in the space shown.
 *
 * The keyboard is the same at every depth (`levelKey`): Up and Down move, Right goes in, Left goes up, Enter
 * picks, F2 renames; typing a letter jumps to the next row starting with it, and the filter at the top finds
 * spaces at every depth in one flat list, each with the spaces above it. The list never scrolls by itself: only a
 * key that moves the focus brings that row into sight, by the least distance.
 *
 * Each row carries the activity dot (the worst live item of the Inbox record in it or under it), the kehikko in use
 * in it, and its own git checkout in words; the project's other checkouts are at the foot (`SpaceCheckouts.tsx`).
 * Recent sorts the shown space's children by the later of the person's last visit and the last activity by anyone,
 * in the child or under it, and groups them under time headings; Alphabetical is the other order.
 *
 * Every rule is in `src/shared/spaces.ts` and `src/host/spaceRecency.ts`; this draws.
 */

export type { NewSpaceKehikko, SpaceEditAnswer, SpaceEditAsked } from './spaceEdits.ts'

export interface SpacePickerProps {
  tree: readonly SpaceNode[]
  /** The space the project is on, with names; null for none. */
  here: Space | null
  /** The whole project at once: the root space. (So is no space picked.) */
  all: boolean
  project: { id: number; name: string } | null
  onPick(ids: string[], picked?: string[]): void
  onPickAll(): void
  /** Null when the spaces cannot be edited here (no project, or one nothing may be written into). */
  onEdit: ((edit: SpaceEditAsked) => Promise<SpaceEditAnswer>) | null
  /** Whether the list starts open (a test, or a tour step that shows it). */
  defaultOpen?: boolean
  /** The host's sentence when the project's tree of spaces could not be read: said in place of the list. */
  unread?: string | null
  /** The open project's Inbox record, for the dots and for when each space last saw activity. */
  activity?: readonly SpaceActivity[]
  /** Reads the project's git checkouts by space. Absent: nothing is said of them. */
  readCheckouts?: ReadCheckouts | null
  /** For tests: how often they are read again while the list is open. */
  checkoutsEvery?: number
  /** For tests: the clock the time headings are read against. */
  clock?: () => number
  /** For tests: how often the headings are regrouped while the list is open. */
  regroupEvery?: number
  /**
   * The Spaces Map (protocol 2.121.0): a map icon on each row opens that space's map alone, and the list's foot opens
   * the picked spaces' map or every space's. Absent or null where Map and flows are off: no icon, no foot.
   */
  onMap?: ((only: string[][] | null) => void) | null
  /**
   * Finish and Reopen (`checkoutCare.ts`): a finished space folds under "Finished" at the list's foot, with its
   * conversations, and its folder is asked to go. Absent or null: nothing is finished here.
   */
  finishing?: FinishDoor | null
  /**
   * Deleted spaces (`spaceLifecycle.ts`): "Delete space…" only marks a space, which folds under "Deleted" at the list's
   * foot with Restore and Delete permanently…. Absent or null: no Deleted list.
   */
  deleting?: SpaceLifeDoor | null
  /**
   * The name of the kehikko in use in a space (by `keyOf` its path; the root space, the project, is ''), said quietly
   * beside its row. Null for a space with none. Absent: nothing is said.
   */
  kehikkoOf?: ((space: string) => string | null) | null
  /** The project's kehikot, for a new space's kehikko: use one, or a new one made from one. Absent: always a new empty one. */
  kehikot?: readonly { key: string; name: string }[]
}

/** The choice of a new space's kehikko, as the select holds it: '' for a new empty one, `use:<key>`, `from:<key>`. */
export function newSpaceKehikkoOf(value: string): NewSpaceKehikko | undefined {
  if (value.startsWith('use:')) return { use: value.slice(4) }
  if (value.startsWith('from:')) return { from: { kehikko: value.slice(5) } }
  return undefined
}

const NO_KEHIKOT: readonly { key: string; name: string }[] = []

/** A new space asked for: its parent, its name, and its kehikko when one was chosen. */
function createAsked(parent: string[], name: string, choice: string): SpaceEditAsked {
  const kehikko = newSpaceKehikkoOf(choice)
  return { create: { parent, name, ...(kehikko ? { kehikko } : {}) } }
}

/**
 * Beside a new space's name: which kehikko it starts with — a new empty one (the default), one of the project's
 * kehikot, or a new one made from one of them (`newSpaceKehikkoOf`).
 */
function NewSpaceKehikkoSelect({
  value,
  kehikot,
  onChange,
  onEnter,
  onEscape,
}: {
  value: string
  kehikot: readonly { key: string; name: string }[]
  onChange(value: string): void
  onEnter(): void
  onEscape(): void
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLSelectElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') onEnter()
    if (event.key === 'Escape') onEscape()
  }
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      aria-label="the new space's kehikko"
      data-new-space-kehikko=""
      className="border-input bg-background h-6 rounded-md border px-1 text-xs"
    >
      <option value="">its kehikko: a new empty one</option>
      {kehikot.length ? (
        <>
          <optgroup label="use one of this project’s">
            {kehikot.map((one) => (
              <option key={`use:${one.key}`} value={`use:${one.key}`}>
                {one.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="a new one made from">
            {kehikot.map((one) => (
              <option key={`from:${one.key}`} value={`from:${one.key}`}>
                a copy of {one.name}
              </option>
            ))}
          </optgroup>
        </>
      ) : null}
    </select>
  )
}

/** The words of the order switch: the space picker says what Recent means here. */
const ORDER_WORDS: Record<PickerSort, string> = { recent: 'Recent activity', az: 'Alphabetical' }
const ORDERS: readonly PickerSort[] = ['recent', 'az']
const NO_ACTIVITY: readonly SpaceActivity[] = []
const REGROUP_MS = 15_000
const CHECKOUTS_MS = 60_000
const ROOT: readonly string[] = []

/**
 * Where the list opens: the space above the one you are in, so its row and its siblings are in sight — the root for a
 * top-level space and for the root itself. With several siblings picked, the space they are in.
 */
export function openingAt(here: Space | null, all: boolean): readonly string[] {
  if (all || !here) return ROOT
  const ids = here.path.map((step) => step.id)
  return here.picked.length ? ids : ids.slice(0, -1)
}
const NO_HEADINGS: ReadonlyMap<number, Bucket> = new Map()

/** What an empty list says: the host's sentence when the tree could not be read, else that nothing matches or is there yet. */
function NoRows({ unread, filtering, levelName }: { unread: string | null; filtering: boolean; levelName: string }) {
  if (unread) return <p className="text-muted-foreground py-1 pl-7 text-xs" role="alert">{unread}</p>
  return <p className="text-muted-foreground py-1 pl-7 text-xs">{filtering ? 'No space matches.' : `No spaces in ${levelName} yet.`}</p>
}

export function SpacePicker({
  tree,
  here,
  all,
  project,
  onPick,
  onPickAll,
  onEdit,
  defaultOpen = false,
  unread = null,
  activity = NO_ACTIVITY,
  readCheckouts = null,
  checkoutsEvery = CHECKOUTS_MS,
  clock = Date.now,
  regroupEvery = REGROUP_MS,
  onMap = null,
  finishing = null,
  deleting: lifeDoor = null,
  kehikkoOf = null,
  kehikot = NO_KEHIKOT,
}: SpacePickerProps) {
  const projectId = project?.id ?? null
  const [isOpen, setOpen] = useState(defaultOpen)
  /* The map icons close the list as they open the map. */
  const closeList = () => setOpen(false)
  /* The space the list shows (its path; empty for the root space, the project): where it opens (`openingAt`), then
     plain state, the person's alone. */
  const [at, setAt] = useState<readonly string[]>(() => openingAt(here, all))
  const [filter, setFilter] = useState('')
  const [focus, setFocus] = useState(0)
  /** A name being typed: under which parent (a new space) or for which space (a rename). */
  const [naming, setNaming] = useState<{ parent: string[] } | { path: string[] } | null>(null)
  const [name, setName] = useState('')
  /* A new space's kehikko, beside its name: '' a new empty one (`newSpaceKehikkoOf`). */
  const [kehikkoChoice, setKehikkoChoice] = useState('')
  const [arming, setArming] = useState<{ key: string; why: string } | null>(null)
  const [trouble, setTrouble] = useState('')
  const typed = useRef({ text: '', at: 0 })
  const treeRef = useRef<HTMLDivElement | null>(null)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const sort = usePickerSort('epics')
  const visits = useVisits()
  /* The clock the headings read, taken again each time the list opens. */
  const [now, setNow] = useState(clock)
  useEffect(() => {
    if (!isOpen) return
    setNow(clock())
    /* What another window visited since is in it. */
    void loadVisits()
    /* The headings are regrouped while the list stays open: a space active a minute ago becomes "Just now". */
    const tick = setInterval(() => setNow(clock()), regroupEvery)
    return () => clearInterval(tick)
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  /* Finished spaces fold under "Finished" at the list's foot (`SpaceFinished.tsx`). */
  const finished = useFinishing(finishing, onEdit !== null, projectId, isOpen, tree, setTrouble)
  const folded = finished.folded
  /* Deleted spaces fold under "Deleted" beside it (`SpaceDeleted.tsx`). */
  const deleting = useDeleting(lifeDoor, onEdit !== null, projectId, isOpen, tree, setTrouble)
  const checkouts = useCheckouts(projectId, isOpen, readCheckouts, checkoutsEvery)
  const checkoutRows = useCheckoutRows(checkouts, tree)
  const lives = useMemo(() => spaceLives(tree, projectId, visits, activity, now), [tree, projectId, visits, activity, now])

  /* Another project starts where its own place opens. */
  useOnAnotherProject(projectId, () => setAt(openingAt(here, all)))

  /* The root space is current when the whole project is open, and when no space is picked. */
  const atRoot = all || here === null
  const hereIds = useMemo(() => (here && !all ? here.path.map((step) => step.id) : []), [here, all])
  const hereKey = keyOf(hereIds)
  const several = !atRoot && (here?.picked.length ?? 0) > 0
  /* The spaces above the current one: each row of them says it holds it. With several picked, the space they are in too. */
  const holdsHere = useMemo(() => new Set(several ? [...branchesTo(hereIds), hereKey] : atRoot ? [] : branchesTo(hereIds)), [hereIds, hereKey, several, atRoot])
  /* Whether a space is where the project is, and so no choice. With several children picked none is: the space they are in is one press up. */
  const isCurrent = (ids: readonly string[]): boolean => (ids.length === 0 ? atRoot : !atRoot && !several && keyOf(ids) === hereKey)
  /* Every space's children in the chosen order. */
  const ordered = useMemo(() => sortedTree(folded.open, sort, lives), [folded, sort, lives])
  /* The space shown, or the deepest one above it still there when it went away (removed, finished). */
  const level = useMemo(() => deepestOf(folded.open, at), [folded, at])
  const arriving = useLevelKept(level, at, setAt)
  const filtering = filter.trim() !== ''
  const crumbsHere = crumbsTo(folded.open, level)
  const levelName = crumbsHere[crumbsHere.length - 1]!.name
  /* The shown space on top and its children; while filtering, what the filter finds at every depth. */
  const children = useMemo(() => (filtering ? foundRows(folded.open, filter) : levelRows(ordered, level)), [filtering, folded, filter, ordered, level])
  const rows = useMemo<LevelRow[]>(() => (filtering ? children : [{ ids: [...level], name: levelName, children: 0, above: [], head: true }, ...children]), [filtering, children, level, levelName])
  const first = filtering ? 0 : 1
  /* The time headings: under Recent only, never while filtering, and the same rule in every space. */
  const headed = useMemo(() => {
    if (sort !== 'recent' || filtering) return NO_HEADINGS
    const marks = headings(children.map((row) => bucketOf(lives.get(keyOf(row.ids))?.last, now)))
    return new Map([...marks].map(([index, bucket]) => [index + first, bucket]))
  }, [children, sort, filtering, lives, now, first])
  const elsewhere = atRoot ? null : worstElsewhere(lives, tree, hereIds)

  /* Where the focus lands in a space just shown: the child come up out of, else the one that is or holds the
     current space, else the first child; the space itself when it has none. */
  const entry = (ids: readonly string[], from: readonly string[] | null): number => {
    const kids = levelRows(ordered, ids)
    return kids.length ? 1 + focusIn(kids, from, hereIds) : 0
  }
  /* Opening the list puts the focus there, on the row that is or holds where you are. Nothing scrolls for it. */
  useEffect(() => {
    if (isOpen) setFocus(entry(openingAt(here, all), null))
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  /* Show another space: going into a row, or up to a step of the breadcrumb. Only the person's own press does it. */
  const show = (ids: readonly string[]) => {
    arriving.current = null
    const from = ids.length < level.length ? level.slice(0, ids.length + 1) : null
    setAt(ids)
    setFilter('')
    setNaming(null)
    setFocus(entry(ids, from))
    treeRef.current?.focus()
  }

  const pick = (ids: string[], picked?: string[]) => {
    if (isCurrent(ids)) return
    if (ids.length === 0) onPickAll()
    else onPick(ids, picked)
    setOpen(false)
  }

  /* Several siblings: the children of the space the project is on, or the picked ones it has. */
  const pickedHere = atRoot ? [] : (here?.picked ?? [])
  const siblingsOf = (ids: readonly string[]): boolean => !atRoot && ids.length === hereIds.length + 1 && keyOf(ids.slice(0, -1)) === hereKey
  const togglePicked = (id: string) => {
    const next = pickedHere.includes(id) ? pickedHere.filter((one) => one !== id) : [...pickedHere, id]
    onPick(hereIds, next)
  }

  /* A name box gone, the keyboard goes back to the list. */
  const unname = () => {
    setNaming(null)
    treeRef.current?.focus()
  }

  /* What may be done to a space from its row. The root space is the project: it is not renamed, finished or
     marked for deletion here. Finish and Delete space… are on the space gone into only. */
  const actionsOf = (row: LevelRow, head: boolean): SpaceRowActions | null => {
    if (!onEdit) return null
    const key = keyOf(row.ids)
    const out: SpaceRowActions = {
      add: () => {
        setNaming({ parent: row.ids })
        setName('')
        setKehikkoChoice('')
      },
    }
    if (!row.ids.length) return out
    out.rename = () => {
      setNaming({ path: row.ids })
      setName(row.name)
    }
    if (!head) return out
    if (finished.door) out.finish = () => finished.finish(row.ids)
    out.move = moving.action(key)
    out.remove = { armed: arming?.key === key, press: () => void remove(row.ids) }
    return out
  }

  /* A key that moves the focus brings that row into sight, by the least distance; nothing else scrolls the list. */
  const moveFocus = (index: number) => {
    setFocus(index)
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-row="${index}"]`)?.scrollIntoView?.({ block: 'nearest' }))
  }

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (naming) return
    if (event.key === 'F2') {
      const row = rows[focus]
      const rename = row ? actionsOf(row, !filtering && focus === 0)?.rename : undefined
      if (rename) {
        event.preventDefault()
        rename()
      }
      return
    }
    const move = levelKey(rows, focus, event.key, !filtering && level.length > 0)
    if (move) {
      event.preventDefault()
      if ('pick' in move) return pick(move.pick)
      if ('into' in move) return show(move.into)
      if ('up' in move) return show(level.slice(0, -1))
      return moveFocus(move.focus)
    }
    if (event.key.length === 1 && /\S/.test(event.key) && !event.metaKey && !event.ctrlKey) {
      const now = Date.now()
      typed.current = { text: now - typed.current.at < 700 ? typed.current.text + event.key : event.key, at: now }
      moveFocus(typeAhead(rows, typed.current.text.length > 1 ? focus - 1 : focus, typed.current.text))
    }
  }

  const submit = async () => {
    if (!naming || !onEdit) return
    const said = name.trim()
    if (!said) return
    const answer = await onEdit('parent' in naming ? createAsked(naming.parent, said, kehikkoChoice) : { rename: { path: naming.path, name: said } })
    if (answer.outcome === 'changed' || answer.outcome === 'unchanged') {
      unname()
      setName('')
      setTrouble('')
    } else setTrouble(answer.why)
  }

  const remove = async (ids: string[]) => {
    if (!onEdit) return
    const key = keyOf(ids)
    const armed = arming?.key === key
    const answer = await onEdit({ remove: { path: ids, confirm: armed } })
    if (answer.outcome === 'confirm') setArming({ key, why: answer.why })
    else if (answer.outcome === 'changed') {
      setArming(null)
      setTrouble('')
    } else setTrouble(answer.why)
  }

  /* "Move to…" on the space gone into (`SpaceMove.tsx`): the list stays on the moved space, where it is now. */
  const moving = useMoving(onEdit, folded.open, setTrouble, (path) => {
    arriving.current = keyOf(path)
    /* The destination pressed is about to go: focus stays in the list, so the list stays open where it is. */
    treeRef.current?.focus()
    setAt(path)
    setFocus(0)
  })

  /* Which heading each row sits under: the last one opened above it. */
  const headingIds = useMemo(() => {
    const out = new Map<number, string>()
    let current: string | undefined
    rows.forEach((_, index) => {
      if (headed.has(index)) current = `space-heading-${index}`
      if (current) out.set(index, current)
    })
    return out
  }, [rows, headed])

  const crumbs = atRoot ? (project ? [ROOT_SPACE_NAME] : []) : here!.path.map((step) => step.name || step.id)
  const label = !project
    ? 'no project is open, so there are no spaces'
    : tree.length === 0
      ? 'this project has no spaces yet — open this to make one'
      : atRoot
        ? `the space every module on this kehikko works in: ${ROOT_SPACE_NAME}, the whole project`
        : `the space every module on this kehikko works in: ${crumbs.join(' › ')}`
  /* The tree is nothing but the space the project is on. */
  const noOthers = !atRoot && !several && tree.length === 1 && hereIds.length === 1 && tree[0]!.id === hereIds[0] && tree[0]!.children.length === 0

  const nameBox = (placeholder: string | undefined, label: string, tour: boolean, className: string) => (
    <Input
      autoFocus
      value={name}
      onChange={(event) => setName(event.target.value)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') void submit()
        if (event.key === 'Escape') unname()
      }}
      placeholder={placeholder}
      aria-label={label}
      data-tour={tour ? 'space-form' : undefined}
      className={className}
    />
  )

  /* Which kehikko the new space starts with: one space has one kehikko, and its maker chooses it. */
  const kehikkoSelect = (
    <NewSpaceKehikkoSelect value={kehikkoChoice} kehikot={kehikot} onChange={setKehikkoChoice} onEnter={() => void submit()} onEscape={unname} />
  )

  const drawRow = (row: LevelRow, index: number) => {
    const key = keyOf(row.ids)
    const head = !filtering && index === 0
    const node = row.ids.length ? nodeAt(tree, row.ids) : null
    const sibling = siblingsOf(row.ids)
    const renaming = !!naming && 'path' in naming && keyOf(naming.path) === key
    /* A new space's name box stands under the space it goes in: the head's for "new space…" at the foot too. */
    const adding = !!naming && 'parent' in naming && keyOf(naming.parent) === key
    const armedWhy = arming?.key === key ? arming.why : null
    return (
      <SpaceRow
        key={key}
        row={row}
        index={index}
        head={head}
        focused={index === focus}
        current={isCurrent(row.ids)}
        holdsCurrent={holdsHere.has(key)}
        sibling={sibling}
        ticked={sibling && pickedHere.includes(row.ids[row.ids.length - 1]!)}
        under={node ? spacesUnder(node) : 0}
        life={lives.get(key)}
        now={now}
        bucket={headed.get(index)}
        describedBy={describedBy(headingIds.get(index), checkoutRows, row.ids)}
        kehikko={kehikkoOf?.(key) ?? null}
        checkouts={checkoutRows}
        actions={actionsOf(row, head)}
        map={
          onMap
            ? () => {
                closeList()
                onMap(row.ids.length ? [row.ids] : null)
              }
            : null
        }
        editor={renaming ? nameBox(undefined, "the space's name", false, 'h-6 flex-1 text-xs') : null}
        after={
          <>
            {armedWhy ? <p className="text-muted-foreground px-6 pb-1 text-[11px]">{armedWhy}</p> : null}
            {moving.targets(row)}
            {adding ? (
              <div className="flex flex-col gap-1 py-0.5 pl-6">
                {nameBox(`A space in ${row.name}`, "the new space's name", true, 'h-6 text-xs')}
                {kehikkoSelect}
              </div>
            ) : null}
          </>
        }
        /* The tour's "a space inside a space" points at the + of the first space in the list. */
        tourAdd={index === first}
        onPick={() => pick(row.ids)}
        onInto={() => show(row.ids)}
        onTicked={() => togglePicked(row.ids[row.ids.length - 1]!)}
        onHover={() => setFocus(index)}
      />
    )
  }

  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        /* Only opening starts it where the project is: a close asked while it is open changes nothing until it opens again. */
        if (next && !isOpen) setAt(openingAt(here, all))
        setOpen(next)
        if (!next) {
          arriving.current = null
          setFilter('')
          setNaming(null)
          setArming(null)
          moving.close()
          setTrouble('')
        }
      }}
    >
      <Hint label={label} align="start">
        <span className="inline-flex min-w-16 shrink-[20] max-[480px]:min-w-12 max-[400px]:min-w-5">
          <PopoverTrigger asChild disabled={!project}>
            <Button
              variant="ghost"
              size="sm"
              aria-label="the space this project is on"
              data-tour="space"
              disabled={!project}
              className="h-6 max-w-96 min-w-6 shrink gap-1 px-1.5 text-xs disabled:pointer-events-none"
            >
              <nav aria-label="space" className="flex min-w-0 items-center gap-0.5">
                {crumbs.length === 0 ? (
                  <span className="text-muted-foreground truncate">no project</span>
                ) : (
                  crumbs.map((crumb, index) => (
                    <span key={`${index}-${crumb}`} className="flex min-w-0 items-center gap-0.5">
                      {index > 0 ? <span className="text-muted-foreground shrink-0">›</span> : null}
                      <span className={index === crumbs.length - 1 ? 'min-w-0 truncate' : 'text-muted-foreground min-w-0 truncate max-[640px]:hidden'}>
                        {crumb}
                      </span>
                    </span>
                  ))
                )}
                {several && here!.picked.length > 1 ? <span className="text-muted-foreground shrink-0">({here!.picked.length})</span> : null}
              </nav>
              {/* Another space holds something: said on the closed control, so it is not found only by opening the list. */}
              {elsewhere ? <ActivityDot state={elsewhere} what="another space" /> : null}
              {project ? <ChevronDown className="text-muted-foreground size-3 shrink-0 max-[640px]:hidden" /> : null}
            </Button>
          </PopoverTrigger>
        </span>
      </Hint>
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-96 max-w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto p-1"
        data-space-picker
        /* Typing is finding a space, whatever stands above the box. */
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          filterRef.current?.focus()
        }}
      >
        <Input
          ref={filterRef}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value)
            setFocus(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault()
              if (event.key === 'Enter' && filtering && rows[0]) return pick(rows[0].ids)
              treeRef.current?.focus()
            }
          }}
          placeholder="Find a space"
          aria-label="find a space"
          data-space-filter
          className="mb-1 h-7 text-xs"
        />
        {spacesUnder({ id: '', name: '', children: [...tree] }) > 1 ? <OrderSwitch sort={sort} /> : null}
        {/* The spaces above the one shown, from the root — the project, by its name: each goes back up to it. */}
        {level.length && !filtering ? (
          <nav aria-label="the spaces above this list" data-space-crumbs className="flex min-w-0 items-center gap-0.5 px-2 pt-0.5 text-xs">
            {crumbsHere.slice(0, -1).map((crumb, index) => (
              <span key={keyOf(crumb.ids)} className="flex min-w-0 shrink items-center gap-0.5">
                {index > 0 ? <span className="text-muted-foreground shrink-0">›</span> : null}
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground min-w-0 truncate"
                  aria-label={`back up to ${crumb.name}`}
                  data-space-crumb={keyOf(crumb.ids)}
                  onClick={() => show(crumb.ids)}
                >
                  {crumb.name}
                </button>
              </span>
            ))}
            <span className="text-muted-foreground shrink-0">›</span>
          </nav>
        ) : null}
        <div
          ref={treeRef}
          role="listbox"
          aria-label={filtering ? 'spaces found' : `${levelName} and the spaces in it`}
          tabIndex={0}
          aria-activedescendant={rows[focus] ? `space-row-${keyOf(rows[focus]!.ids)}` : undefined}
          onKeyDown={onKey}
          data-space-list={filtering ? undefined : keyOf(level)}
          /* In a low window the list leaves room for what stands under it, the other checkouts among it, so that
             nothing has to scroll when they come. */
          className="max-h-[min(50vh,max(4rem,calc(100vh-15.5rem)))] overflow-auto outline-none"
        >
          {rows.map(drawRow)}
          {rows.length === first ? (
            <NoRows unread={unread} filtering={filtering} levelName={levelName} />
          ) : null}
        </div>
        {noOthers && !filter ? <NoOthers>No other spaces.</NoOthers> : null}
        {onEdit ? (
          <button
            type="button"
            className="hover:bg-accent text-muted-foreground mt-1 flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs"
            onClick={() => {
              setFilter('')
              setNaming({ parent: [...level] })
              setName('')
            }}
            data-tour="new-space"
          >
            <Plus className="size-3" /> new space…
          </button>
        ) : null}
        <FinishedFold finishing={finished} pick={pick} />
        <DeletedFold deleting={deleting} />
        <LooseCheckouts all={checkouts} nameOf={checkoutRows?.nameOf} />
        <MapFoot onMap={onMap} spaces={tree.length} here={hereIds} picked={pickedHere} close={closeList} />
        {trouble ? (
          <p role="alert" className="text-destructive px-2 py-1 text-[11px]">
            {trouble}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

/** The order switch at the list's top: Recent activity or Alphabetical, remembered (`PickerSorts`, its `epics` entry). */
function OrderSwitch({ sort }: { sort: PickerSort }) {
  return (
    <div
      role="radiogroup"
      aria-label="order of spaces"
      data-space-order
      className="bg-muted mb-1 flex gap-0.5 rounded-md p-0.5"
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const next = sort === 'recent' ? 'az' : 'recent'
        void setSort('epics', next).catch(() => undefined)
        event.currentTarget.querySelector<HTMLElement>(`[data-order="${next}"]`)?.focus()
      }}
    >
      {ORDERS.map((one) => (
        <button
          key={one}
          type="button"
          role="radio"
          aria-checked={sort === one}
          tabIndex={sort === one ? 0 : -1}
          data-order={one}
          title={one === 'recent' ? 'the latest visit or activity first, under time headings' : SORT_WORDS.az.says}
          onClick={() => {
            if (one !== sort) void setSort('epics', one).catch(() => undefined)
          }}
          className={`flex min-w-0 flex-1 items-center justify-center truncate rounded-sm px-2 py-0.5 text-[11px] ${sort === one ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'}`}
        >
          {ORDER_WORDS[one]}
        </button>
      ))}
      <span role="status" className="sr-only">
        spaces ordered {sort === 'recent' ? 'by recent activity' : 'alphabetically'}
      </span>
    </div>
  )
}

/** The list's foot (protocol 2.121.0): the picked spaces on the map, or every space. Nothing where Map and flows are off. */
function MapFoot({ onMap, spaces, here, picked: ids, close }: { onMap: ((only: string[][] | null) => void) | null; spaces: number; here: readonly string[]; picked: readonly string[]; close(): void }) {
  if (!onMap || spaces === 0) return null
  const picked = ids.map((id) => [...here, id])
  return (
    <button
      type="button"
      className="hover:bg-accent mt-1 flex w-full items-center gap-1.5 rounded-sm border-t px-2 py-1 text-left text-xs"
      data-space-map-foot
      onClick={() => {
        close()
        onMap(picked.length ? picked : null)
      }}
    >
      <MapIcon aria-hidden className="size-3" />
      <span className="flex-1">{picked.length ? `Show the ${picked.length} picked on the map` : 'Show all spaces on the map'}</span>
      <kbd className="text-muted-foreground text-[10px]">M</kbd>
    </button>
  )
}


/**
 * Where the list is when the space it shows went away (removed, finished): the deepest space above it still there; a
 * space that comes back (reopened) does not pull the list back into it. A space just moved (its path put in the ref
 * this answers) is not given up on before the tree that has it where it went arrives.
 */
function useLevelKept(level: readonly string[], at: readonly string[], setAt: (path: readonly string[]) => void) {
  const arriving = useRef<string | null>(null)
  useEffect(() => {
    /* While a move is arriving, a render from before it (the list still on the old path) gives nothing up either. */
    if (arriving.current !== null) {
      if (arriving.current === keyOf(at) && level.length === at.length) arriving.current = null
      return
    }
    if (level.length < at.length) setAt(level)
  }, [level, at]) // eslint-disable-line react-hooks/exhaustive-deps
  return arriving
}

/** `start` when the project becomes another one: a project read again, or briefly not known, is the same one, and the list stays where it is. */
function useOnAnotherProject(projectId: number | null, start: () => void) {
  const last = useRef(projectId)
  useEffect(() => {
    if (projectId === null || projectId === last.current) return
    last.current = projectId
    start()
  }, [projectId]) // eslint-disable-line react-hooks/exhaustive-deps
}
