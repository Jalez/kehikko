import { LayoutGrid, Map as MapIcon, Settings as Gear } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { spaceIdsOf } from 'kehikot-module-protocol'
import { chordSaid } from '@/shared/agentSettings.ts'
import { onMac, openSettings } from '@/host/openSettings.ts'
import type { Canvas } from '@/shared/canvases.ts'
import type { Subject } from '@/host/context.ts'
import type { Epics as HeldEpics, Project, TrackerState } from '@/shared/projects.ts'
import type { Part, PartsEdit } from '@/shared/parts.ts'
import { modulesButton } from '@/host/moduleMenu.ts'
import { onOpenModuleList, type ModuleListAsk } from '@/host/moduleList.ts'
import type { RegistryView } from '@/host/registry.ts'
import { ATTENTION, InboxCount, type InboxCountView } from './InboxCount.tsx'
import { Canvases } from './Canvases.tsx'
import { Epics } from './Epics.tsx'
import { Parts } from './Parts.tsx'
import { SpacePicker, type SpacePickerProps } from './SpacePicker.tsx'
import { Hint } from './Hint.tsx'
import { ModuleList, ModuleListAsked, type IntroAbout } from './Modules.tsx'
import { Updates, UpdatesProvider, useUpdates } from './Updates.tsx'
import { WhatsNewNotice } from './WhatsNew.tsx'
import { HelpMenu } from './Help.tsx'
import { AppVersion } from './AppVersion.tsx'
import { Projects } from './Projects.tsx'
import { ToolsMark } from './Tools.tsx'
import { KehikkoMark } from './Mark.tsx'
import { Trouble } from './Trouble.tsx'
import { TrackerReading } from './TrackerReading.tsx'
import type { StorageViews } from './Storage.tsx'
import { PinButton, PinnedMenu } from './PinnedPlaces.tsx'
import type { PinnedView } from './usePinnedPlaces.ts'

/**
 * The whole of the host's own interface.
 *
 * One hairline strip, thirty-two pixels tall. On the left, three controls in
 * the order the things themselves nest in — the PROJECT you are in, the EPIC
 * inside it, and then the KEHIKKO, which is a layout over both. On the right, a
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
  canvases,
  open,
  placed,
  subject,
  projects,
  project,
  held,
  heldBefore = null,
  onRetitleEpic,
  onCreateEpic,
  onDeleteEpic,
  onProject,
  onAddProject,
  onShareProject,
  onForgetProject,
  onLocateProject,
  storageViews,
  onOpen,
  onCreate,
  onDelete,
  onSubject,
  parts,
  pickedParts,
  onParts,
  onEditParts = null,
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
  spaces = null,
  map = null,
  orchestrator = null,
}: {
  registry: RegistryView | null
  /** This project's kehikot, and no others. See `inProject`. */
  canvases: readonly Canvas[]
  open: Canvas | null
  placed: readonly string[]
  subject: Subject
  projects: readonly Project[]
  project: Project | null
  /** What this project holds, or null while it is still being read. */
  held: HeldEpics | null
  /** What this project held when it was last read, while it is read again: for the epic control's label. */
  heldBefore?: HeldEpics | null
  /**
   * Change what one of this project's epics is called. Never its slug — see
   * `Epics.tsx` on why those are two different operations and only one is here.
   */
  onRetitleEpic(slug: string, title: string): Promise<boolean>
  /** Make a new epic in this project and open it here. See `onCreateEpic` in `App.tsx`. */
  onCreateEpic(slug: string, title: string): Promise<boolean>
  /** Delete one epic's file from this project. See `onDeleteEpic` in `App.tsx`. */
  onDeleteEpic(slug: string): void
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
  onOpen(id: number): void
  onCreate(): void
  onDelete(id: number): void
  onSubject(subject: Subject): void
  /** The space picker (`SpacePicker.tsx`): when given, it stands in the bar in place of the epic and parts pickers. */
  spaces?: Omit<SpacePickerProps, 'project'> | null
  /** The parts the open epic is divided into. Empty when it has none, and when no epic is open. */
  parts: readonly Part[]
  /** The ids of the ones the project is pointed at. Empty is the whole epic. */
  pickedParts: readonly string[]
  onParts(ids: string[]): void
  /** Make one edit of the open epic's list of parts; null while the epics are still being read. See `Parts.tsx`. */
  onEditParts?: ((edit: PartsEdit) => Promise<boolean>) | null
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
  /** The Spaces Map's button (protocol 2.121.0), or null where Map and flows are off. See `SpacesMap.tsx`. */
  map?: { open(): void } | null
  /** Parent spaces' line, Log and Stop (protocol 2.128.0), or null where there is none. See `ParentsLine.tsx`. */
  orchestrator?: ReactNode
}) {
  const presences = registry?.presences ?? []
  const onCanvas = new Set(placed)
  const modules = modulesButton(presences)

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
       * In a narrow window the strip gives up decoration before names, and
       * names before the picked part. At 640 px and under, the word "Kehikot",
       * the chevrons and the icons inside the project, epic and kehikko
       * controls go — each tooltip still says what its control is. At 480 and
       * under, the mark, the dividers and the part's ✕ go too ("the whole
       * epic" is the first row of its menu). Then the controls shrink: the
       * epic's long title first, down to a floor; then the project's and the
       * kehikko's names; the picked part only to the cap its own control sets.
       * Each truncates with an ellipsis rather than squeezing to an icon, and
       * the strip stays thirty-two pixels at every width.
       */}
      <header data-testid="bar" className="bg-background flex h-8 shrink-0 items-center gap-1 overflow-hidden px-2 max-[480px]:gap-0.5 max-[480px]:px-1">
        {/* Whose window this is, before anything it holds. The mark is the same
            one the update panel draws, still. */}
        <span className="text-foreground flex shrink-0 items-center gap-1.5 pr-1 text-xs font-medium select-none max-[480px]:hidden">
          <KehikkoMark working={false} className="size-4" />
          <span className="max-[640px]:hidden">Kehikot</span>
          {/* Its version, as a module's sits beside its name; the first thing
              the strip lets go of. Pressed, Kehikot's releases and their notes.
              See `AppVersion.tsx`. */}
          <AppVersion />
        </span>
        <span className="bg-border mx-1 h-4 w-px shrink-0 max-[480px]:hidden" />

        {/*
         * The project. Everything else on this strip is inside it, so it comes
         * first — see `Projects.tsx`, and the essay above on why the order is
         * an argument rather than a preference.
         */}
        <Projects
          projects={projects}
          open={project}
          onOpen={onProject}
          onAdd={onAddProject}
          onShare={onShareProject}
          onForget={onForgetProject}
          onLocate={onLocateProject}
          storageViews={storageViews}
        />

        {/*
         * What the project is about. One epic, for every kehikko in it, and the
         * argument for there being exactly one is in `host/context.ts`. It sits
         * between the project and the kehikko and depends on only the first:
         * switching kehikko changes the layout and leaves this where it is.
         *
         * A select over the project's own epics rather than the field you used
         * to type a slug into. The host could not offer a list before, because
         * it had no project to read one from; now it has, and a field next to a
         * list of what exists is a way to make a typo authoritative.
         */}
        {spaces ? (
          <SpacePicker {...spaces} project={project ? { id: project.id, name: project.name } : null} />
        ) : (
        <>
        <Epics
          epic={subject.epic}
          allEpics={subject.scope === 'project'}
          held={held}
          heldBefore={heldBefore}
          hasProject={project !== null}
          project={project?.id ?? null}
          /* Any epic, or none, is one epic's scope; "All epics" is the project's. */
          onPick={(epic) => onSubject({ ...subject, epic, scope: 'epic' })}
          onPickAll={() => onSubject({ ...subject, epic: null, scope: 'project' })}
          /* Retitling does NOT touch the subject. The epic is the same epic; it
             is called something else. A control that moved the canvas onto what
             you had just renamed would be treating a label as an identity,
             which is the exact confusion this control is built around. */
          onRetitle={onRetitleEpic}
          /* Creating DOES move the subject, and `App.tsx` says why the two
             differ: a person who typed a title into a `+` has said which epic
             they want to be on. */
          onCreate={onCreateEpic}
          onDelete={onDeleteEpic}
        />

        {/*
         * Which parts of that epic. Directly after the epic and before the
         * kehikko, because it depends on the first and not on the second: a
         * kehikko is a layout and carries no focus. It is also where the
         * parts are made, renamed, moved and removed. See `Parts.tsx`.
         */}
        {/* Not on "All epics": parts divide ONE epic, and there is none. */}
        {subject.scope === 'project' ? null : (
          <Parts
            parts={parts}
            picked={pickedParts}
            onPick={onParts}
            epic={subject.epic}
            onEdit={onEditParts}
          />
        )}
        </>
        )}

        <span className="bg-border mx-1 h-4 w-px shrink-0 max-[480px]:hidden" />

        <Canvases
          canvases={canvases}
          open={open}
          onOpen={onOpen}
          onCreate={onCreate}
          onDelete={onDelete}
        />

        {/*
         * The person's pinned places, right after the breadcrumb they are
         * pinned from, and the Pin button for the place it shows. The label
         * gives way to the icon first; both stay at every width. See
         * `PinnedPlaces.tsx`.
         */}
        {pinned ? (
          <>
            <PinnedMenu view={pinned} />
            <PinButton view={pinned} />
          </>
        ) : null}

        {/* The Spaces Map (protocol 2.121.0): the project's spaces and how they relate, over the canvas. M opens it
            too. Its icon alone under 640 pixels; the tooltip says the word and the key. Gone where Map and flows are off. */}
        {map ? (
          <Hint label="Spaces map (M)">
            <Button variant="ghost" size="sm" aria-haspopup="dialog" aria-label="Spaces map" aria-keyshortcuts="M" data-map-button className="h-6 shrink-0 gap-1 px-1.5 text-xs" onClick={map.open}>
              <MapIcon aria-hidden className="size-3.5" />
              <span className="max-[640px]:hidden">Map</span>
            </Button>
          </Hint>
        ) : null}

        {orchestrator}

        <span className="flex-1" />

        {/* "What's new in 0.1.61": there from the moment anything updated
            until it is pressed, and pressing it is the only way the dialog
            opens by itself — it never interrupts. "What's new" at 1100
            pixels, its icon at 900. See `WhatsNew.tsx`. */}
        <WhatsNewNotice />

        <Trouble trouble={trouble} onLookAgain={onLookAgain} looking={looking} />

        {/* The small count of what needs the person, with the Inbox module's
            icon. The Inbox itself is a module on a kehikko. See `InboxCount.tsx`. */}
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
        {/* Whether the host and its modules are behind GitHub. The tooltip
            says when that was last asked; a press asks now. See `Updates.tsx`. */}
        <Updates />

        {/* Settings, always here: how Kehikot works with the person's agents
            and what the Inbox tells them, for every project at once. Icon-only
            like its neighbours; ⌘, (Ctrl+, off a Mac) opens it too, and so does
            "settings…" in the projects menu. See `Settings.tsx`. */}
        <SettingsGear />

        {/* Help: the introduction, the tour, What's new and feedback on Kehikot
            itself — the same menu every container header has for its module.
            Its own control, beside the gear and apart from it. See `Help.tsx`. */}
        <HelpMenu kehikko={open?.name ?? null} space={spaceIdsOf(subject.space).join('/') || null} />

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
        <ModuleListPopover>
          <Hint label={modules.label} align="end">
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={modules.label}
                data-tour="modules"
                data-needing={modules.needing > 0 ? modules.needing : undefined}
                className={cn(
                  'hover:text-foreground relative size-6',
                  modules.needing > 0 ? ATTENTION : 'text-muted-foreground',
                )}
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
              </Button>
            </PopoverTrigger>
          </Hint>
          <PopoverContent align="end" className="w-96 max-w-[calc(100vw-1rem)] min-w-[17.5rem] p-0">
            <ModuleList
              registry={registry}
              onCanvas={onCanvas}
              onPlace={onPlace}
              onUnplace={onUnplace}
              onLookAgain={onLookAgain}
              onIntro={onIntro}
            />
          </PopoverContent>
        </ModuleListPopover>
      </header>
      </UpdatesProvider>
    </TooltipProvider>
  )
}

/** The gear in the strip that opens Settings. Its tooltip says the shortcut. */
export function SettingsGear() {
  const mac = onMac()
  return (
    <Hint label={`Settings (${chordSaid(mac)})`}>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Settings"
        aria-keyshortcuts={mac ? 'Meta+,' : 'Control+,'}
        data-testid="settings-gear"
        data-tour="settings"
        className="text-muted-foreground hover:text-foreground size-6"
        onClick={() => openSettings()}
      >
        <Gear className="size-3" />
      </Button>
    </Hint>
  )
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
