import { ChevronDown, ChevronRight, CornerLeftUp, FolderGit2, FolderPlus, FolderSearch, HardDrive, Layers, Settings } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ComponentProps, type MutableRefObject, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import {
  DropdownMenu,
  DropdownMenuCheck,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { openProjectSettings } from '@/host/openSettings.ts'
import { onOpenStorage } from '@/host/openStorage.ts'
import { ordered, projectVisitKey } from '@/shared/pickerOrder.ts'
import { usePickerSort, useVisits } from '@/host/pickerStore.ts'
import type { Entry, Listing, Project } from '@/shared/projects.ts'
import { fetchFolders } from '@/host/projectsClient.ts'
import { Hint } from './Hint.tsx'
import { IconButton } from './IconButton.tsx'
import { MISSING_SAID, MissingMark } from './MissingProject.tsx'
import { AddItem, armedSelect, NoOthers, Remove, removeKey, RowButton, tabToRowButton } from './Menu.tsx'
import { MenuRow } from './MenuRow.tsx'
import { SortSwitch } from './SortSwitch.tsx'
import { Storage, type StorageViews } from './Storage.tsx'

/**
 * The project: which one you are in, and how to open another.
 *
 * First control in the strip, before the epic and before the kehikko, because
 * that is the order the things themselves nest in. A project is a folder; the
 * epics are inside it; the kehikot are layouts over it. Reading the header left
 * to right is reading the hierarchy outward-in, and a person who changes the
 * leftmost control expects everything to its right to change with it — which is
 * exactly what happens.
 *
 * ## The add button is at the end of the list, because that is where it was asked for
 *
 * The user's words: *"you should have an add a project button at the end of the
 * list of projects."* Not a separate icon in the strip. The list of projects IS
 * the place a person goes when they want a different project, and "the one I
 * want is not here" is answered where the question was asked — one press, in
 * the menu already open, below the last entry.
 *
 * The open project is a row of that list like the others, marked by its eye
 * (`MenuRow`), and a press on it is not a choice. What the menu says
 * about its `.kehikot/` stays at the bottom, out of the way of the pointer on
 * its way down the list: that press writes a file.
 *
 * In the bar it is the project's part of the breadcrumbs (`PlaceCrumbs.tsx`):
 * the project's name goes to its root, and this menu opens from the chevron
 * beside it — the projects beside this one, as any part's chevron lists what is
 * beside it. Projects only, at every depth: the spaces are the other parts'
 * menus, never mixed in here.
 */
export const PROJECTS_LABEL = 'Other projects'

export function Projects({
  projects,
  open,
  onOpen,
  onAdd,
  onShare,
  onForget,
  onLocate,
  storageViews,
  onCloseAutoFocus,
  quiet,
  named = false,
}: {
  projects: readonly Project[]
  open: Project | null
  onOpen(id: number): void
  /** Given an absolute folder. The server decides whether it is a project. */
  onAdd(path: string): void
  /**
   * Put the open project's `.kehikot/` into its history, or take it out.
   *
   * Named after what a person is deciding rather than after the file it writes.
   * The `.gitignore` is an implementation of the decision — one this host is now
   * the only writer of, where four modules used to each write it unasked.
   */
  onShare(id: number, shared: boolean): void
  /**
   * Stop holding this folder as a project. Nothing on disk is deleted.
   *
   * Named `onForget` and not `onDelete`, and the name is the argument. Papers
   * live in `.kehikot/paper/` now, so a control that erased that folder would
   * delete somebody's thesis from a menu item labelled with the word "project".
   * This undoes the add and leaves every file where it is.
   */
  onForget(id: number): void
  /** "Locate…": point a project whose folder is gone at where it went. Opens the folder browser. */
  onLocate?(id: number): void
  /** Which modules on the open kehikko offer their own storage view, for the Storage dialog. */
  storageViews?: StorageViews
  /** Where focus goes as the menu closes (`useMenuReturn`). */
  onCloseAutoFocus?: (event: Event) => void
  /** Set by `onCloseAutoFocus` while focus is handed back to the trigger: its tooltip stays down (`Hint`). */
  quiet?: MutableRefObject<boolean>
  /**
   * The breadcrumbs' first part (`PlaceCrumbs.tsx`): the project's name and its chevron as one control, the
   * name going from sight under 300 pixels. Absent: the chevron alone.
   */
  named?: boolean
}) {
  /* Which project has been asked about but not yet confirmed. One at a time:
     arming a second forgets the first, because two armed destructive controls
     on one screen is a way to press the wrong one. */
  const [arming, setArming] = useState<number | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [measuring, setMeasuring] = useState(false)
  const [shown, setShown] = useState(false)
  /* A row's gear: the menu closes and gives focus back first, so the settings window takes it. */
  const settings = (id: number) => {
    setShown(false)
    setTimeout(() => openProjectSettings(id), 0)
  }
  /* Settings' About links here too. */
  useEffect(() => onOpenStorage(() => setMeasuring(true)), [])
  const sort = usePickerSort('projects')
  const visits = useVisits()
  const listed = ordered(projects, sort, (one) => one.name, (one) => visits.projects[projectVisitKey(one.id)])

  const others = listed.filter((one) => one.id !== open?.id)
  /* Opened by the keyboard, the menu starts on the order switch, above the list. */
  const byKey = useRef(false)
  /*
   * Forget a project, in two presses.
   *
   * Armed rather than confirmed, for the reason every destructive control in
   * this workspace is: `confirm()` is unavailable inside a module frame and the
   * host should not be less careful than its modules. The first press says what
   * will happen and to what; the second does it.
   *
   * What it destroys is this project's kehikot — an arrangement somebody built
   * by hand — and nothing else. No file is touched.
   */
  const removal = (project: Project): Parameters<typeof Remove>[0] => ({
    armed: arming === project.id,
    label: `forget ${project.name}`,
    question: 'forget it, and its kehikot?',
    onArm: () => setArming(project.id),
    onConfirm: () => {
      setArming(null)
      onForget(project.id)
    },
  })
  /* Greyed when its folder is gone, and still openable: opening it shows why
     there is no canvas, and forgetting it still works. */
  const gone = (project: Project) => (project.missing ? ' text-muted-foreground line-through decoration-1' : '')
  /* Whether a kehikko here would have epics to pick. Said in the list rather
     than only after switching, because "this project has none" is the
     difference between a picker worth opening and one that looks broken. */
  const holds = (project: Project) =>
    project.missing ? (
      <MissingMark />
    ) : project.epics ? (
      <Layers className="text-muted-foreground size-3 shrink-0" />
    ) : (
      <span className="text-muted-foreground shrink-0 text-[10px]">no spaces</span>
    )

  return (
    <div className={named ? 'flex min-w-12 shrink-[3] items-center max-[300px]:min-w-5 max-[220px]:min-w-4' : 'flex min-w-6 shrink-[0.01] items-center max-[400px]:min-w-5 max-[220px]:min-w-4'}>
      <DropdownMenu
        open={shown}
        onOpenChange={(next) => {
          setShown(next)
          if (!next) setArming(null)
        }}
      >
        <DropdownMenuTrigger
          asChild
          onKeyDown={() => {
            byKey.current = true
          }}
          onPointerDown={() => {
            byKey.current = false
          }}
        >
          {named ? (
            <ProjectCrumb open={open} quiet={quiet} />
          ) : (
            <IconButton label={PROJECTS_LABEL} align="start" quiet={quiet} className="text-muted-foreground hover:text-foreground h-6 w-4 min-w-4" data-crumb-beside="" data-tour="project">
              <ChevronDown className="size-3" />
            </IconButton>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-72 max-w-[calc(100vw-1rem)]"
          onCloseAutoFocus={onCloseAutoFocus}
          onFocus={(event) => {
            if (!byKey.current || event.target === event.currentTarget) return
            byKey.current = false
            event.currentTarget.querySelector<HTMLElement>('[role="menuitemradio"], [data-tour="add-project"]')?.focus({ preventScroll: true })
          }}
        >
          {listed.length > 1 ? <SortSwitch picker="projects" label="projects" /> : null}
          {/* Every project, the open one in its place among them with its eye (`MenuRow`), no choice. */}
          {listed.map((project) => {
            const remove = removal(project)
            return (
              <MenuRow
                key={project.id}
                kind="menu"
                current={project.id === open?.id}
                name={<span className={gone(project)}>{project.name}</span>}
                said={project.name}
                marks={holds(project)}
                actions={
                  <>
                    {project.missing && onLocate ? (
                      <RowButton label={`locate ${project.name}`} about="point it at where its folder went" icon={FolderSearch} onPress={() => onLocate(project.id)} />
                    ) : null}
                    {/* Its own window of settings (base branch, map, modules kept running, trackers), this
                        project's or another's: the row opens the project, the gear its settings. The app's
                        settings are the gear in the strip. */}
                    <RowButton label={`Settings for ${project.name}`} icon={Settings} onPress={() => settings(project.id)} data-project-settings={project.id} />
                    <Remove {...remove} />
                  </>
                }
                pinned={remove.armed}
                onPick={armedSelect(remove.armed, () => setArming(null), () => onOpen(project.id))}
                attrs={{
                  onKeyDown: (event) => {
                    tabToRowButton('[data-project-settings]')(event)
                    removeKey(remove)(event)
                  },
                }}
              />
            )
          })}
          {open && others.length === 0 ? <NoOthers>No other projects.</NoOthers> : null}
          {/* At the end of the list of projects, which is where it was asked
              for and where the question it answers gets asked. */}
          <AddItem icon={<FolderPlus className="text-muted-foreground size-3 shrink-0" />} onAdd={() => setBrowsing(true)} tour="add-project">
            add a project…
          </AddItem>
          {/*
           * What every project's Kehikot data takes, and Kehikot's own. Here
           * because it is about all the projects at once, and this list is
           * where they all are; not in the header row, which has no room.
           */}
          <DropdownMenuItem onSelect={() => setMeasuring(true)}>
            <HardDrive className="text-muted-foreground size-3 shrink-0" />
            <span className="min-w-0 flex-1">storage…</span>
          </DropdownMenuItem>

          {/*
           * Whether the open project's `.kehikot/` is committed with it.
           *
           * ## Why this is in the projects menu and not in a settings screen
           *
           * It is a decision about ONE project, and this is the one place a
           * person is already looking at projects one at a time. A settings
           * screen would be a second place that has to name every project again
           * to say anything about one of them.
           *
           * ## Why it exists at all
           *
           * Nobody chose the old behaviour. Several modules each
           * called `withKehikotIgnored` the first time they created their
           * folder, so the rule appeared in somebody's repository the first time
           * a module happened to save something — four programs with an opinion
           * about one line, none of them able to take it back, and no moment
           * anybody witnessed. It stopped being defensible when the papers moved
           * into that folder: ignoring a person's own writing because it sits
           * beside a checklist is the opposite of what the rule was for.
           *
           * ## The two states, and the third
           *
           * Checked means the folder goes into the history. Unchecked means the
           * `.gitignore` keeps it out. A project with no git history of its own
           * gets neither — it gets the sentence, because a disabled checkbox
           * says only that something is impossible and never why. `git` is read
           * from the folder itself; see `hasGit`, which deliberately does not
           * look upwards, so a project nested inside somebody else's repository
           * lands here rather than writing a `.gitignore` into the middle of it.
           */}
          {open && (
            <>
              <DropdownMenuSeparator />
              {open.missing ? (
                <>
                  <div className="text-muted-foreground px-2 py-1.5 text-[11px] leading-snug">{MISSING_SAID}</div>
                  {onLocate ? (
                    <DropdownMenuItem onSelect={() => onLocate(open.id)}>
                      <FolderSearch className="text-muted-foreground size-3 shrink-0" />
                      <span className="min-w-0 flex-1">locate its folder…</span>
                    </DropdownMenuItem>
                  ) : null}
                </>
              ) : open.git ? (
                <>
                  <DropdownMenuItem onSelect={() => onShare(open.id, !open.shared)}>
                    <DropdownMenuCheck checked={open.shared} />
                    <span className="min-w-0 flex-1">
                      keep <span className="font-mono">.kehikot</span> in git
                    </span>
                  </DropdownMenuItem>
                  {/*
                   * What the setting means for the kehikot themselves, said
                   * beside it. The layout is written to the project either way
                   * — see `server/projects/kehikot.ts` — and whether it reaches another
                   * computer is exactly this checkbox. A person who unticked it
                   * and later wonders why their kehikko did not arrive on the
                   * other machine should find the answer here, next to the
                   * thing they unticked; this host does not change their
                   * `.gitignore` to make it arrive.
                   */}
                  <div className="text-muted-foreground px-2 pb-1.5 text-[11px] leading-snug">
                    {open.shared ? (
                      <>
                        Its kehikot are in <span className="font-mono">.kehikot/host/kehikot.json</span> and
                        travel with the repository.
                      </>
                    ) : (
                      <>
                        Its kehikot are written to <span className="font-mono">.kehikot/host/kehikot.json</span>,
                        but while the folder is ignored they stay on this computer.
                      </>
                    )}
                  </div>
                </>
              ) : (
                /* Not an item: there is nothing to press. A menu entry that
                   answers a press by doing nothing is worse than a line of
                   prose that says why there is nothing to press. */
                <div className="text-muted-foreground px-2 py-1.5 text-[11px] leading-snug">
                  <span className="font-mono">{open.name}</span> has no git history of its own, so there is
                  nothing here to keep <span className="font-mono">.kehikot</span> out of.
                </div>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Storage open={measuring} onOpenChange={setMeasuring} views={storageViews} />

      <Browser
        open={browsing}
        onOpenChange={setBrowsing}
        start={open?.path ?? null}
        onPick={(path) => {
          setBrowsing(false)
          onAdd(path)
        }}
      />
    </div>
  )
}

/**
 * The folder browser, which is server-backed, and that is not a shortcut.
 *
 * A browser cannot hand a page a real filesystem path. `showDirectoryPicker()`
 * returns an opaque handle: the page may read files THROUGH it and can never
 * learn where it points. What this host needs is the string
 * `/Users/somebody/Projects/thesis`, because that string becomes
 * `kehikot.context.projectPath` and every module joins its own subdirectory
 * onto it. A handle cannot be turned into that, by any means, on purpose.
 *
 * So the server lists directory NAMES and this draws them. Every refusal lives
 * on that side — see the four rules at the top of `server/projects/folders.ts` — and
 * this component decides nothing about where it may look. It walks down from
 * home, it walks up as far as the roots allow, and when the server says no it
 * shows the sentence the server gave.
 *
 * ## What a folder is, shown rather than assumed
 *
 * Repository, worktree, has-epics. The last is the one that changes what a
 * kehikko there can do, and showing it before the project is added is what
 * stops somebody adding one and then wondering why the epic picker is empty.
 */
export function Browser({
  open,
  onOpenChange,
  start,
  onPick,
  title = 'Add a project',
  description,
  pick = 'add this folder',
  pickOne = 'add',
  children,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  /** Where to start walking. The open project's folder, or the server's default. */
  start: string | null
  onPick(path: string): void
  /** The dialog's words, for a use other than adding ("Locate…"). Adding's own by default. */
  title?: string
  description?: ReactNode
  /** The button that picks the folder the dialog is standing in. */
  pick?: string
  /** The button on each row that picks that folder. */
  pickOne?: string
  /** Said above the buttons: a refusal, and what to do about it. */
  children?: ReactNode
}) {
  const [listing, setListing] = useState<Listing | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [at, setAt] = useState<string | null>(null)

  /* The dialog opens where the person already is. Starting at home every time
     would make "add the folder next to this one" a walk down from the top, and
     the commonest second project is a sibling of the first. */
  useEffect(() => {
    if (open) setAt(start)
  }, [open, start])

  const walk = useCallback((path: string | null) => {
    setAt(path)
  }, [])

  useEffect(() => {
    if (!open) return
    const stop = new AbortController()
    void (async () => {
      try {
        setListing(await fetchFolders(at, stop.signal))
        setTrouble(null)
      } catch (error) {
        if (stop.signal.aborted) return
        /* Where it was asked to start cannot be listed — the folder a missing
           project used to sit in may be gone too. Home, rather than a dialog
           with nowhere to walk from. */
        if (at !== null && at === start) {
          setAt(null)
          return
        }
        /* The server's own sentence. "That folder is outside the places this
           host will list" is something a person can act on; 403 is not. */
        setTrouble((error as Error).message)
      }
    })()
    return () => stop.abort()
  }, [open, at])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-2xl">
        <ModalHeader
          title={title}
          titleClassName="text-base"
          description={description ?? (
              <>
                A project is a folder — a repository, a git worktree, or any folder with work in it. It does
                not need spaces to be a project; you can make them once it is open.
              </>
            )}
          descriptionClassName="text-sm leading-relaxed"
        />
        {/* The folder list is what scrolls; the path above it and the buttons below stay put. */}
        <ModalBody scroll={false} className="gap-4 px-4 py-4 sm:px-5">

        {/* The path this dialog is standing in. `break-all` and its own row,
            because a path is the long unbreakable string that sets a
            min-content floor under everything sharing a line with it. */}
        <p className="text-muted-foreground font-mono text-[11px] break-all">
          {listing?.path ?? at ?? 'your home folder'}
        </p>

        {trouble ? <p className="text-destructive text-xs">{trouble}</p> : null}

        <div className="min-h-24 flex-1 overflow-y-auto overscroll-contain rounded-md border" data-modal-scroll="">
          <ul className="divide-y">
            {listing?.parent ? (
              <li>
                <button
                  type="button"
                  className="hover:bg-accent flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs"
                  onClick={() => walk(listing.parent)}
                >
                  <CornerLeftUp className="text-muted-foreground size-3 shrink-0" />
                  <span className="text-muted-foreground">up one</span>
                </button>
              </li>
            ) : null}
            {(listing?.entries ?? []).map((entry) => (
              <Row key={entry.path} entry={entry} onEnter={() => walk(entry.path)} onPick={onPick} pick={pickOne} />
            ))}
            {listing && !listing.entries.length && !trouble ? (
              <li className="text-muted-foreground px-3 py-3 text-xs">
                No folders in here. This one can still be added.
              </li>
            ) : null}
          </ul>
          {/* Said out loud rather than silently clipped: a list that quietly
              ends is a list somebody believes is the whole of it. */}
          {listing?.more ? (
            <p className="text-muted-foreground border-t px-3 py-2 text-[11px]">
              {listing.more} more folder{listing.more === 1 ? '' : 's'} in here are not listed.
            </p>
          ) : null}
        </div>

        {children}

        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            cancel
          </Button>
          {/* Adding the folder you are STANDING in, not one you highlighted.
              A walk has an obvious current place and a selection would be a
              second piece of state saying the same thing — and disagreeing with
              it the moment somebody walks without re-picking. */}
          <Button size="sm" disabled={!listing} onClick={() => listing && onPick(listing.path)} data-tour="add-folder">
            {pick}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

function Row({
  entry,
  onEnter,
  onPick,
  pick,
}: {
  entry: Entry
  onEnter(): void
  onPick(path: string): void
  pick: string
}) {
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        className="hover:bg-accent flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-xs"
        onClick={onEnter}
      >
        <ChevronRight className="text-muted-foreground size-3 shrink-0" />
        <span className="min-w-0 truncate">{entry.name}</span>
        {/* Plain words rather than badges. A shadcn `Badge` is
            `whitespace-nowrap` in its base, and a nowrap child sets a
            min-content floor under everything above it — which has already
            given a two-hundred pixel container an eleven-hundred pixel floor once in
            this codebase. Nothing here needs to be a badge. */}
        {entry.git ? (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-[10px]">
            <FolderGit2 className="size-3" /> repo
          </span>
        ) : null}
        {entry.worktree ? (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-[10px]">
            <FolderGit2 className="size-3" /> worktree
          </span>
        ) : null}
        {entry.epics ? (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-[10px]">
            <Layers className="size-3" /> spaces
          </span>
        ) : null}
      </button>
      <Hint label={pick === 'add' ? `add ${entry.name} as a project` : `${pick}: ${entry.name}`} side="left">
        <Button
          variant="ghost"
          size="sm"
          className="mr-1 h-6 shrink-0 px-2 text-[11px]"
          onClick={() => onPick(entry.path)}
        >
          {pick}
        </Button>
      </Hint>
    </li>
  )
}

/**
 * The breadcrumbs' first part: the project's name and chevron, one control that opens the projects menu at every
 * depth (`named`). Under 300 pixels the chevron alone. Its props come from the menu's trigger (`asChild`).
 */
function ProjectCrumb({ open, quiet, ...trigger }: { open: Project | null; quiet?: MutableRefObject<boolean> } & ComponentProps<typeof Button>) {
  const name = open?.name ?? 'no project'
  return (
    <Hint label={open ? <>Projects — {name}<span className="mt-0.5 block opacity-80">{open.path}</span></> : 'Projects'} align="start" quiet={quiet}>
      <Button type="button" variant="ghost" size="sm" aria-label={`${name}: projects`} data-crumb-beside="" data-crumb-project="" data-tour="project" className="text-muted-foreground hover:text-foreground h-6 min-w-0 shrink gap-1 px-1 text-xs font-normal has-[>svg]:px-1" {...trigger}>
        <span className="min-w-0 truncate max-[300px]:hidden" data-crumb-project-name="">
          {name}
        </span>
        <ChevronDown className="size-3 shrink-0" />
      </Button>
    </Hint>
  )
}
