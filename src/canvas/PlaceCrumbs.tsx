import type { HeldSpace } from '@/shared/spaces.ts'
import { ChevronDown, Link2, MoreHorizontal } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MutableRefObject, type ReactNode } from 'react'

import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb.tsx'
import { Button } from '@/components/ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { cn } from '@/lib/utils'
import { focusIsInModule } from '@/host/headerFocus.ts'
import { useVisits } from '@/host/pickerStore.ts'
import { returningCrumbs, crumbModeFor, crumbsOf, laidOut, type CrumbMode } from '@/host/placeCrumbs.ts'
import { spaceLives, worstElsewhere } from '@/host/spaceRecency.ts'
import { keyOf, type Crumb } from '@/shared/spaces.ts'
import { ActivityDot } from './Activity.tsx'
import { Hint } from './Hint.tsx'
import { IconButton } from './IconButton.tsx'
import { Projects } from './Projects.tsx'
import { SpacePicker, type SpacePickerProps } from './SpacePicker.tsx'

/**
 * Where the page stands, in the bar: `Project ▾ › Root › Space › Where you are ▾`, shadcn's breadcrumb, the same at
 * every depth — at the root `Project ▾ › Root ▾`. Every rule is `host/placeCrumbs.ts`; this draws.
 *
 *  - The project is the first part and ONE control: its name and chevron open the projects menu (`Projects.tsx`)
 *    — the projects and their settings, and nothing else — at every depth.
 *  - Every space above the last is TWO controls: its name goes straight there ("Go to <name>"), and its chevron
 *    opens the space picker at its level ("Spaces beside <name>"; Root's, "Spaces in Root").
 *  - The last part, where you are (`aria-current="page"`), opens the space picker (`SpacePicker.tsx`) at your
 *    space. At the root it is Root, as the picker calls it (the person: the root shown "as the picked space").
 *  - Every list of spaces the breadcrumbs open is that one picker — an ancestor's chevron opens it at the level
 *    the ancestor is in — so each has what the picker has: the search box, focused, that finds a space at any
 *    depth; the spaces under Recent grouped by when each was last touched ("Today", "Last week", "Not visited
 *    yet" — the person's words: "the separation between what was touched when"); each one's activity dot, kehikko
 *    and checkout; going in and up; new space, rename, finish, move, delete, set aside; several picked side by side.
 *  - Narrower, the spaces above the last fold into "…" (its menu lists them), and at the narrowest only the last
 *    part shows, after the project's chevron; the picker's own breadcrumb goes up from there.
 *  - A space reached through another of its parents (protocol 2.160.0's `alsoUnder`) shows its home path and a link
 *    mark on the last part, its tooltip naming the way the person came (`via`).
 *
 * A menu that closes gives focus back to its trigger without raising its tooltip, and to nobody when the keyboard
 * has gone into a module's page (`useMenuReturn`, the `focusAfter` rule of a container's header).
 */

export interface PlaceCrumbsProps {
  /** The projects menu's own (`Projects.tsx`): every project, the open one, and what it does to them. */
  projects: Omit<ComponentProps<typeof Projects>, 'onCloseAutoFocus'>
  /** The project's spaces and what may be done to them (`SpacePicker.tsx`). */
  spaces: Omit<SpacePickerProps, 'project' | 'open' | 'onOpenChange' | 'startAt' | 'trigger'> & { pendingSpace?: HeldSpace | null }
  /** The bar's width, which decides how many parts show (`crumbModeFor`). */
  width: number
}

/** Focus back to a trigger as a menu closes, its tooltip kept down; not out of a module's page that took it. */
function useMenuReturn(): { quiet: MutableRefObject<boolean>; onCloseAutoFocus(event: Event): void } {
  const quiet = useRef(false)
  const onCloseAutoFocus = (event: Event) => {
    if (focusIsInModule(document.activeElement)) {
      event.preventDefault()
      return
    }
    quiet.current = true
    window.setTimeout(() => {
      quiet.current = false
    }, 0)
  }
  return { quiet, onCloseAutoFocus }
}

/** A part's word as a button with its tooltip: what `IconButton` is for an icon, for a name. */
function CrumbButton({ hint, quiet, className, ...rest }: ComponentProps<typeof Button> & { hint: ReactNode; quiet?: MutableRefObject<boolean> }) {
  return (
    <Hint label={hint} align="start" quiet={quiet} className="max-w-[min(20rem,calc(100vw-1rem))]">
      {/* `has-[>svg]:px-1` too: the small button's own `has-[>svg]:px-2.5` would take ten pixels a side from the name. */}
      <Button type="button" variant="ghost" size="sm" className={cn('h-6 min-w-0 shrink gap-1 px-1 text-xs font-normal has-[>svg]:px-1', className)} {...rest} />
    </Hint>
  )
}

/*
 * The floors the parts shrink to, in pixels. The bar's other controls hardly give way, so the breadcrumbs take the
 * squeeze, and each part stops at a floor where its name is still begun: an ancestor's name and chevron (`min-w-12`),
 * a separator, "…", where you are (`min-w-16`, its name begun beside its chevron; less under 540 pixels, and under
 * 220, where the chevron goes), and the projects' chevron beside it at the root and at the narrowest. The breadcrumbs as a whole hold the
 * sum, so no part is drawn past them, over the kehikko's control.
 */
const FLOOR = { ancestor: 48, separator: 16, fold: 20, last: 64, lastNarrow: 44, lastNarrowest: 22, project: 48, projectNarrow: 20, projectNarrowest: 16 } as const
const lastFloor = (width: number) => (width < 220 ? FLOOR.lastNarrowest : width < 540 ? FLOOR.lastNarrow : FLOOR.last)
/* The project's part: its name begun and its chevron, then a separator; under 300 pixels its chevron alone. */
const projectFloor = (width: number) => (width < 220 ? FLOOR.projectNarrowest : width < 300 ? FLOOR.projectNarrow : FLOOR.project + FLOOR.separator)
const floorOf = (before: number, folds: boolean, width: number) =>
  projectFloor(width) + before * (FLOOR.ancestor + FLOOR.separator) + (folds ? FLOOR.fold + FLOOR.separator : 0) + lastFloor(width)

function useCrumbs({ projects: projectsMenu, spaces, width }: PlaceCrumbsProps) {
  const project = projectsMenu.open
  // Keep only the last confirmed breadcrumb per project. The picker still uses the live tree.
  const seen = useRef(new Map<number, ReturnType<typeof crumbsOf>>())
  const current = useMemo(() => crumbsOf(spaces.here, spaces.all), [spaces.here, spaces.all])
  const id = project?.id
  useLayoutEffect(() => {
    if (id !== undefined && spaces.pendingSpace === undefined) seen.current.set(id, current)
  }, [id, current, spaces.pendingSpace])
  const crumbs = returningCrumbs(current, spaces.pendingSpace, id === undefined ? undefined : seen.current.get(id))
  const mode: CrumbMode = crumbModeFor(width, crumbs.path.length)
  const { before, folded, last } = laidOut(crumbs.path, mode)
  /* The space picker, open: at where you are (null), or at the level an ancestor's chevron asked for. */
  const [picking, setPicking] = useState<{ at: readonly string[] | null } | null>(null)
  const ret = useMenuReturn()
  const tree = spaces.tree
  const go = (ids: readonly string[]) => (ids.length ? spaces.onPick([...ids]) : spaces.onPickAll())

  /* Another space holds something: said on the closed control, so it is not found only by opening the list. */
  const visits = useVisits()
  const lives = useMemo(() => spaceLives(tree, project?.id ?? null, visits, spaces.activity ?? [], Date.now()), [tree, project?.id, visits, spaces.activity])
  const elsewhere = last.ids.length ? worstElsewhere(lives, tree, last.ids) : null

  const viaSaid = crumbs.via ? `Linked here from ${crumbs.via.map((one) => one.name).join(' › ')}` : null
  const lastTrigger = (
    <CrumbButton
      hint={[last.ids.length ? `Spaces in and around ${last.name}` : `Spaces in ${last.name}`, viaSaid].filter(Boolean).join('. ')}
      quiet={ret.quiet}
      aria-current="page"
      data-crumb-current={keyOf(last.ids)}
      data-tour="space"
      disabled={!project}
      className="text-foreground max-w-56 font-medium disabled:pointer-events-none"
    >
      {crumbs.via ? <Link2 className="text-muted-foreground size-3 shrink-0" aria-label={viaSaid ?? undefined} data-crumb-linked="" /> : null}
      <span className="min-w-0 truncate" data-crumb-name="">
        {project ? last.name : 'no project'}
      </span>
      {crumbs.picked > 1 ? <span className="text-muted-foreground shrink-0">({crumbs.picked})</span> : null}
      {elsewhere ? <ActivityDot state={elsewhere} what="another space" /> : null}
      {/* Under 220 pixels the name keeps the room; the part still opens the list, and its tooltip says so. */}
      {project ? <ChevronDown className="text-muted-foreground size-3 shrink-0 max-[220px]:hidden" /> : null}
    </CrumbButton>
  )

  return { project, mode, before, folded, picking, setPicking, ret, go, lastTrigger }
}

export function PlaceCrumbs(props: PlaceCrumbsProps) {
  const { projects: projectsMenu, spaces, width } = props
  const { project, mode, before, folded, picking, setPicking, ret, go, lastTrigger } = useCrumbs(props)

  return (
    <Breadcrumb data-place-crumbs={mode} data-project={project?.name ?? ''} className="flex min-w-0 shrink items-center"
      style={{ minWidth: floorOf(before.length, mode === 'folded' && folded.length > 0, width) }}
    >
      <BreadcrumbList className="min-w-0 flex-nowrap gap-0 text-xs sm:gap-0">
        {/* The project, one control at every depth: its name and chevron open the projects menu. At the narrowest
            its chevron alone, with no separator (there is no room for one). */}
        {/* Its floor is its own (`projectFloor`): the item does not give way past it, so where you are never draws over it. */}
        <BreadcrumbItem className="min-w-12 shrink-[3] gap-0 max-[300px]:min-w-5 max-[220px]:min-w-4" data-crumb-projects="">
          <Projects {...projectsMenu} named onCloseAutoFocus={ret.onCloseAutoFocus} quiet={ret.quiet} />
        </BreadcrumbItem>
        {mode === 'current' ? null : <BreadcrumbSeparator className="text-muted-foreground shrink-0 px-0.5 [&>svg]:size-3" />}
        {before.map((crumb) => (
          <AncestorPart key={keyOf(crumb.ids)} crumb={crumb} go={go} ret={ret} onBeside={(at) => setPicking({ at })} />
        ))}
        {mode === 'folded' && folded.length ? (
          <>
            <BreadcrumbItem className="shrink-0 gap-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label="Spaces above" quiet={ret.quiet} className="text-muted-foreground hover:text-foreground h-6 w-5 min-w-5" data-crumb-fold="">
                    <MoreHorizontal className="size-3" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56 max-w-[calc(100vw-1rem)]" onCloseAutoFocus={ret.onCloseAutoFocus}>
                  <DropdownMenuLabel className="text-muted-foreground px-2 py-1 text-[11px] font-normal">Above it</DropdownMenuLabel>
                  {folded.map((crumb) => (
                    <DropdownMenuItem key={keyOf(crumb.ids)} data-crumb-way={keyOf(crumb.ids)} onSelect={() => go(crumb.ids)} className="text-xs">
                      <span className="min-w-0 truncate">{crumb.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="text-muted-foreground shrink-0 px-0.5 [&>svg]:size-3" />
          </>
        ) : null}
        <BreadcrumbItem className="min-w-16 gap-0 max-[540px]:min-w-11 max-[220px]:min-w-[22px]" data-crumb-last="">
          {/* Where you are opens the space picker at your space; it is placed against this part. */}
          {project ? (
            <SpacePicker
              {...spaces}
              project={{ id: project.id, name: project.name }}
              open={picking !== null}
              startAt={picking?.at ?? null}
              onOpenChange={(next) => setPicking(next ? (picking ?? { at: null }) : null)}
              trigger={lastTrigger}
            />
          ) : (
            lastTrigger
          )}
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}

/**
 * A space above the last: its name goes there, its chevron opens the space picker at the level it is in — the
 * spaces beside it; for Root, which has none beside it, Root and the spaces in it.
 */
function AncestorPart({
  crumb,
  go,
  ret,
  onBeside,
}: {
  crumb: Crumb
  go(ids: readonly string[]): void
  ret: ReturnType<typeof useMenuReturn>
  /** Open the space picker at the level this part is in: it and the spaces beside it. */
  onBeside(at: readonly string[]): void
}) {
  const key = keyOf(crumb.ids)
  const root = crumb.ids.length === 0
  return (
    <>
      {/* Gives way before where you are does (`shrink-[3]`), down to its name begun and its chevron. */}
      <BreadcrumbItem className="min-w-12 shrink-[3] gap-0" data-crumb={key}>
        <CrumbButton hint={`Go to ${crumb.name}`} quiet={ret.quiet} data-crumb-go={key} className="text-muted-foreground hover:text-foreground max-w-40" onClick={() => go(crumb.ids)}>
          <span className="min-w-0 truncate">{crumb.name}</span>
        </CrumbButton>
        <IconButton
          label={root ? `Spaces in ${crumb.name}` : `Spaces beside ${crumb.name}`}
          align="start"
          quiet={ret.quiet}
          className="text-muted-foreground hover:text-foreground h-6 w-4 min-w-4"
          {...(root ? { 'data-crumb-root': '' } : { 'data-crumb-beside': key })}
          onClick={() => onBeside(crumb.ids.slice(0, -1))}
        >
          <ChevronDown className="size-3" />
        </IconButton>
      </BreadcrumbItem>
      <BreadcrumbSeparator className="text-muted-foreground shrink-0 px-0.5 [&>svg]:size-3" />
    </>
  )
}
