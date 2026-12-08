import { ChevronDown, ChevronRight, Layers, Map as MapIcon, Pencil, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { nodeAt, type Space, type SpaceNode } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button.tsx'
import { Checkbox } from '@/components/ui/checkbox.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import {
  branchesTo,
  breadcrumb,
  crumbsTo,
  deepestOf,
  focusIn,
  foundRows,
  keyOf,
  levelKey,
  levelRows,
  spacesUnder,
  typeAhead,
} from '@/shared/spaces.ts'
import { SORT_WORDS, type PickerSort } from '@/shared/pickerOrder.ts'
import { loadVisits, setSort, usePickerSort, useVisits } from '@/host/pickerStore.ts'
import {
  BUCKET_WORDS,
  bucketOf,
  headings,
  lifeWords,
  sortedTree,
  spaceLives,
  worstElsewhere,
  type Bucket,
  type SpaceActivity,
} from '@/host/spaceRecency.ts'
import { ActivityDot } from './Activity.tsx'
import { Hint } from './Hint.tsx'
import { CurrentPlace, NoOthers } from './Menu.tsx'
import type { FinishDoor } from '@/host/finishClient.ts'
import { FinishedFold, RowFinish, useFinishing } from './SpaceFinished.tsx'
import { CurrentCheckouts, describedBy, LooseCheckouts, RowCheckouts, useCheckoutRows, useCheckouts, type ReadCheckouts } from './SpaceCheckouts.tsx'

/**
 * The space picker in the bar: one breadcrumb, "Project › Space › Sub-space", in place of the epic and
 * parts pickers it replaced.
 *
 * Its list shows ONE space at a time, and works the same in every one: the space's children, grouped
 * under its own time headings. The root space is the project, named as the project, and its children
 * are the project's top-level spaces; nothing else sets the root apart. A row that holds spaces has a
 * "go into" control (its count and a chevron); going in shows that space's children the same way, and
 * the breadcrumb above the list — from the project down to the space shown — goes back up to any step.
 * The list opens on the root each time; where it shows is plain state the person alone changes
 * (`at`), never derived from the selection. The current space stays findable: the bar shows its path,
 * its row is marked, and a row holding it says so in its name and carries a dot. The keyboard is the
 * same at every depth (`levelKey`): Up and Down move, Right goes in, Left goes up, Enter picks; typing
 * a letter jumps to the next row starting with it, and the filter at the top finds spaces at every
 * depth in one flat list, each with the spaces above it.
 *
 * Each row can add a space under it, be renamed and be removed (armed: the second press, with the
 * server's own sentence of what goes). The children of the space the project is on carry checkboxes:
 * several siblings picked at once, which is what picking several parts was.
 *
 * Each row carries the activity dot the epic and part rows had (the worst live item of the Inbox
 * record in it, and of everything under it: a row stands for its subtree), and the list is ordered by a
 * switch at its top, Recent activity or Alphabetical — the choice the epic picker kept (`PickerSorts`,
 * its `epics` entry). Recent sorts the shown space's children by the later of the person's last visit
 * and the last activity by anyone, in the child or under it, and groups them under time headings.
 *
 * What the project is on stands apart at the top (`CurrentPlace` in `Menu.tsx`): its path, its dot and
 * its own actions, and nothing to press on it. In the list the current space keeps its place, its way in
 * and its actions, and is not a choice: pressing its name or Enter on it does nothing and leaves the list
 * open. "All spaces" is only in the list when it is not what is open. With several siblings picked, what
 * is current is those; the space above them stays a choice, one press up to the whole of it. "+ new
 * space…" at the foot makes a space in the space shown.
 *
 * A space's own git checkout stands beside it in words, and the project's other ones at the foot
 * (`SpaceCheckouts.tsx`): read while the list is open, never waited for.
 *
 * Every rule is in `src/shared/spaces.ts` and `src/host/spaceRecency.ts`; this draws.
 */

export type SpaceEditAsked =
  | { create: { parent: string[]; name: string } }
  | { rename: { path: string[]; name: string } }
  | { remove: { path: string[]; confirm?: boolean } }

/** What the server said to an edit: whether it changed, and its sentence when not. */
export interface SpaceEditAnswer {
  outcome: string
  why: string
  path: string[] | null
}

export interface SpacePickerProps {
  tree: readonly SpaceNode[]
  /** The space the project is on, with names; null for none. */
  here: Space | null
  /** "All spaces": the whole project at once. */
  all: boolean
  project: { id: number; name: string } | null
  onPick(ids: string[], picked?: string[]): void
  onPickAll(): void
  /** Null when the spaces cannot be edited here (no project, or one nothing may be written into). */
  onEdit: ((edit: SpaceEditAsked) => Promise<SpaceEditAnswer>) | null
  /** Whether the list starts open (a test, or a tour step that shows it). */
  defaultOpen?: boolean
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
   * The name of the kehikko in use in a space (by `keyOf` its path; the root space, the project, is ''), said quietly
   * beside its row and beside the space shown in the breadcrumb. Null for a space with none. Absent: nothing is said.
   */
  kehikkoOf?: ((space: string) => string | null) | null
}

/** The words of the order switch: the space picker says what Recent means here. */
const ORDER_WORDS: Record<PickerSort, string> = { recent: 'Recent activity', az: 'Alphabetical' }
const ORDERS: readonly PickerSort[] = ['recent', 'az']
const NO_ACTIVITY: readonly SpaceActivity[] = []
const REGROUP_MS = 15_000
const CHECKOUTS_MS = 60_000
const ROOT: readonly string[] = []

/** Where an edit was begun: on a row of the list (or the list's own foot), or in the block of the current space. */
type At = 'list' | 'current'


export function SpacePicker({
  tree,
  here,
  all,
  project,
  onPick,
  onPickAll,
  onEdit,
  defaultOpen = false,
  activity = NO_ACTIVITY,
  readCheckouts = null,
  checkoutsEvery = CHECKOUTS_MS,
  clock = Date.now,
  regroupEvery = REGROUP_MS,
  onMap = null,
  finishing = null,
  kehikkoOf = null,
}: SpacePickerProps) {
  const projectId = project?.id ?? null
  const [isOpen, setOpen] = useState(defaultOpen)
  /* The map icons close the list as they open the map. */
  const closeList = () => setOpen(false)
  /* The space the list shows (its path; empty for the root space, the project): plain state, the person's alone,
     the root each time the list opens and never derived from the space the project is on. */
  const [at, setAt] = useState<readonly string[]>(ROOT)
  const [filter, setFilter] = useState('')
  const [focus, setFocus] = useState(0)
  /** A name being typed: under which parent (a new space) or for which space (a rename), and where its box is. */
  const [naming, setNaming] = useState<({ parent: string[] } | { path: string[] }) & { at: At } | null>(null)
  const [name, setName] = useState('')
  const [arming, setArming] = useState<{ key: string; why: string; at: At } | null>(null)
  const [trouble, setTrouble] = useState('')
  const typed = useRef({ text: '', at: 0 })
  const treeRef = useRef<HTMLDivElement | null>(null)
  const filterRef = useRef<HTMLInputElement | null>(null)
  const currentRef = useRef<HTMLDivElement | null>(null)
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
  const checkouts = useCheckouts(projectId, isOpen, readCheckouts, checkoutsEvery)
  const checkoutRows = useCheckoutRows(checkouts, tree)
  const lives = useMemo(() => spaceLives(tree, projectId, visits, activity, now), [tree, projectId, visits, activity, now])

  /* Another project starts at its root too. */
  useEffect(() => setAt(ROOT), [projectId])

  const hereIds = useMemo(() => (here ? here.path.map((step) => step.id) : []), [here])
  const hereKey = keyOf(hereIds)
  /* The branches above the current space: when one is closed it says it holds the space. */
  const several = (here?.picked.length ?? 0) > 0
  const holdsHere = useMemo(() => new Set(several ? [...branchesTo(hereIds), hereKey] : branchesTo(hereIds)), [hereIds, hereKey, several])
  /* Whether a row is what is open, and so no choice. With several children picked none is: the space they are in is one press up. */
  const isCurrent = (ids: readonly string[]): boolean => here !== null && !several && keyOf(ids) === hereKey
  /* Every space's children in the chosen order. */
  const ordered = useMemo(() => sortedTree(folded.open, sort, lives), [folded, sort, lives])
  /* The space shown, or the deepest one above it still there when it went away (removed, finished). */
  const level = useMemo(() => deepestOf(folded.open, at), [folded, at])
  const levelKeyed = keyOf(level)
  const filtering = filter.trim() !== ''
  /* The shown space's children; while filtering, what the filter finds at every depth. */
  const rows = useMemo(() => (filtering ? foundRows(folded.open, filter) : levelRows(ordered, level)), [filtering, folded, filter, ordered, level])
  /* The time headings: under Recent only, and never while filtering. The same rule in every space. */
  const headed = useMemo(
    () => (sort === 'recent' && !filtering ? headings(rows.map((row) => bucketOf(lives.get(keyOf(row.ids))?.last, now))) : new Map<number, Bucket>()),
    [rows, sort, filtering, lives, now],
  )
  const crumbsHere = crumbsTo(project?.name ?? '', folded.open, level)
  const levelName = crumbsHere[crumbsHere.length - 1]!.name
  const elsewhere = all ? null : worstElsewhere(lives, tree, hereIds)

  /* Opening the list puts the focus on the row that is or holds the current space. */
  useEffect(() => {
    if (!isOpen) return
    setFocus(focusIn(rows, null, hereIds))
  }, [isOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  /* Show another space: going into a row, or up to a step of the breadcrumb. Only the person's own press does it.
     The keyboard stays in the list, on the space come up out of, or the one holding the current space. */
  const show = (ids: readonly string[]) => {
    const from = ids.length < level.length ? level.slice(0, ids.length + 1) : null
    setAt(ids)
    setFilter('')
    setNaming(null)
    setFocus(focusIn(levelRows(ordered, ids), from, hereIds))
    treeRef.current?.focus()
  }

  const pick = (ids: string[], picked?: string[]) => {
    if (isCurrent(ids)) return
    onPick(ids, picked)
    setOpen(false)
  }

  /* Several siblings: the children of the space the project is on, or the picked ones it has. */
  const pickedHere = here?.picked ?? []
  const siblingsOf = (ids: readonly string[]): boolean => !!here && ids.length === hereIds.length + 1 && keyOf(ids.slice(0, -1)) === hereKey
  const togglePicked = (id: string) => {
    const next = pickedHere.includes(id) ? pickedHere.filter((one) => one !== id) : [...pickedHere, id]
    onPick(hereIds, next)
  }

  const rename = (path: string[], was: string, at: At) => {
    setNaming({ path, at })
    setName(was)
  }
  /* A name box gone, the keyboard goes back to where it was begun. */
  const unname = () => {
    const at = naming?.at
    setNaming(null)
    if (at === 'current') currentRef.current?.querySelector<HTMLElement>('[data-current-rename]')?.focus()
    else treeRef.current?.focus()
  }

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (naming) return
    if (event.key === 'F2') {
      const at = rows[focus]
      if (at && onEdit) {
        event.preventDefault()
        rename(at.ids, at.name, 'list')
      }
      return
    }
    const move = levelKey(rows, focus, event.key, !filtering && level.length > 0)
    if (move) {
      event.preventDefault()
      if ('pick' in move) return pick(move.pick)
      if ('into' in move) return show(move.into)
      if ('up' in move) return show(level.slice(0, -1))
      setFocus(move.focus)
      return
    }
    if (event.key.length === 1 && /\S/.test(event.key) && !event.metaKey && !event.ctrlKey) {
      const now = Date.now()
      typed.current = { text: now - typed.current.at < 700 ? typed.current.text + event.key : event.key, at: now }
      setFocus(typeAhead(rows, typed.current.text.length > 1 ? focus - 1 : focus, typed.current.text))
    }
  }

  useEffect(() => {
    const row = treeRef.current?.querySelector<HTMLElement>(`[data-row="${focus}"]`)
    row?.scrollIntoView?.({ block: 'nearest' })
  }, [focus])

  const submit = async () => {
    if (!naming || !onEdit) return
    const said = name.trim()
    if (!said) return
    const answer = await onEdit('parent' in naming ? { create: { parent: naming.parent, name: said } } : { rename: { path: naming.path, name: said } })
    if (answer.outcome === 'changed' || answer.outcome === 'unchanged') {
      unname()
      setName('')
      setTrouble('')
    } else setTrouble(answer.why)
  }

  const remove = async (ids: string[], at: At) => {
    if (!onEdit) return
    const key = keyOf(ids)
    const armed = arming?.key === key && arming.at === at
    const answer = await onEdit({ remove: { path: ids, confirm: armed } })
    if (answer.outcome === 'confirm') setArming({ key, why: answer.why, at })
    else if (answer.outcome === 'changed') {
      setArming(null)
      setTrouble('')
    } else setTrouble(answer.why)
  }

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
  const headingOf = (index: number): string | undefined => headingIds.get(index)

  const crumbs = breadcrumb(null, here, all)
  const label = !project
    ? 'no project is open, so there are no spaces'
    : tree.length === 0
      ? 'this project has no spaces yet — open this to make one'
      : all
        ? 'every space of this project at once'
        : here
          ? `the space every module on this kehikko works in: ${crumbs.join(' › ')}`
          : 'no space is picked'

  const hereNode = here ? nodeAt(tree, hereIds) : null
  const hereLife = lives.get(hereKey)
  const pickedNames = pickedHere.map((id) => hereNode?.children.find((child) => child.id === id)?.name ?? id)
  /* The whole path, and the children picked in it. */
  const path = all ? ['All spaces'] : several ? [...crumbs, pickedNames.join(' + ')] : crumbs
  const armedHere = arming?.at === 'current' && arming.key === hereKey
  const hereName = crumbs[crumbs.length - 1] ?? ''
  const namingHere = naming?.at === 'current' ? naming : null
  const currentBlock =
    path.length === 0 ? null : (
      <div ref={currentRef}>
        <CurrentPlace
          label={several ? 'Current spaces' : 'Current space'}
          said={path.join(' › ')}
          name={
            /* The last step keeps its room; the ones above it give way first, as in the bar. */
            <span className="flex min-w-0 items-center gap-1 text-xs">
              {path.map((step, index) => (
                <span key={`${index}-${step}`} className={`flex min-w-0 items-center gap-1 ${index === path.length - 1 ? 'shrink' : 'text-muted-foreground shrink-[8]'}`}>
                  {index > 0 ? <span className="text-muted-foreground shrink-0">›</span> : null}
                  <span className="min-w-0 truncate">{step}</span>
                </span>
              ))}
            </span>
          }
          marks={
            <>
              <CurrentCheckouts all={checkouts} ids={hereIds} />
              {!all && hereLife?.mark ? <ActivityDot state={hereLife.mark} what={hereName} /> : null}
            </>
          }
          actions={
            onEdit && here && !all ? (
              <>
                <CurrentButton label={`add a space under ${hereName}`} title="Add a space under it" onPress={() => {
                  setNaming({ parent: hereIds, at: 'current' })
                  setName('')
                }}>
                  <Plus className="size-3" />
                </CurrentButton>
                <CurrentButton label={`rename ${hereName}`} title="Rename (F2)" onPress={() => rename(hereIds, hereName, 'current')} data-current-rename="">
                  <Pencil className="size-3" />
                </CurrentButton>
                <CurrentButton
                  label={armedHere ? `really remove ${hereName}` : `remove ${hereName}`}
                  title={armedHere ? 'Press again to remove it' : 'Remove'}
                  armed={armedHere}
                  onPress={() => void remove(hereIds, 'current')}
                >
                  <X className="size-3" />
                </CurrentButton>
              </>
            ) : null
          }
          after={
            namingHere ? (
              <Input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation()
                  if (event.key === 'Enter') void submit()
                  if (event.key === 'Escape') unname()
                }}
                placeholder={'parent' in namingHere ? `A space in ${hereName}` : undefined}
                aria-label={'parent' in namingHere ? "the new space's name" : "the space's name"}
                className="my-0.5 h-6 text-xs"
              />
            ) : armedHere ? (
              <p className="text-muted-foreground pb-1 text-[11px]">{arming.why}</p>
            ) : null
          }
          onKeyDown={(event) => {
            if (event.key === 'F2' && onEdit && here && !all) {
              event.preventDefault()
              rename(hereIds, hereName, 'current')
              return
            }
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              filterRef.current?.focus()
              return
            }
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button')]
            const at = buttons.indexOf(document.activeElement as HTMLElement)
            buttons[Math.min(Math.max(at + (event.key === 'ArrowRight' ? 1 : -1), 0), buttons.length - 1)]?.focus()
          }}
        />
      </div>
    )
  /* The tree is nothing but the space the project is on. */
  const noOthers = here !== null && !several && tree.length === 1 && hereIds.length === 1 && tree[0]!.id === hereIds[0] && tree[0]!.children.length === 0

  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        setOpen(next)
        setAt(ROOT)
        if (!next) {
          setFilter('')
          setNaming(null)
          setArming(null)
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
              {all ? <Layers className="text-muted-foreground size-3 shrink-0 max-[640px]:hidden" /> : null}
              <nav aria-label="space" className="flex min-w-0 items-center gap-0.5">
                {crumbs.length === 0 ? (
                  <span className="text-muted-foreground truncate">{project ? 'no space' : 'no project'}</span>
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
                {here && here.picked.length > 1 ? <span className="text-muted-foreground shrink-0">({here.picked.length})</span> : null}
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
        {currentBlock}
        <Input
          ref={filterRef}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value)
            setFocus(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp') {
              currentRef.current?.querySelector<HTMLElement>('button')?.focus()
              event.preventDefault()
            }
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault()
              if (event.key === 'Enter' && rows[0]) return pick(rows[0].ids)
              treeRef.current?.focus()
            }
          }}
          placeholder="Find a space"
          aria-label="find a space"
          data-space-filter
          className="mb-1 h-7 text-xs"
        />
        {spacesUnder({ id: '', name: '', children: [...tree] }) > 1 ? (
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
        ) : null}
        {all ? null : (
          <button
            type="button"
            role="option"
            aria-selected={false}
            className="hover:bg-accent w-full rounded-sm px-2 py-1 text-left text-xs"
            onClick={() => {
              onPickAll()
              setOpen(false)
            }}
            data-space-all
          >
            All spaces
          </button>
        )}
        {/* The way down from the root space — the project, by its name — to the space shown: every step but the last goes back up to it. */}
        <nav aria-label="the spaces above this list" data-space-crumbs className="flex min-w-0 items-center gap-0.5 px-2 pt-0.5 text-xs">
          {crumbsHere.map((crumb, index) => {
            const last = index === crumbsHere.length - 1
            return (
              <span key={keyOf(crumb.ids)} className={`flex min-w-0 items-center gap-0.5 ${last ? 'shrink' : 'shrink-[8]'}`}>
                {index > 0 ? <span className="text-muted-foreground shrink-0">›</span> : null}
                {last ? (
                  <>
                    <span className="min-w-0 truncate font-medium" data-space-crumb={keyOf(crumb.ids)}>
                      {crumb.name}
                    </span>
                    <KehikkoInUse name={kehikkoOf?.(keyOf(crumb.ids)) ?? null} space={crumb.name} />
                  </>
                ) : (
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground min-w-0 truncate"
                    aria-label={`back up to ${crumb.name}`}
                    data-space-crumb={keyOf(crumb.ids)}
                    onClick={() => show(crumb.ids)}
                  >
                    {crumb.name}
                  </button>
                )}
              </span>
            )
          })}
        </nav>
        <div
          ref={treeRef}
          role="listbox"
          aria-label={filtering ? 'spaces found' : `spaces in ${levelName}`}
          tabIndex={0}
          aria-activedescendant={rows[focus] ? `space-row-${keyOf(rows[focus]!.ids)}` : undefined}
          onKeyDown={onKey}
          data-space-list={filtering ? undefined : levelKeyed}
          /* The block above takes its height out of the list's, so the list is no taller for it; and in a low
             window the list leaves room for what stands under it, the other checkouts among it, so
             that nothing has to scroll when they come. */
          className={`${currentBlock ? 'max-h-[min(calc(50vh-3.5rem),max(4rem,calc(100vh-19rem)))]' : 'max-h-[min(50vh,max(4rem,calc(100vh-15.5rem)))]'} overflow-auto outline-none`}
        >
          {rows.length === 0 ? (
            <p className="text-muted-foreground px-2 py-1 text-xs">{filtering ? 'No space matches.' : level.length ? `No spaces in ${levelName} yet.` : 'No spaces yet.'}</p>
          ) : (
            rows.map((row, index) => {
              const key = keyOf(row.ids)
              const bucket = headed.get(index)
              const headingId = headingOf(index)
              const life = lives.get(key)
              /* A row stands for its whole subtree: its dot is the worst inside it too. */
              const holdsCurrent = holdsHere.has(key)
              const dot = life?.markBelow ?? null
              const said = lifeWords(life, now)
              const node = nodeAt(tree, row.ids)
              const current = isCurrent(row.ids)
              const under = node ? spacesUnder(node) : 0
              const sibling = siblingsOf(row.ids)
              const renaming = naming?.at === 'list' && 'path' in naming && keyOf(naming.path) === key
              const armed = arming?.key === key && arming.at === 'list'
              const where = row.above.join(' › ')
              return (
                <div key={key}>
                  {bucket ? (
                    <div
                      id={`space-heading-${index}`}
                      aria-hidden
                      data-space-heading={bucket}
                      className="text-muted-foreground px-2 pt-1.5 pb-0.5 text-[10px] font-medium tracking-wide uppercase"
                    >
                      {BUCKET_WORDS[bucket]}
                    </div>
                  ) : null}
                  <div
                    id={`space-row-${key}`}
                    aria-describedby={describedBy(headingId, checkoutRows, row.ids)}
                    role="option"
                    aria-selected={current || (sibling && pickedHere.includes(row.ids[row.ids.length - 1]!))}
                    aria-current={current ? 'location' : undefined}
                    data-row={index}
                    data-space-row={key}
                    data-focused={index === focus || undefined}
                    className={`group flex items-center gap-1 rounded-sm py-0.5 pr-1 pl-2 text-xs ${index !== focus ? '' : current ? 'ring-ring/60 ring-1 ring-inset' : 'bg-accent'} ${current || key === hereKey ? 'font-medium' : ''}`}
                    /* The current one is not a choice, so the pointer does not light it up. */
                    onMouseEnter={() => {
                      if (!current) setFocus(index)
                    }}
                  >
                    {sibling ? (
                      <Checkbox
                        checked={pickedHere.includes(row.ids[row.ids.length - 1]!)}
                        onCheckedChange={() => togglePicked(row.ids[row.ids.length - 1]!)}
                        aria-label={`pick ${row.name} beside its siblings`}
                        data-space-check
                      />
                    ) : null}
                    {renaming ? (
                      <Input
                        autoFocus
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        onKeyDown={(event) => {
                          event.stopPropagation()
                          if (event.key === 'Enter') void submit()
                          if (event.key === 'Escape') unname()
                        }}
                        aria-label="the space's name"
                        className="h-6 flex-1 text-xs"
                      />
                    ) : current ? (
                      <span className="min-w-0 flex-1 cursor-default truncate select-none" title={said || undefined}>
                        {row.name}
                      </span>
                    ) : (
                      <button type="button" tabIndex={-1} className="min-w-0 flex-1 truncate text-left" title={said || undefined} onClick={() => pick(row.ids)}>
                        {row.name}
                      </button>
                    )}
                    {where && !renaming ? (
                      <span className="text-muted-foreground max-w-[45%] min-w-0 shrink truncate text-[11px] font-normal" data-space-where title={`in ${where}`}>
                        in {where}
                      </span>
                    ) : null}
                    {renaming ? null : <KehikkoInUse name={kehikkoOf?.(key) ?? null} space={row.name} />}
                    <RowCheckouts rows={checkoutRows} ids={row.ids} open={false} />
                    {dot ? <ActivityDot state={dot} what={dot === life?.mark ? row.name : `inside ${row.name}`} /> : null}
                    <RowMap onMap={onMap} hidden={renaming} ids={row.ids} name={row.name} close={closeList} />
                    {onEdit && !renaming ? (
                      <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-data-[focused]:flex">
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={`add a space under ${row.name}`}
                          title="Add a space under it"
                          data-tour={index === 0 ? 'space-add' : undefined}
                          data-space-add
                          onClick={() => {
                            setNaming({ parent: row.ids, at: 'list' })
                            setName('')
                          }}
                        >
                          <Plus className="size-3" />
                        </button>
                        <RowFinish finishing={finished} ids={row.ids} name={row.name} />
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={`rename ${row.name}`}
                          title="Rename"
                          onClick={() => rename(row.ids, row.name, 'list')}
                        >
                          <Pencil className="size-3" />
                        </button>
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={armed ? `really remove ${row.name}` : `remove ${row.name}`}
                          title={armed ? 'Press again to remove it' : 'Remove'}
                          className={armed ? 'text-destructive' : ''}
                          data-space-remove
                          onClick={() => void remove(row.ids, 'list')}
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ) : null}
                    {under ? (
                      /* Into the space: its children, the same way. Its count says how many spaces are under it. */
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`go into ${row.name}, ${under} space${under === 1 ? '' : 's'} under it${holdsCurrent ? ' (contains the current space)' : ''}`}
                        title={`${under} space${under === 1 ? '' : 's'} under it`}
                        className="text-muted-foreground hover:text-foreground relative flex shrink-0 items-center tabular-nums"
                        onClick={() => show(row.ids)}
                        data-space-into
                      >
                        {under}
                        <ChevronRight aria-hidden className="size-3" />
                        {holdsCurrent ? <span aria-hidden data-space-holds-current className="bg-primary absolute -top-px -right-px size-1.5 rounded-full" /> : null}
                      </button>
                    ) : null}
                  </div>
                  {armed ? <p className="text-muted-foreground px-6 pb-1 text-[11px]">{arming.why}</p> : null}
                  {naming?.at === 'list' && 'parent' in naming && keyOf(naming.parent) === key ? (
                    <div className="py-0.5 pl-6">
                      <Input
                        autoFocus
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        onKeyDown={(event) => {
                          event.stopPropagation()
                          if (event.key === 'Enter') void submit()
                          if (event.key === 'Escape') unname()
                        }}
                        placeholder={`A space in ${row.name}`}
                        aria-label="the new space's name"
                        data-tour="space-form"
                        className="h-6 text-xs"
                      />
                    </div>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
        {noOthers && !filter ? <NoOthers>No other spaces.</NoOthers> : null}
        {onEdit ? (
          naming?.at === 'list' && 'parent' in naming && keyOf(naming.parent) === levelKeyed ? (
            <Input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Enter') void submit()
                if (event.key === 'Escape') unname()
              }}
              placeholder={`A space in ${levelName}`}
              aria-label="the new space's name"
              data-tour="space-form"
              className="mt-1 h-7 text-xs"
            />
          ) : (
            <button
              type="button"
              className="hover:bg-accent text-muted-foreground mt-1 flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-xs"
              onClick={() => {
                setNaming({ parent: [...level], at: 'list' })
                setName('')
              }}
              data-tour="new-space"
            >
              <Plus className="size-3" /> new space…
            </button>
          )
        ) : null}
        <FinishedFold finishing={finished} pick={pick} />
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

/**
 * The kehikko in use in a space, beside it: muted text, never a link, and nothing when the space has none. The space's
 * name wins the room: this takes at most a fifth of it, truncates first, and is left out in a narrow window.
 */
function KehikkoInUse({ name, space }: { name: string | null; space: string }) {
  if (!name) return null
  return (
    <bdi
      data-space-kehikko
      className="text-muted-foreground max-w-[20%] min-w-0 shrink-[10] truncate text-[11px] font-normal max-[480px]:hidden"
      title={`The kehikko in use in ${space}: ${name}`}
    >
      {name}
    </bdi>
  )
}

/** A row's map icon (protocol 2.121.0): that space's map alone. Nothing where Map and flows are off. */
function RowMap({ onMap, hidden, ids, name, close }: { onMap: ((only: string[][] | null) => void) | null; hidden: boolean; ids: string[]; name: string; close(): void }) {
  if (!onMap || hidden) return null
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`Map of ${name} only`}
      title={`Map of ${name} only`}
      className="text-muted-foreground hover:text-foreground shrink-0"
      data-space-map={ids.join('/')}
      onClick={() => {
        close()
        onMap([ids])
      }}
    >
      <MapIcon aria-hidden className="size-3" />
    </button>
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

/** One of the current space's own actions, in its block: a button Tab and the arrows reach. */
function CurrentButton({ label, title, armed = false, onPress, children, ...data }: { label: string; title: string; armed?: boolean; onPress(): void; children: ReactNode } & { [key: `data-${string}`]: string }) {
  return (
    <Hint label={title}>
      <button
        type="button"
        aria-label={label}
        className={`${armed ? 'text-destructive' : 'text-muted-foreground hover:text-foreground'} focus-visible:bg-accent flex size-6 items-center justify-center rounded-sm outline-hidden`}
        /* Enter held down is one press: its repeats must not answer what the first one asked. */
        onKeyDown={(event) => {
          if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
        }}
        onClick={onPress}
        {...data}
      >
        {children}
      </button>
    </Hint>
  )
}
