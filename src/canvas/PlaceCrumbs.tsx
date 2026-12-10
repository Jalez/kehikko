import { ChevronDown, Link2, MoreHorizontal, Plus, Rows3 } from 'lucide-react'
import { useMemo, useRef, useState, type ComponentProps, type MutableRefObject, type ReactNode } from 'react'

import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb.tsx'
import { Button } from '@/components/ui/button.tsx'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { cn } from '@/lib/utils'
import { focusIsInModule } from '@/host/headerFocus.ts'
import { useVisits } from '@/host/pickerStore.ts'
import { besideOf, crumbModeFor, crumbsOf, insideOf, laidOut, type CrumbMode } from '@/host/placeCrumbs.ts'
import { spaceLives, worstElsewhere } from '@/host/spaceRecency.ts'
import { keyOf, type Crumb } from '@/shared/spaces.ts'
import { ActivityDot } from './Activity.tsx'
import { Hint } from './Hint.tsx'
import { IconButton } from './IconButton.tsx'
import { Projects } from './Projects.tsx'
import { SpacePicker, type SpacePickerProps } from './SpacePicker.tsx'

/**
 * Where the page stands, in the bar: `Project › Space › Sub-space › Where you are`, shadcn's breadcrumb with a
 * dropdown on each part. Every rule is `host/placeCrumbs.ts`; this draws.
 *
 *  - Every part but the last is TWO controls: its name goes straight to that space ("Go to <name>"), and the
 *    chevron beside it lists the spaces beside it, to go sideways ("Spaces beside <name>"). Going to a parent is
 *    the common case, so it is one press. The project is the first part and the same: its name goes to its root,
 *    its chevron is the projects menu (`Projects.tsx`, the projects beside it and their settings).
 *  - The last part is ONE control, `aria-current="page"`: its name and chevron open what is beside it and what is
 *    inside it, then "New space…" and "All spaces…", which open the list of every space (`SpacePicker.tsx`) under
 *    the breadcrumbs. At the root the last part is the project: its menu is the projects menu with the top-level
 *    spaces inside it — the same rule.
 *  - Narrower, the middle folds into "…" (its menu lists those parts), and at the narrowest only the last part
 *    shows, its menu holding the whole way there on top.
 *  - A space reached through another of its parents (protocol 2.160.0's `alsoUnder`) shows its home path and a link
 *    mark on the last part, its tooltip naming the way the person came (`via`).
 *
 * A menu that closes gives focus back to its trigger without raising its tooltip, and to nobody when the keyboard
 * has gone into a module's page (`useMenuReturn`, the `focusAfter` rule of a container's header).
 */

export interface PlaceCrumbsProps {
  /** The projects menu's own (`Projects.tsx`): every project, the open one, and what it does to them. */
  projects: Omit<ComponentProps<typeof Projects>, 'trigger' | 'above' | 'inside' | 'onCloseAutoFocus'>
  /** The project's spaces and what may be done to them (`SpacePicker.tsx`). */
  spaces: Omit<SpacePickerProps, 'project' | 'open' | 'onOpenChange' | 'naming' | 'anchor'>
  /** The bar's width, which decides how many parts show (`crumbModeFor`). */
  width: number
}

/** Focus back to a trigger as a menu closes, its tooltip kept down; not out of a module's page that took it. */
function useMenuReturn(): { quiet: MutableRefObject<boolean>; away: MutableRefObject<boolean>; onCloseAutoFocus(event: Event): void } {
  const quiet = useRef(false)
  /* Set when a row opened the list of spaces: the list has the focus, the trigger does not take it back. */
  const away = useRef(false)
  const onCloseAutoFocus = (event: Event) => {
    if (away.current || focusIsInModule(document.activeElement)) {
      away.current = false
      event.preventDefault()
      return
    }
    quiet.current = true
    window.setTimeout(() => {
      quiet.current = false
    }, 0)
  }
  return { quiet, away, onCloseAutoFocus }
}

/** A part's word as a button with its tooltip: what `IconButton` is for an icon, for a name. */
function CrumbButton({ hint, quiet, className, ...rest }: ComponentProps<typeof Button> & { hint: ReactNode; quiet?: MutableRefObject<boolean> }) {
  return (
    <Hint label={hint} align="start" quiet={quiet} className="max-w-[min(20rem,calc(100vw-1rem))]">
      <Button type="button" variant="ghost" size="sm" className={cn('h-6 min-w-0 shrink gap-1 px-1 text-xs font-normal', className)} {...rest} />
    </Hint>
  )
}

/** Rows that each go to a part, under a heading. */
function GoRows({ heading, crumbs, empty, go, attr }: { heading: string; crumbs: readonly Crumb[]; empty?: string; go(ids: readonly string[]): void; attr: string }) {
  if (!crumbs.length && !empty) return null
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground px-2 py-1 text-[11px] font-normal">{heading}</DropdownMenuLabel>
      {crumbs.length ? (
        crumbs.map((crumb) => (
          <DropdownMenuItem key={keyOf(crumb.ids)} {...{ [attr]: keyOf(crumb.ids) }} onSelect={() => go(crumb.ids)} className="text-xs">
            <span className="min-w-0 truncate">{crumb.name}</span>
          </DropdownMenuItem>
        ))
      ) : (
        <DropdownMenuItem disabled className="text-muted-foreground text-xs">
          {empty}
        </DropdownMenuItem>
      )}
    </>
  )
}

/** A small menu of parts, kept inside the narrowest window. */
const MENU = 'w-56 max-w-[calc(100vw-1rem)]'

/**
 * How wide where you are may be, by mode. The bar spans the window, so the window's width stands in for the
 * room left beside Back, Forward, Reload and the bar's right-hand controls; a name past it is cut short.
 */
const LAST_WIDTH: Record<CrumbMode, string> = {
  full: 'max-w-56',
  folded: 'max-w-[calc(100vw-19rem)]',
  current: 'max-w-[max(2rem,calc(100vw-14rem))]',
}

export function PlaceCrumbs({ projects: projectsMenu, spaces, width }: PlaceCrumbsProps) {
  const project = projectsMenu.open
  const crumbs = crumbsOf(project, spaces.here, spaces.all)
  const mode: CrumbMode = crumbModeFor(width, crumbs.path.length)
  const { before, folded, last } = laidOut(crumbs.path, mode)
  const [manager, setManager] = useState<{ naming: boolean } | null>(null)
  const ret = useMenuReturn()
  const tree = spaces.tree
  const go = (ids: readonly string[]) => (ids.length ? spaces.onPick([...ids]) : spaces.onPickAll())

  /* Another space holds something: said on the closed control, so it is not found only by opening a menu. */
  const visits = useVisits()
  const lives = useMemo(() => spaceLives(tree, project?.id ?? null, visits, spaces.activity ?? [], Date.now()), [tree, project?.id, visits, spaces.activity])
  const elsewhere = last.ids.length ? worstElsewhere(lives, tree, last.ids) : null

  const openManager = (naming: boolean) => {
    ret.away.current = true
    setManager({ naming })
  }
  const wayHere = mode === 'current' && folded.length ? <GoRows heading="The way here" crumbs={folded} go={go} attr="data-crumb-way" /> : null
  const lastRows = (
    <>
      <GoRows heading="Inside it" crumbs={insideOf(tree, last.ids)} empty="Nothing inside it yet" go={go} attr="data-crumb-inside" />
      <DropdownMenuSeparator />
      {spaces.onEdit ? (
        <DropdownMenuItem data-crumb-new="" data-tour="new-space-menu" onSelect={() => openManager(true)} className="text-xs">
          <Plus className="text-muted-foreground size-3" />
          New space inside {last.name}…
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem data-crumb-all="" onSelect={() => openManager(false)} className="text-xs">
        <Rows3 className="text-muted-foreground size-3" />
        All spaces…
      </DropdownMenuItem>
    </>
  )
  const viaSaid = crumbs.via ? `Linked here from ${crumbs.via.map((one) => one.name).join(' › ')}` : null
  const lastTrigger = (
    <CrumbButton
      hint={[`Spaces beside and inside ${last.name}`, viaSaid].filter(Boolean).join('. ')}
      quiet={ret.quiet}
      aria-current="page"
      data-crumb-current={keyOf(last.ids)}
      data-tour="space"
      disabled={!project}
      className={cn('text-foreground min-w-8 font-medium disabled:pointer-events-none', LAST_WIDTH[mode])}
    >
      {crumbs.via ? <Link2 className="text-muted-foreground size-3 shrink-0" aria-label={viaSaid ?? undefined} data-crumb-linked="" /> : null}
      <span className="min-w-0 truncate" data-crumb-name="">
        {project ? last.name : 'no project'}
      </span>
      {crumbs.picked > 1 ? <span className="text-muted-foreground shrink-0">({crumbs.picked})</span> : null}
      {elsewhere ? <ActivityDot state={elsewhere} what="another space" /> : null}
      {project ? <ChevronDown className="text-muted-foreground size-3 shrink-0" /> : null}
    </CrumbButton>
  )

  return (
    <Breadcrumb data-place-crumbs={mode} data-project={project?.name ?? ''} className="flex shrink items-center">
      {/* No `min-w-0` on the way down, so no part is squeezed to nothing: each name is cut to its mode's width instead. */}
      <BreadcrumbList className="flex-nowrap gap-0 text-xs sm:gap-0">
        {before.map((crumb) => (
          <AncestorPart key={keyOf(crumb.ids)} crumb={crumb} tree={tree} go={go} ret={ret} projectsMenu={projectsMenu} narrow={mode === 'folded'} />
        ))}
        {mode === 'folded' && folded.length ? (
          <>
            <BreadcrumbItem className="gap-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label="Spaces above" quiet={ret.quiet} className="text-muted-foreground hover:text-foreground h-6 w-5 min-w-5" data-crumb-fold="">
                    <MoreHorizontal className="size-3" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className={MENU} onCloseAutoFocus={ret.onCloseAutoFocus}>
                  <GoRows heading="Above it" crumbs={folded} go={go} attr="data-crumb-way" />
                </DropdownMenuContent>
              </DropdownMenu>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="text-muted-foreground px-0.5 [&>svg]:size-3" />
          </>
        ) : null}
        <BreadcrumbItem className="gap-0" data-crumb-last="">
          {last.ids.length === 0 ? (
            <Projects {...projectsMenu} trigger={lastTrigger} above={wayHere} inside={<>{project ? <DropdownMenuSeparator /> : null}{project ? lastRows : null}</>} onCloseAutoFocus={ret.onCloseAutoFocus} />
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>{lastTrigger}</DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-1rem)]" onCloseAutoFocus={ret.onCloseAutoFocus} data-crumb-menu="">
                {wayHere}
                <GoRows heading="Beside it" crumbs={besideOf(tree, last.ids)} empty="Nothing beside it" go={go} attr="data-crumb-beside-row" />
                {lastRows}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </BreadcrumbItem>
      </BreadcrumbList>
      {project ? (
        <SpacePicker
          {...spaces}
          project={{ id: project.id, name: project.name }}
          open={manager !== null}
          naming={manager?.naming ?? false}
          onOpenChange={(next) => setManager(next ? (manager ?? { naming: false }) : null)}
        />
      ) : null}
    </Breadcrumb>
  )
}

/** A part above the last: its name goes there, its chevron lists what is beside it (for the project, the projects menu). */
function AncestorPart({
  crumb,
  tree,
  go,
  ret,
  projectsMenu,
  narrow,
}: {
  /** Folded beside "…": the name is cut short, so the row keeps room for where you are. */
  narrow: boolean
  crumb: Crumb
  tree: SpacePickerProps['tree']
  go(ids: readonly string[]): void
  ret: ReturnType<typeof useMenuReturn>
  projectsMenu: PlaceCrumbsProps['projects']
}) {
  const key = keyOf(crumb.ids)
  const root = crumb.ids.length === 0
  return (
    <>
      <BreadcrumbItem className="gap-0" data-crumb={key}>
        <CrumbButton
          hint={root && projectsMenu.open ? <>Go to {crumb.name}<span className="mt-0.5 block opacity-80">{projectsMenu.open.path}</span></> : `Go to ${crumb.name}`}
          quiet={ret.quiet}
          data-crumb-go={key}
          className={cn('text-muted-foreground hover:text-foreground min-w-8', narrow ? 'max-w-10' : 'max-w-40')}
          onClick={() => go(crumb.ids)}
        >
          <span className="min-w-0 truncate">{crumb.name}</span>
        </CrumbButton>
        {root ? (
          <Projects {...projectsMenu} onCloseAutoFocus={ret.onCloseAutoFocus} />
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`Spaces beside ${crumb.name}`} align="start" quiet={ret.quiet} className="text-muted-foreground hover:text-foreground h-6 w-4 min-w-4" data-crumb-beside={key}>
                <ChevronDown className="size-3" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className={MENU} onCloseAutoFocus={ret.onCloseAutoFocus}>
              <GoRows heading="Beside it" crumbs={besideOf(tree, crumb.ids)} empty="Nothing beside it" go={go} attr="data-crumb-beside-row" />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </BreadcrumbItem>
      <BreadcrumbSeparator className="text-muted-foreground px-0.5 [&>svg]:size-3" />
    </>
  )
}
