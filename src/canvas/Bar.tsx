import type { HeldSpace } from '@/shared/spaces.ts'
import { Button } from '@/components/ui/button.tsx'
import { usePrimaryAnswer } from '@/host/primaryStore.ts'
import { missingSpaceAgents } from '@/shared/kehikkoSettings.ts'
import { TriangleAlert, LayoutGrid, Settings as Gear } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'

import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { spaceIdsOf } from 'kehikot-module-protocol'
import { chordSaid } from '@/shared/agentSettings.ts'
import { onMac, openSettings } from '@/host/openSettings.ts'
import type { Canvas } from '@/shared/canvases.ts'
import type { Subject } from '@/host/context.ts'
import type { Project, TrackerState } from '@/shared/projects.ts'
import { modulesButton } from '@/host/moduleMenu.ts'
import { openModuleList, onOpenModuleList, type ModuleListAsk } from '@/host/moduleList.ts'
import type { RegistryView } from '@/host/registry.ts'
import { ATTENTION, InboxCount, type InboxCountView } from './InboxCount.tsx'
import type { SpacePickerProps } from './SpacePicker.tsx'
import { PlaceCrumbs } from './PlaceCrumbs.tsx'
import { PlaceNav, useWidthOf, type PlaceNavView } from './PlaceNav.tsx'
import { ModuleList, ModuleListAsked, type IntroAbout } from './Modules.tsx'
import { Updates, UpdatesProvider, useUpdates } from './Updates.tsx'
import { HelpMenu } from './Help.tsx'
import { ToolsMark } from './ToolsMark.tsx'
import { Trouble } from './Trouble.tsx'
import { TrackerReading } from './TrackerReading.tsx'
import type { StorageViews } from './Storage.tsx'
import { PinButton, PinnedMenu } from './PinnedPlaces.tsx'
import type { PinnedView } from './usePinnedPlaces.ts'
import { IconButton } from './IconButton.tsx'
import { BarMore } from './BarFold.tsx'
import { backTo, FoldAnchor, type FoldedAt } from './foldAnchor.tsx'
import { barTrailFor } from '@/host/barFold.ts'

/**
 * The whole of the host's own interface.
 *
 * One hairline strip, thirty-two pixels tall. On the left, the controls in
 * the order the things themselves nest in — the PROJECT you are in, then the
 * SPACE inside it. The KEHIKKO, a layout over both, was third here; it is the
 * app footer's reel now (`KehikkoReel.tsx`), because beside the crumbs it read
 * as one more of them. On the right, a
 * way to change how the canvas is drawn and a way to put a module on it.
 *
 * The order is the argument. A project is a folder, its epics live inside it,
 * and a kehikko is one arrangement of containers over that pair — so reading the
 * strip left to right is reading the hierarchy outward-in, and changing a
 * control changes everything to its right and nothing to its left. Putting the
 * kehikko first, which is where it used to be, meant the narrowest thing on
 * screen was also the first, and the two selects that decide what it CONTAINS
 * came after it or, in the epic's case, was a box you typed a slug into. There is no dashboard, no home screen and no activity summary,
 * because the host has nothing to put on one — it holds no data about
 * anybody's work. A host that drew a home screen would be drawing one about
 * somebody else's programs. What it does carry is a list of the modules it
 * vouches for, in the module menu, so one that is not on the machine can be
 * found and installed without a terminal; see `Modules.tsx`.
 *
 * Every control here is an icon and every icon has a tooltip. See `Hint.tsx`
 * for why that is a rule rather than a nicety, and why `title` was not enough.
 *
 * The design intent is "almost absent while you are working in a module". This
 * strip is the concrete version of that: it is above the canvas rather than
 * around it, it is the colour of the canvas, and nothing in it moves or blinks.
 *
 * It carries no rule under it either. A border would draw a line between the
 * host and the work, and there is nothing on this side of that line worth
 * separating off -- the strip is the same colour as the canvas, so a rule would
 * be the only thing announcing that the host is a place. The containers have edges
 * of their own and those edges are the ones that mean something.
 */
export function Bar({
  registry,
  open,
  placed,
  subject,
  projects,
  project,
  onProject,
  onAddProject,
  onShareProject,
  onForgetProject,
  onLocateProject,
  storageViews,
  onPlace,
  onUnplace,
  onTools,
  trouble,
  onLookAgain,
  onIntro,
  looking,
  tracker = null,
  onRefreshTrackers = () => {},
  inbox = null,
  pinned = null,
  spaces,
  nav,
  orchestrator = null,
}: {
  /** Back, Forward and "Reload this kehikko", before the breadcrumbs (`PlaceNav.tsx`). */
  nav: PlaceNavView
  registry: RegistryView | null
  /** The open kehikko: its switcher is the footer's (`KehikkoReel.tsx`); Help names it. */
  open: Canvas | null
  placed: readonly string[]
  subject: Subject
  projects: readonly Project[]
  project: Project | null
  onProject(id: number): void
  onAddProject(path: string): void
  /** Whether the open project's `.kehikot/` is committed with it. */
  onShareProject(id: number, shared: boolean): void
  /** Stop holding a folder as a project. Nothing on disk is deleted. */
  onForgetProject(id: number): void
  /** "Locate…": point a project whose folder is gone at where it went. */
  onLocateProject?(id: number): void
  /** Which modules on the open kehikko offer their own storage view (the projects menu's Storage). */
  storageViews?: StorageViews
  /** The project's spaces, at any depth: the breadcrumbs' parts and the list of every space (`PlaceCrumbs.tsx`). */
  spaces: Omit<SpacePickerProps, 'project' | 'open' | 'onOpenChange' | 'naming' | 'anchor'> & { pendingSpace?: HeldSpace | null }
  onPlace(id: string): void
  onUnplace(id: string): void
  /** Open the window about the host's own MCP door. See the plug below. */
  onTools(): void
  /** The host's own error line, or null. Drawn here; see `Trouble.tsx`. */
  trouble: string | null
  /** Sweep the registry now. */
  onLookAgain(): void
  /** Open a module's introduction (protocol 2.57.0), or its "How to use": the "?" on its row in the modules list. */
  onIntro?(id: string, about: IntroAbout): void
  looking: boolean
  /** The open project's tracker reading, or null with no project open. See `TrackerReading.tsx`. */
  tracker?: TrackerState | null
  onRefreshTrackers?(): void
  /**
   * The small count of what needs the person (`InboxCount.tsx`). The Inbox itself is a module on
   * a kehikko. Null: nothing is drawn.
   */
  inbox?: InboxCountView | null
  /** The person's pinned places and the Pin button, or null to draw neither. See `PinnedPlaces.tsx`. */
  pinned?: PinnedView | null
  /** The space's Start sub-spaces / Stop (protocol 2.128.0), or null where there is none. See `SubSpaces.tsx`. */
  orchestrator?: ReactNode
}) {
  const strip = useRef<HTMLElement | null>(null)
  const width = useWidthOf(strip)
  const presences = registry?.presences ?? []
  const ready = registry && project && !project.missing && open?.project === project.id
  const answer = usePrimaryAnswer(ready ? open?.id : null)
  const missing = missingSpaceAgents(answer?.settings ?? null, placed)
  const names = missing.map(id => presences.find(one => one.id === id)?.name ?? id)
  const onCanvas = new Set(placed)
  const modules = modulesButton(presences)
  const list: ModuleListProps = { registry, onCanvas, onPlace, onUnplace, onLookAgain, ...(onIntro ? { onIntro } : {}) }
  const space = spaceIdsOf(subject.space).join('/') || null
  /* Which trailing controls fold into "⋯": by the window's width, and by whether they fit (`host/barFold.ts`).
     `needs` is how wide the bar's content had to be, the last time all of it did not fit as buttons: folded
     until the bar is that wide again. */
  const [needs, setNeeds] = useState(0)
  const windowWidth = useWindowWidth()
  const trail = barTrailFor(windowWidth, needs === 0 || width >= needs)
  useLayoutEffect(() => {
    const bar = strip.current
    if (!bar || trail.folded.length > 0) return
    const over = bar.scrollWidth - bar.clientWidth
    const next = over > 1 ? width + over : 0
    if (next !== needs) setNeeds(next)
  })
  const more = useRef<HTMLButtonElement | null>(null)
  const foldedAt = useMemo<FoldedAt>(() => ({ returnTo: more }), [])

  return (
    /* One provider for the strip. Every `Hint` inside it brings its own as a
       fallback, so nothing depends on this being here; it is here so that
       moving between two controls shows the second tooltip immediately instead
       of waiting out the delay again, which is what makes a row of icons
       readable in one pass rather than four. */
    <TooltipProvider delayDuration={400} skipDelayDuration={300}>
      {/* One update engine for the Updates menu and the module list: each module's update is drawn in its own row. */}
      <UpdatesProvider>
      {/*
       * Below 360px, trim button padding while keeping 24px targets.
       * Below 540px, give up the gaps and let the current crumb shrink further
       * so Merge readiness and More both fit, even before navigation folds at 480px.
       * Keep the buttons themselves at full size.
       *
       * The app's name and version, and "What's new", are not here: the person
       * asked for them out of the header. The version is in Settings › About and
       * the Updates menu; "What's new" opens from Help, the Inbox and a module's
       * notes.
       */}
      <header ref={strip} data-testid="bar" className="bg-background flex h-8 shrink-0 items-center gap-1 overflow-hidden px-2 max-[540px]:gap-0 max-[540px]:px-1 max-[360px]:px-0 max-[360px]:[&>button]:min-w-6 max-[360px]:[&>button]:px-0!">

        {/* Back, Forward and "Reload this kehikko"; one "⋯" in a window under 480, as the other end folds. See `PlaceNav.tsx`. */}
        <PlaceNav view={nav} width={windowWidth} />

        {/*
         * Where the page stands: the project, then one space of its tree at
         * any depth, for every kehikko in it (`host/context.ts` argues for
         * exactly one) — `Project › Space › Sub-space`, every part a place to
         * go. The project comes first because everything else on this strip is
         * inside it: the essay above on why the order is an argument rather
         * than a preference. See `PlaceCrumbs.tsx`.
         */}
        <PlaceCrumbs
          width={width}
          projects={{ projects, open: project, onOpen: onProject, onAdd: onAddProject, onShare: onShareProject, onForget: onForgetProject, onLocate: onLocateProject, storageViews }}
          spaces={spaces}
        />

        {/* The kehikko switcher is not here: beside the crumbs it read as one more of them. It is the footer's reel
            (`KehikkoReel.tsx`). */}

        {/*
         * The person's pinned places, right after the breadcrumb they are
         * pinned from, and the Pin button for the place it shows. The label
         * gives way to the icon first; both stay at every width. See
         * `PinnedPlaces.tsx`.
         */}
        {pinned ? (
          <>
            <PinnedMenu view={pinned} spaces={{ project: project?.id ?? null, tree: spaces.tree, activity: spaces.activity }} />
            <PinButton view={pinned} />
          </>
        ) : null}

        {orchestrator}

        <span className="flex-1" />

        <Trouble trouble={trouble} onLookAgain={onLookAgain} looking={looking} />

        {/* The small count of what needs the person, with the Inbox module's
            icon. The Inbox itself is a module on a kehikko. It never folds
            (`host/barFold.ts`). See `InboxCount.tsx`. */}
        {inbox ? <InboxCount view={inbox} /> : null}

        {/* The project's shared tracker reading: its age, and "Refresh all". */}
        {tracker ? <TrackerReading tracker={tracker} onRefresh={onRefreshTrackers} /> : null}

        {/*
         * There were two buttons here: Headers (whether every container's
         * header and footer hide until the pointer is over it) and light/dark.
         * Both are Settings › Appearance now (`shared/appearance.ts`), with the
         * containers' borders and background: settled once, for every
         * container, and not a quick toggle on the bar.
         */}
        {/*
         * In a window under 480 pixels, Updates, Settings, Help, the host's tools
         * and Kehikko modules fold into one "⋯" (`host/barFold.ts`, gh#847): at
         * 400, 320 and 280 pixels they lay outside the bar, where nobody could
         * press them. Updates and the module list keep their panels, placed under
         * the "⋯" (`BarFold.tsx`).
         */}
        {trail.folded.length > 0 ? (
          <span className="relative flex shrink-0 items-center" data-bar-folded="">
            <Updates folded={foldedAt} />
            <ModulesControl list={list} modules={modules} folded={foldedAt} />
            <BarMore
              folded={trail.folded}
              returnTo={more}
              tools={registry?.host?.agent}
              onTools={onTools}
              modules={modules}
              kehikko={open?.name ?? null}
              space={space}
            />
          </span>
        ) : (
          <>
            {/* Whether the host and its modules are behind GitHub. The tooltip
                says when that was last asked; a press asks now. See `Updates.tsx`. */}
            <Updates />

            {/* Settings, always here: how Kehikot works with the person's agents
                and what the Inbox tells them, for every project at once. Icon-only
                like its neighbours; ⌘, (Ctrl+, off a Mac) opens it too. A project's
                own settings are the gear on its row in the projects menu. See `Settings.tsx`. */}
            <SettingsGear />

            {/* Help: the introduction, the tour, What's new and feedback on Kehikot
                itself — the same menu every container header has for its module.
                Its own control, beside the gear and apart from it. See `Help.tsx`. */}
            <HelpMenu kehikko={open?.name ?? null} space={space} />

            {/*
             * The host's own MCP door, and whether an agent has been told about it.
             *
             * This strip is to the host what a container header is to a module, and
             * every module's header has this control — `ToolsMark`, the plug — so
             * a host that serves a door of its own (`server/mcp/mcp.ts`: what is on the
             * canvas and which containers are picked out) and offered nothing here
             * was the one door on the screen an agent could not be connected to
             * from the screen. The same component, deliberately: a second drawing
             * of "is the agent hearing this" would disagree with the first the day
             * either changed.
             *
             * Same weight as the module version and not louder for being the
             * host's. The essay in `Tools.tsx` is the argument: a connected door
             * gets the quietest control on the strip, and only an untold or a
             * stale one is loud. It sits with the right-hand cluster because that
             * is where the host talks about itself — how the canvas is drawn, what
             * is registered — and before the module list because the list is the
             * outermost thing on the strip and this is a fact about the host, not
             * about a module.
             *
             * `registry.host` is absent from a server older than this page, and
             * then nothing is drawn — the same silence a module with no door gets,
             * rather than a control that opens on a refusal.
             */}
            <ToolsMark agent={registry?.host?.agent} name="Kehikot" about="host" onOpen={onTools} />

            {/*
             * There used to be a ↻ here, and it is worth writing down why it went.
             *
             * It swept the registry: it asked every registered program again what
             * it is, without reloading the page. That capability is NOT redundant
             * and has not been removed — see `App.tsx`, which now does it on its
             * own. A reload would sweep too, and would also destroy every module's
             * document: a terminal session mid-command, a half-typed item, every
             * scroll position on the canvas. The whole persistent-iframe design in
             * `Frames.tsx` exists to prevent exactly that, and the button was the
             * only thing that could re-read the registry without it.
             *
             * What was wrong with it was the button, not the sweep. Its purpose was
             * not guessable from an icon in a strip — the person who owns this asked
             * what it was for — and a control nobody can name is a control that gets
             * pressed by accident or never. The sweep now happens when the window
             * comes back to the front and after anything that changes what is
             * registered, which are the two moments somebody would have pressed it.
             */}

            {/*
             * The module list. When a module needs something from the person
             * (`attention`), the button carries it: a "!" in the warning colour
             * on its corner, and the label says how many and which. That used to
             * be a sentence of its own in the strip ("1 needs attention"), away
             * from the list it was about; on the button, it is where pressing
             * leads to them, and the list draws them first ("Needs you"). Not how
             * many are not running — modules sleep when nothing needs them, so
             * that number was most of the list most of the time and said nothing.
             */}
            <ModulesControl list={list} modules={modules} />
          </>
        )}
      </header>
      {missing.length > 0 && (
        <div role="status" className="flex shrink-0 items-center justify-center gap-2 bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:text-amber-300">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">{names.length === 1 ? 'Assigned agent missing' : 'Assigned agents missing'} from this kehikko: {names.join(', ')}</span>
          <Button size="sm" variant="outline" className="h-7 shrink-0" onClick={() => openModuleList({ module: missing[0]! })}>
            Add module
          </Button>
        </div>
      )}
      </UpdatesProvider>
    </TooltipProvider>
  )
}

/** The gear in the strip that opens Settings. Its tooltip says the shortcut. */
export function SettingsGear() {
  const mac = onMac()
  return (
    <IconButton
      label="Settings"
      shortcut={chordSaid(mac)}
      aria-keyshortcuts={mac ? 'Meta+,' : 'Control+,'}
      data-testid="settings-gear"
      data-tour="settings"
      className="text-muted-foreground hover:text-foreground size-6"
      onClick={() => openSettings()}
    >
      <Gear className="size-3" />
    </IconButton>
  )
}

type ModuleListProps = Pick<ComponentProps<typeof ModuleList>, 'registry' | 'onCanvas' | 'onPlace' | 'onUnplace' | 'onLookAgain' | 'onIntro'>

/**
 * "Kehikko modules": its button and its list, which a press elsewhere can open too (`openModuleList`). `folded`: the
 * window is narrow and the bar's "⋯" holds it (`host/barFold.ts`): no button, the list placed under the "⋯".
 */
function ModulesControl({ list, modules, folded }: { list: ModuleListProps; modules: { label: string; needing: number }; folded?: FoldedAt }) {
  return (
    <ModuleListPopover>
      {folded ? (
        <FoldAnchor />
      ) : (
        <PopoverTrigger asChild>
          <IconButton
            label={modules.label}
            align="end"
            data-tour="modules"
            data-needing={modules.needing > 0 ? modules.needing : undefined}
            className={cn('hover:text-foreground relative size-6', modules.needing > 0 ? ATTENTION : 'text-muted-foreground')}
          >
            <LayoutGrid className="size-3" />
            {modules.needing > 0 ? (
              <span
                aria-hidden="true"
                data-modules-mark=""
                className="absolute -top-0.5 -right-0.5 flex size-3 items-center justify-center rounded-full bg-amber-500 text-[9px] leading-none font-bold text-white dark:bg-amber-400 dark:text-black"
              >
                !
              </span>
            ) : null}
          </IconButton>
        </PopoverTrigger>
      )}
      <PopoverContent
        align="end"
        aria-label="Kehikko modules"
        className="w-96 max-w-[calc(100vw-1rem)] min-w-[17.5rem] p-0"
        {...(folded ? { onCloseAutoFocus: backTo(folded) } : {})}
      >
        <ModuleList {...list} />
      </PopoverContent>
    </ModuleListPopover>
  )
}

/** The window's width, as the bar's fold reads it (`host/barFold.ts`): `innerWidth`, again on every resize. */
function useWindowWidth(): number {
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 1280 : window.innerWidth))
  useEffect(() => {
    if (typeof window === 'undefined') return
    const seen = () => setWidth(window.innerWidth)
    seen()
    window.addEventListener('resize', seen)
    return () => window.removeEventListener('resize', seen)
  }, [])
  return width
}

/** The module list's popover, which a press elsewhere can open too (`openModuleList`). */
function ModuleListPopover({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  /* What a press elsewhere opened it on: the list, at one module when one is named. */
  const [ask, setAsk] = useState<ModuleListAsk>({})
  const updates = useUpdates()
  useEffect(
    () =>
      onOpenModuleList((asked) => {
        setAsk(asked)
        setOpen(true)
      }),
    [],
  )
  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setAsk({})
      updates?.setAsked(null)
    }
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <ModuleListAsked.Provider value={ask}>{children}</ModuleListAsked.Provider>
    </Popover>
  )
}
