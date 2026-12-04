import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { schemaFor } from 'kehikot-module-protocol'
import { useInboxColour, type InboxCountView } from '@/canvas/InboxCount.tsx'
import { useGoToPlace } from '@/canvas/useGoToPlace.ts'
import { useInbox } from '@/canvas/useInbox.ts'
import { useInboxNames } from './useInboxNames.ts'
import { placePieces, type Namer } from '@/shared/activity.ts'
import { fetchAdoption, fetchAfters, forgetAdoptions, onAdoptionsForgotten, postAdopt, postUntrack, undoLast } from '@/host/adoptClient.ts'
import { adoptWithStep } from '@/shared/adoption.ts'
import { adoptingAll, type Adopting_ } from './Adopting.tsx'
import { SETTINGS_INBOX_MODULE, nextChordSaid } from '@/shared/agentSettings.ts'
import { ORCHESTRATOR_INBOX_MODULE } from '@/shared/orchestrator.ts'

/** The host's lists whose lines are about Settings, not a place: pressed, they open Settings. */
const ABOUT_SETTINGS: ReadonlySet<string> = new Set([SETTINGS_INBOX_MODULE, ORCHESTRATOR_INBOX_MODULE])
import { onMac, openSettings } from '@/host/openSettings.ts'
import type { CanvasControls, GotoAnswer, GotoCall } from '@/host/ask.ts'
import { inProject, type Canvas } from '@/shared/canvases.ts'
import { foundKey, freshness, isOffer, nextOf, walkFirst, type Entry, type LastNext, type NoticeLine } from '@/shared/inbox.ts'
import { namerOf, spacesChanged } from '@/host/inboxNames.ts'
import { INBOX_CAPABILITY, addWords, chordGoes, countLook, inboxModuleOf, needingCount, readsNextProject, topItems, type InboxListed } from '@/host/inboxBar.ts'
import { fetchLink, fetchLog, postWent } from '@/host/inboxClient.ts'
import { captured, focusWhenReleased, goesToConversation, waitForLanding } from '@/host/goToIt.ts'
import { answerInbox, nextKeyOf, type InboxDoor, type NextTold } from '@/host/inboxDoor.ts'
import { fetchNotices, postNoticeAct, postNoticeReply, postNoticeUse, postNoticeWrite } from '@/host/noticesClient.ts'
import { clearingDoor } from '@/host/clearingClient.ts'
import { fetchMessages, onMessagesChanged, postMute } from '@/host/messagesClient.ts'
import { openModuleList } from '@/host/moduleList.ts'
import { onNextEvent } from '@/host/nextEvent.ts'
import { fetchOfficial, installOfficial } from '@/host/official.ts'
import type { Presses } from '@/host/presses.ts'
import type { Epics as HeldEpics, Project } from '@/shared/projects.ts'
import type { RegistryView } from '@/host/registry.ts'
import type { Origin } from '@/shared/jump.ts'
import type { SpaceActivity } from '@/host/spaceRecency.ts'
import type { subjectOf, SubjectEdit } from '@/shared/subject.ts'
import { NOTICES_MODULE } from '@/shared/noticeBoard.ts'
import { TRACKER_NOTICES_MODULE, type NoticeLink } from '@/shared/trackerNotices.ts'
import { STARTS_MODULE, startOfItem } from '@/shared/serviceCalls.ts'
import { fetchStart } from '@/host/serviceCallsClient.ts'
import { openUpdates } from '@/host/updates.ts'
import { openWhatsNew } from '@/host/whatsNewClient.ts'
import { MENTIONS_MODULE, parseMentionId } from '@/shared/whatsNewMentions.ts'

/*
 * The Inbox, as the page wires it, in two hooks called where their parts stood
 * in `App.tsx` — on either side of the three arrival effects (an Inbox item in
 * another project, an agent's jump, a module's `view.goto`), which stay in
 * `App.tsx` in their order:
 *
 *   - `useInboxRecord`: the ONE record (`useInbox`), what reaches it from the
 *     modules and the stream, and going to an item (`goToEntry`, through
 *     `useGoToPlace`);
 *   - `useInboxWiring`: "Next that needs me" (Alt+Shift+N), the bar's count and
 *     its panel, "Messages to agents", the module that shows the Inbox told the
 *     record changed, and the Inbox answered to a module's page with its
 *     adoption.
 *
 * Moved as it was; every effect keeps its place among the page's.
 */

/**
 * What telling a module its item was gone to is, once the host is there. Go to it on a module's question
 * (protocol 2.120.0, `host/goToIt.ts`): what of its conversation is open is captured NOW, at the press; the
 * page is asked to land on the question, and the container gets the keyboard once the key that pressed is
 * let go. The captured entries are cleared only when the page landed (or, a module before 2.120.0, said
 * nothing); a go that did not reach it clears none. Any other item: the module is told, as before.
 */
/** The page's open entries of a project: the open project's, or another's it holds. */
function entriesIn(inbox: { open: readonly Entry[]; others: readonly { project: { id: number }; entries: readonly Entry[] }[] }, project: number, open: number | null): readonly Entry[] {
  if (project === open) return inbox.open
  return inbox.others.find((one) => one.project.id === project)?.entries ?? []
}

function tellArrived(presses: Presses, entry: Entry, entries: readonly Entry[], project: number, registry: RegistryView | null): () => void {
  if (!goesToConversation(entry)) return () => void presses.opened(entry.module, entry.id)
  const keys = captured(entries, entry)
  /* How long to wait, and what silence means, follows the page's protocol (`waitForLanding`). */
  const protocol = registry?.presences.find((one) => one.id === entry.module)?.module?.build?.protocol
  return () => {
    const landing = waitForLanding(keys, (went) => void postWent(project, went), undefined, undefined, undefined, protocol)
    if (!presses.opened(entry.module, entry.id, landing)) {
      landing.cancel()
      return
    }
    focusWhenReleased(() => void presses.focus(entry.module))
  }
}

export interface InboxRecordInputs {
  registry: RegistryView | null
  here: readonly Canvas[]
  canvases: readonly Canvas[]
  about: ReturnType<typeof subjectOf>
  open: { key?: string } | null
  projectId: number | null
  projects: readonly Project[]
  held: HeldEpics | null
  presses: Presses
  setOpenId: (next: number | null) => void
  onProject: (id: number) => void
  setTrouble: Dispatch<SetStateAction<string | null>>
  reactsOf: (id: string) => readonly string[] | undefined
  whenShownRef: { readonly current: (then: () => void) => void }
  gotoHereRef: { readonly current: (call: GotoCall, from?: string) => GotoAnswer }
  changeSubjectRef: { readonly current: (edit: SubjectEdit) => void }
  projectRef: { readonly current: number | null }
  setSelectedByRef: { readonly current: Dispatch<SetStateAction<Record<number, string | null>>> }
  showLinkRef: { readonly current: (link: NoticeLink) => void }
  takeOfferRef: { readonly current: (entry: Entry, project: number, from?: Origin | null) => void }
  /** Where the person is as a go begins, and the Go back mark it leaves (`useProjectSwitch`). */
  origin: () => Origin | null
  /**
   * Go to it on a module's question into the Spaces Map (protocol 2.121.0, `useSpacesMap.goTo`): true when the map
   * opened on its node with the panel framing that session, and nothing else is done; false, the place is gone to.
   */
  mapGoRef?: { readonly current: ((entry: Entry, project: number) => boolean) | null }
  leaveMark: (from: Origin, note: string | null, taken: () => void) => void
  kehikkoRef: { readonly current: { key?: string } | null }
  /* Assigned here: what reaches the record from a module, the stream, and a legacy notice. */
  activityRef: MutableRefObject<NonNullable<CanvasControls['activity']>>
  inboxWokeRef: MutableRefObject<((project: number, rev: number | null) => void) | null>
  legacyNoticeRef: MutableRefObject<(from: string, payload: unknown) => void>
}

/** An entry about no place on a canvas, opened where it belongs: true when it was one. */
function openedNoPlace(entry: Entry): boolean {
  /* The agent sync's lines, and the project orchestrator's own, have no place on a canvas: they are about Settings. */
  if (ABOUT_SETTINGS.has(entry.module)) {
    openSettings()
    return true
  }
  /* A mention in What's new has no place either: it opens What's new at that release. */
  if (entry.module === MENTIONS_MODULE) {
    const at = parseMentionId(entry.id)
    openWhatsNew(at ?? undefined)
    return true
  }
  return false
}

/** Whether Go to it on an entry opened the Spaces Map on it instead (`mapGoRef`); never when the place itself was asked for. */
function intoTheMap(entry: Entry, project: number, how: { place?: boolean }, mapGoRef: InboxRecordInputs['mapGoRef']): boolean {
  if (how.place || !goesToConversation(entry)) return false
  return mapGoRef?.current?.(entry, project) === true
}

/** Going to what a conversation had started: its agent's container at its place, told which conversation. */
function goToStart(entry: Entry, project: number, go: (entry: Entry, project: number) => void, trouble: (said: string) => void): void {
  void fetchStart(project, startOfItem(entry.id) ?? 0).then((got) => {
    if (!got) return trouble('What was started there could not be read. Try again in a moment.')
    go({ ...entry, module: got.agent.module, name: got.agent.name, id: got.session ?? entry.id }, project)
  })
}

/** The record, and going to an item of it. */
export function useInboxRecord({
  registry,
  here,
  canvases,
  about,
  open,
  projectId,
  projects,
  held,
  presses,
  setOpenId,
  onProject,
  setTrouble,
  reactsOf,
  whenShownRef,
  gotoHereRef,
  changeSubjectRef,
  projectRef,
  setSelectedByRef,
  showLinkRef,
  takeOfferRef,
  origin,
  leaveMark,
  kehikkoRef,
  activityRef,
  inboxWokeRef,
  legacyNoticeRef,
  mapGoRef,
}: InboxRecordInputs) {
  /*
   * What the modules say they are doing (`activity.set`) and the lines they
   * emit (`kehikot.notifications@1`): ONE record, the Inbox, kept by the server
   * per project (`server/inbox/inbox.ts`) and drawn as small dots on what already
   * exists plus the one control in the bar. See `shared/inbox.ts`. A module
   * that is not answering keeps what it had open, marked; what one taken off
   * every kehikko of the project had is closed, and stays in the log.
   */
  const inboxPlaced = useMemo(() => new Set(here.flatMap((one) => one.placements.map((p) => p.i))), [here])
  const inboxAnswering = useMemo(
    () => (registry ? new Set(registry.presences.filter((p) => p.condition === 'ready').map((p) => p.id)) : null),
    [registry],
  )
  const activityAt = useMemo(
    () => ({ epic: about.epic, parts: about.parts, kehikko: open?.key ?? null }),
    [about.epic, about.parts, open?.key],
  )
  const moduleName = useCallback(
    (module: string) => registry?.presences.find((p) => p.id === module)?.name ?? module,
    [registry],
  )
  const inboxProjects = useMemo(() => projects.map(({ id, name, path, uid }) => ({ id, name, path, uid: uid ?? null })), [projects])
  /* A module's page answered a greeting: it is a new page, whose list the Inbox waits for. */
  const inboxGreetedRef = useRef<(module: string) => void>(() => undefined)
  /*
   * The ONE record, kept by the server per project. Drawn by the module that shows the Inbox
   * (protocol 2.79.0, `inbox:person`) on a kehikko where the person placed it, and by the bar's
   * small count; the host sounds nothing and pops nothing up (`host/inboxBar.ts`).
   */
  const inbox = useInbox({
    project: projectId,
    projects: inboxProjects,
    placed: inboxPlaced,
    answering: inboxAnswering,
    at: activityAt,
    nameOf: moduleName,
  })
  activityRef.current = inbox.receive
  inboxGreetedRef.current = inbox.greeted
  inboxWokeRef.current = (id, rev) => {
    /* The stream reopened: what changed meanwhile was told to nobody, the names of spaces among it. */
    if (id < 0) spacesChanged(null)
    inbox.refresh(id < 0 ? undefined : id, rev)
  }
  legacyNoticeRef.current = (from, payload) => {
    const parsed = schemaFor('kehikot.notifications@1')?.safeParse(payload)
    if (!parsed?.success) return
    inbox.notice(from, parsed.data as NoticeLine, kehikkoRef.current?.key)
  }
  const activityNames = useMemo<Namer>(() => namerOf(held, here), [held, here])
  /* The other projects' names, for their items' places. */
  const spacesElsewhere = useInboxNames(inbox.others)
  const namesOf = useCallback(
    (project: number): Namer => namerOf(spacesElsewhere[project] ?? null, inProject(canvases, project)),
    [spacesElsewhere, canvases],
  )
  /* Light a module's container on the open kehikko: after a move, once the screen has caught up. */
  const flashContainer = useCallback((module: string, later: boolean) => {
    const flash = () => {
      const element = [...document.querySelectorAll<HTMLElement>('[data-module]')].find(
        (one) => one.dataset.module === module,
      )
      if (!element) return
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      element.setAttribute('data-activity-flash', '')
      window.setTimeout(() => element.removeAttribute('data-activity-flash'), 1600)
    }
    /* Once the kehikko it is on is shown: lit while it is still being
       prepared out of sight, the light would be spent before anybody saw it. */
    const whenShown = () => whenShownRef.current(flash)
    if (later) window.setTimeout(whenShown, 300)
    else whenShown()
  }, [])
  /* Whether the Inbox's panel is open, held here so that the keyboard can open it. */
  const [inboxOpen, setInboxOpen] = useState(false)
  /*
   * An item of another project: that project is opened, and once its epics
   * have been read again — `held` goes to null on the switch and back — the
   * item is gone to as any other. Never on the epics of the project left.
   */
  const goElsewhere = useRef<{ project: number; entry: Entry; cleared: boolean } | null>(null)
  /* Where the person was when the go being made began: the Go back mark it leaves is to there. */
  const goFrom = useRef<Origin | null>(null)
  /*
   * Pressing an item goes to where it happened (`host/goToPlace.ts`): its
   * project, its kehikko by key, its epic and parts, and then its module's
   * container is lit THERE — with the pickers' own functions. Where that stops
   * short, or the item named no place, a line says so (`WentTo`).
   */
  const placeGo = useGoToPlace({
    here: { project: projectId, epic: about.epic, parts: about.parts, kehikko: open?.key ?? null },
    targetOf: (project) => ({
      project,
      kehikot: inProject(canvases, project).flatMap((one) =>
        one.key === undefined ? [] : [{ key: one.key, name: one.name, modules: one.placements.map((p) => p.i) }],
      ),
      epics: project === projectId && held ? held.epics.map((one) => one.slug) : null,
    }),
    switchProject: (project, entry) => {
      goElsewhere.current = { project, entry, cleared: false }
      onProject(project)
    },
    openKehikko: (key) => {
      const target = here.find((one) => one.key === key)
      if (target) setOpenId(target.id)
    },
    goto: (call) => gotoHereRef.current(call),
    highlight: flashContainer,
    /* The module is told which of its items the person opened (protocol 2.35.0), once it is
       there to hear it: after the place's context has gone out, on the kehikko now shown —
       `flashContainer`'s timing. A page still loading is told when it answers. */
    arrived: (entry, later, project) => {
      const tell = tellArrived(presses, entry, entriesIn(inbox, project, projectId), project, registry)
      if (later) window.setTimeout(() => whenShownRef.current(tell), 300)
      else tell()
    },
    /* A tracker notice goes to a kehikko where a module reacts to what is picked, and picks its
       ref there — the host's own pick, so nobody is its setter. */
    reactsOf,
    pick: (refs) => {
      changeSubjectRef.current({ selection: [...refs] })
      const id = projectRef.current
      if (id !== null) setSelectedByRef.current((was) => (was[id] === null ? was : { ...was, [id]: null }))
    },
    landed: (note, clearNote) => {
      const from = goFrom.current
      goFrom.current = null
      if (from) leaveMark(from, note, clearNote)
    },
    outside: (entry, project) => {
      void fetchLink(project, entry.module, entry.id).then((link) => {
        if (link) showLinkRef.current(link)
        else setTrouble(`Where ${entry.label} is could not be read yet. It is read with the next tracker reading.`)
      })
    },
  })
  const goToEntry = useCallback(
    (entry: Entry, project: number | null = projectId, how: { place?: boolean } = {}) => {
      if (project === null) return
      /* A go pressed while another is on its way to its project takes its place: the person is back
         from both where the first began, which is the last place they stood. */
      const from = goElsewhere.current && goFrom.current ? goFrom.current : origin()
      goElsewhere.current = null
      goFrom.current = null
      /* An agent's offer goes as its jump would, with Go back, and is closed once taken. */
      if (isOffer(entry)) {
        setInboxOpen(false)
        takeOfferRef.current(entry, project, from)
        return
      }
      if (entry.state === 'done') inbox.see([entry], project)
      setInboxOpen(false)
      if (openedNoPlace(entry)) return
      /* What a conversation had started: its agent's container at its place, told which conversation. */
      if (entry.module === STARTS_MODULE) {
        goFrom.current = from
        goToStart(entry, project, placeGo.go, setTrouble)
        return
      }
      /* A notice proposed to be kept is about no place: Keep and Decline are where it is drawn. */
      if (entry.module === NOTICES_MODULE) return
      /* A module's question whose module has a view: the Map, on its node, framing that conversation (unless the
         person asked for the place itself — the panel's Open kehikko). */
      if (intoTheMap(entry, project, how, mapGoRef)) return
      goFrom.current = from
      placeGo.go(entry, project)
    },
    [inbox, projectId, placeGo.go, origin],
  )

  return { inbox, inboxGreetedRef, moduleName, activityNames, namesOf, flashContainer, inboxOpen, setInboxOpen, goElsewhere, placeGo, goToEntry }
}

/**
 * An item of another project, gone to once that project's epics are read there: the rule of the
 * page's other arrivals (`useAgentArrival`), and called in `App.tsx` just before them.
 */
export function useInboxArrival(
  goElsewhere: ReturnType<typeof useInboxRecord>['goElsewhere'],
  projectId: number | null,
  held: HeldEpics | null,
  go: (entry: Entry, project: number) => void,
) {
  useEffect(() => {
    const pending = goElsewhere.current
    if (!pending) return
    if (pending.project !== projectId) {
      /* They left again before it was read: the go is over, and never made on a later visit. */
      if (pending.cleared) goElsewhere.current = null
      return
    }
    if (held === null) {
      pending.cleared = true
      return
    }
    if (!pending.cleared) return
    goElsewhere.current = null
    go(pending.entry, pending.project)
  }, [projectId, held, go])
}

export interface InboxWiringInputs {
  inbox: ReturnType<typeof useInbox>
  registry: RegistryView | null
  open: { key?: string; placements: readonly { i: string }[] } | null
  projectId: number | null
  project: { name: string } | null
  projects: readonly Project[]
  about: ReturnType<typeof subjectOf>
  presses: Presses
  moduleName: (module: string) => string
  activityNames: Namer
  /** Another project's names. */
  namesOf: (project: number) => Namer
  flashContainer: (module: string, later: boolean) => void
  inboxOpen: boolean
  setInboxOpen: Dispatch<SetStateAction<boolean>>
  goToEntry: (entry: Entry, project?: number | null, how?: { place?: boolean }) => void
  setTrouble: Dispatch<SetStateAction<string | null>>
  onPlaceRef: { readonly current: (id: string) => void }
  /* Assigned here: the Inbox answered to a module's page. */
  inboxAskRef: MutableRefObject<NonNullable<CanvasControls['inbox']>>
}

type Lines = ReadonlyMap<string, { said: string; undo: boolean }>
const NO_LINES: Lines = new Map()
/** Whether two readings of the items' lines say the same. */
const sameLines = (a: Lines, b: Lines): boolean => a.size === b.size && [...a].every(([key, one]) => b.get(key)?.said === one.said && b.get(key)?.undo === one.undo)

/**
 * Each tracker item's line after its last adopt or untrack (protocol 2.88.0), or while an agent has it,
 * read again with the Inbox. They are read after the record they belong to was told, so the Inbox
 * modules are told again (`tell`) when a line differs; a page showed the one before otherwise.
 */
function useAfters(projectId: number | null, rev: number, tell: () => void): Lines {
  const [afters, setAfters] = useState<Lines>(NO_LINES)
  const tellRef = useRef(tell)
  tellRef.current = tell
  useEffect(() => {
    if (projectId === null) return
    let live = true
    void fetchAfters(projectId).then((got) => live && setAfters((was) => (sameLines(was, got) ? was : got)))
    return () => {
      live = false
    }
  }, [projectId, rev])
  useEffect(() => tellRef.current(), [afters])
  return afters
}

/** Next, the bar's count, the messages' mutes, and the Inbox a module's page is answered. */
export function useInboxWiring({
  inbox,
  registry,
  open,
  projectId,
  project,
  projects,
  about,
  presses,
  moduleName,
  activityNames,
  namesOf,
  flashContainer,
  inboxOpen,
  setInboxOpen,
  goToEntry,
  setTrouble,
  onPlaceRef,
  inboxAskRef,
}: InboxWiringInputs) {
  /* "Next that needs me": the most pressing open item and, pressed again, the
     next, across projects, kehikot, epics and parts. See `nextOf`. What it last went to names its
     project, so that the walk goes on after the switch that going there makes. */
  const [lastNext, setLastNext] = useState<LastNext | null>(null)
  const first = walkFirst(lastNext, projectId)
  const nextFound = useMemo(
    () => nextOf([{ project: projectId, entries: inbox.open }, ...inbox.others.map((one) => ({ project: one.project.id, entries: one.entries }))], lastNext?.key ?? null, first),
    [projectId, inbox.open, inbox.others, lastNext, first],
  )
  const nextSaid = nextFound ? foundKey(nextFound) : null
  /* The open project's record as the space picker reads it: every open item for when a space last saw
     activity (agent sessions, modules, tracker news alike), the live ones for its dots. One said to be
     working by a module that is not running lights none: that dot says it is going on now. */
  const spaceActivity = useMemo<SpaceActivity[]>(() => {
    const live = new Set(inbox.live)
    return inbox.all.map((one) => ({ state: one.state, ...(one.place ? { place: one.place } : {}), entered: one.entered, live: live.has(one) && !(one.quiet && one.state === 'working') }))
  }, [inbox.all, inbox.live])
  /*
   * The module that shows the Inbox (protocol 2.79.0): whichever registered module declares
   * `inbox:person`, else the official list's entry whose role is `inbox` (`inboxModuleOf`). The
   * list is read only once a popover needs it and no registered module answers.
   */
  const [listed, setListed] = useState<readonly InboxListed[]>([])
  const inboxModule = useMemo(
    () =>
      inboxModuleOf(
        (registry?.presences ?? []).map((one) => ({ id: one.id, name: one.name ?? one.id, icon: one.icon ?? null, uses: one.module?.declares?.uses ?? [] })),
        listed,
      ),
    [registry, listed],
  )
  const inboxPlacedHere = inboxModule !== null && (open?.placements ?? []).some((p) => p.i === inboxModule.id)
  useEffect(() => {
    if (!inboxOpen || listed.length || (inboxModule && inboxModule.registered)) return
    let cancelled = false
    void fetchOfficial()
      .then((got) => !cancelled && setListed(got.modules.map((one) => ({ id: one.id, name: one.name, icon: one.icon ?? null, role: one.role ?? null, installed: one.installed }))))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [inboxOpen, listed.length, inboxModule])
  /* The Inbox modules on the open kehikko: who is told the record changed (`kehikot.inbox`). */
  const inboxModulesRef = useRef<readonly string[]>([])
  /* The other projects' lines after an adopt or untrack (protocol 2.88.0): read for each revision of a
     record that holds a tracker item, as the open project's are below. */
  const [aftersElsewhere, setAftersElsewhere] = useState<Readonly<Record<number, ReadonlyMap<string, { said: string; undo: boolean }>>>>({})
  const aftersFor = useRef(new Map<number, number>())
  useEffect(() => {
    for (const { project: { id }, rev, entries } of inbox.others) {
      if (aftersFor.current.get(id) === rev || !entries.some((one) => one.module === TRACKER_NOTICES_MODULE)) continue
      aftersFor.current.set(id, rev)
      void fetchAfters(id).then((got) => {
        if (aftersFor.current.get(id) !== rev) return
        setAftersElsewhere((was) => (JSON.stringify([...(was[id] ?? [])]) === JSON.stringify([...got]) ? was : { ...was, [id]: got }))
      })
    }
  }, [inbox.others])
  inboxModulesRef.current = (registry?.presences ?? [])
    .filter((one) => one.module?.declares?.uses?.includes(INBOX_CAPABILITY))
    .map((one) => one.id)
  /* The other projects' records by their revision, and what their places are called: the two things a
     page reads of them. Not how many items they hold: one that changed at the same count is news too. */
  const othersRev = useMemo(
    () =>
      JSON.stringify(
        inbox.others.map(({ project: { id, name }, rev, entries }) => {
          const names = namesOf(id)
          return [id, name, rev, freshness(entries), entries.map((one) => placePieces(one.place, names))]
        }),
      ),
    [inbox.others, namesOf],
  )
  /* How fresh the open project's items are can change under one revision (`useInbox`'s `refresh`). */
  const fresh = useMemo(() => freshness(inbox.open), [inbox.open])
  useEffect(() => {
    for (const id of inboxModulesRef.current) presses.inbox(id, { kind: 'changed', rev: inbox.rev })
  }, [inbox.rev, fresh, othersRev, inbox.muted, nextSaid, aftersElsewhere, presses])
  /* What an item offers to adopt is kept (`fetchAdoption`) until the record or the modules here change. */
  const modulesSaid = (registry?.presences ?? []).map((one) => `${one.id}@${one.module?.version ?? ''}:${one.condition}`).join(',')
  /* A change of the record reaches the Inbox modules by the press above; anything else that changes an offer is told below. */
  useEffect(() => forgetAdoptions({ tell: false }), [inbox.rev, othersRev])
  useEffect(() => forgetAdoptions(), [modulesSaid])
  /* What an item offers may differ (the modules here, the primary agent, an adoption): the Inbox modules are told, so they ask again then and never on a clock. */
  const inboxRevRef = useRef(inbox.rev)
  inboxRevRef.current = inbox.rev
  useEffect(
    () => onAdoptionsForgotten(() => {
      for (const id of inboxModulesRef.current) presses.inbox(id, { kind: 'changed', rev: inboxRevRef.current })
    }),
    [presses],
  )
  /* The last Next the host told a page: its `inbox.open` of that item is the person's press. */
  const nextToldRef = useRef<NextTold | null>(null)
  /* Go to the Inbox's container on this kehikko: lit, and the keyboard handed to it. */
  const focusInbox = useCallback(() => {
    if (!inboxModule) return
    flashContainer(inboxModule.id, false)
    presses.focus(inboxModule.id)
  }, [inboxModule, flashContainer, presses])
  const goNextRef = useRef<() => void>(() => undefined)
  goNextRef.current = () => {
    if (chordGoes(inboxPlacedHere) === 'popover' || !inboxModule) {
      setInboxOpen(true)
      return
    }
    const next = nextFound ? nextKeyOf(nextFound, projectId) : null
    if (nextFound) {
      const key = foundKey(nextFound)
      setLastNext({ key, first, from: projectId, to: nextFound.project })
      /* A page from before `next.project` would open this project's item by that key, or none. */
      if (next?.project !== undefined && !readsNextProject(registry?.presences.find((one) => one.id === inboxModule.id)?.module?.build?.protocol)) {
        nextToldRef.current = null
        goToEntry(nextFound.entry, nextFound.project)
        return
      }
      nextToldRef.current = { module: inboxModule.id, key, at: Date.now() }
    }
    focusInbox()
    presses.inbox(inboxModule.id, { kind: 'next', rev: inbox.rev, next })
  }
  /* Alt+Shift+N. By `code`, so the Option key's dead keys on a Mac do not
     matter; not in a text field. The host keeps the chord; the Inbox module
     goes to the item (`chordGoes`). The desktop app's menu item does the same
     through `onNextEvent`, wherever the keyboard is: it was pressed as a menu. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.code !== 'KeyN') return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      event.preventDefault()
      goNextRef.current()
    }
    window.addEventListener('keydown', onKey)
    const off = onNextEvent(() => goNextRef.current())
    return () => {
      window.removeEventListener('keydown', onKey)
      off()
    }
  }, [])
  /* Whether the open project has messages between agent sessions (protocol 2.41.0): the Inbox's
     control is then there to reach them, even with nothing else in it. */
  const [, setMessageCount] = useState(0)
  /* "Messages to agents" off, per module in the open project (`host/messagesUse.ts`): read with the count. */
  const [messagesMuted, setMessagesMuted] = useState<ReadonlySet<string>>(() => new Set())
  const muteMessages = useCallback(
    (module: string, muted: boolean) => {
      if (projectId === null) return
      void postMute(projectId, module, muted).then((now) => now && setMessagesMuted(new Set(now)))
    },
    [projectId],
  )
  useEffect(() => {
    if (projectId === null) {
      setMessageCount(0)
      setMessagesMuted(new Set())
      return
    }
    let cancelled = false
    const read = () =>
      void fetchMessages(projectId, 0).then((got) => {
        if (cancelled || !got) return
        setMessageCount(got.count)
        setMessagesMuted((was) => (was.size === got.muted.length && got.muted.every((one) => was.has(one)) ? was : new Set(got.muted)))
      })
    read()
    const off = onMessagesChanged((project) => project === projectId && read())
    return () => {
      cancelled = true
      off()
    }
  }, [projectId])

  /* "Use inbox" off, named for the panel: the way back is where the muting is said. */
  const mutedModules = useMemo(
    () => [...inbox.muted].map((id) => ({ id, name: moduleName(id) })).sort((a, b) => a.name.localeCompare(b.name)),
    [inbox.muted, moduleName],
  )
  /* "Add <Inbox> to this kehikko": placed at once when it is registered, else installed from the
     list and placed when the registry has it. */
  const [placing, setPlacing] = useState<string | null>(null)
  const [installing, setInstalling] = useState<string | null>(null)
  useEffect(() => {
    if (placing === null || !registry?.presences.some((one) => one.id === placing)) return
    if (!(open?.placements ?? []).some((p) => p.i === placing)) onPlaceRef.current(placing)
    setPlacing(null)
    setInstalling(null)
  }, [placing, registry, open?.placements])
  const [inboxColour, setInboxColour] = useInboxColour()
  const inboxCount = useMemo<InboxCountView | null>(() => {
    if (projectId === null) return null
    const needing = needingCount(inbox.open, inbox.others)
    return {
      look: countLook(needing, inboxColour, nextChordSaid(onMac())),
      module: inboxModule ? { id: inboxModule.id, name: inboxModule.name, icon: inboxModule.icon } : null,
      placedHere: inboxPlacedHere,
      onFocusInbox: focusInbox,
      open: inboxOpen,
      onOpenChange: setInboxOpen,
      offer:
        inboxModule && !inboxPlacedHere && open
          ? {
              label: addWords(inboxModule.name),
              busy: installing,
              run: () => {
                setInboxOpen(false)
                if (inboxModule.registered) {
                  onPlaceRef.current(inboxModule.id)
                  return
                }
                setInstalling(`Installing ${inboxModule.name}…`)
                setPlacing(inboxModule.id)
                void installOfficial(inboxModule.id).catch((error: unknown) => {
                  setPlacing(null)
                  setInstalling(null)
                  setTrouble(error instanceof Error ? error.message : String(error))
                })
              },
            }
          : null,
      items: topItems([...inbox.open, ...inbox.others.flatMap((one) => one.entries)], undefined, Date.now()),
      colour: inboxColour,
      onColour: setInboxColour,
      /* Messages between agent sessions in the open project (protocol 2.41.0): read-only, at the foot. */
      messages: { project: projectId, nameOf: moduleName, muted: messagesMuted, onMute: muteMessages },
    }
  }, [projectId, inbox.open, inbox.others, inboxColour, setInboxColour, inboxModule, inboxPlacedHere, focusInbox, inboxOpen, open, installing, moduleName, messagesMuted, muteMessages])

  /*
   * The person's Inbox, answered to a module's page that declares `inbox:person` (protocol
   * 2.79.0): from what this page holds, through the page's own routes. See `host/inboxDoor.ts`.
   */
  const inboxDoorRef = useRef<InboxDoor | null>(null)
  const afters = useAfters(projectId, inbox.rev, () => {
    for (const id of inboxModulesRef.current) presses.inbox(id, { kind: 'changed', rev: inboxRevRef.current })
  })
  /* The adoption dialog with the person's agent for Kehikot's own tasks, when one is open. */
  const [adopting, setAdopting] = useState<Adopting_ | null>(null)
  /** Moves when any project's record does: what the dialog of an adoption reads again on. */
  const adoptionNews = `${inbox.rev}|${othersRev}`
  /** The open kehikko's key, for the open project alone: another project's item is adopted on a kehikko of its own. */
  const keyHere = (project: number | null): string | null => (project === projectId ? (open?.key ?? null) : null)
  inboxDoorRef.current = {
    entries: () => inbox.open,
    elsewhere: () => inbox.others,
    muted: () => mutedModules,
    earlier: () => inbox.earlier,
    rev: () => inbox.rev,
    next: () => nextFound,
    at: () => ({ epic: about.epic, kehikko: open?.key ?? null }),
    names: () => activityNames,
    namesOf,
    moduleOf: (id) => registry?.presences.find((one) => one.id === id) ?? null,
    projectId: () => projectId,
    now: () => Date.now(),
    projectName: () => project?.name ?? null,
    log: (scope, offset, limit) =>
      projectId === null ? Promise.resolve(null) : fetchLog(projectId, { scope, epic: about.epic, kehikko: open?.key ?? null }, offset, limit),
    act: (what, keys, scope, inProject) => inbox.act(what, keys, { scope, epic: about.epic, kehikko: open?.key ?? null }, inProject),
    answer: (entry, said, inProject) => inbox.answer(entry, said, true, inProject),
    open: (entry, inProject) => goToEntry(entry, inProject ?? projectId),
    use: (module, on) => inbox.use(module, on),
    hasProject: (id) => projects.some((one) => one.id === id),
    notices: {
      read: (inProject) => fetchNotices(inProject ?? projectId ?? 0),
      act: (params, inProject) => postNoticeAct(inProject ?? projectId ?? 0, params),
      write: (params, inProject) => postNoticeWrite(inProject ?? projectId ?? 0, params),
      reply: (params, inProject) => postNoticeReply(inProject ?? projectId ?? 0, params),
      use: (params) => postNoticeUse(params),
    },
    /* The person's Undo of what an agent closed or a proposal cleared (`clearing.ts`). */
    clearing: clearingDoor(projectId),
    adopting: {
      afters: (inProject) => (inProject === undefined || inProject === projectId ? afters : (aftersElsewhere[inProject] ?? new Map())),
      /* The kehikko the person is on names the agent that would do the task: in this project only. */
      adoption: (key, inProject) => fetchAdoption(inProject ?? projectId ?? 0, key, keyHere(inProject ?? projectId)),
      /* In another project, a kehikko of that project: never the key of the one open here. */
      adopt: (key, epic, parts, inProject) => postAdopt(inProject ?? projectId ?? 0, key, epic, parts, keyHere(inProject ?? projectId)),
      adoptWith: async (key, inProject) => {
        const at = inProject ?? projectId
        if (at === null) return 'no-agent'
        /* Never a dead end (`adoptWithStep`): the agent's dialog, the choice of agent in it, the update
           the agent module needs, or the module list to add one. */
        const got = await fetchAdoption(at, key, keyHere(at), { fresh: true })
        /* The host's server did not answer: say so in its words, not as "no agent". */
        if (got.outcome === 'declined' && got.why) return { why: got.why }
        const step = adoptWithStep(got)
        if (step.kind === 'dialog') setAdopting(adoptingAll(entriesIn(inbox, at, projectId), at, key))
        else if (step.kind === 'update') openUpdates(step.module)
        else if (step.kind === 'add') openModuleList()
        return step.kind === 'none' ? 'no-agent' : 'opened'
      },
      untrack: (key, inProject) => postUntrack(inProject ?? projectId ?? 0, key),
      /* The last dismissal first: it is what the item is gone for. Else its last adopt or untrack. */
      undo: (key, inProject) => undoLast(() => inbox.undismiss(key, inProject), inProject ?? projectId ?? 0, key),
    },
  }
  inboxAskRef.current = (from, method, params, pressed) => {
    const door = inboxDoorRef.current
    if (!door) return Promise.resolve({ ok: false, reason: 'failed', error: 'This canvas holds no Inbox to show.' })
    const told = nextToldRef.current && nextToldRef.current.module === from ? nextToldRef.current : null
    return answerInbox(method, params, pressed, door, told)
  }

  return { spaceActivity, inboxCount, messagesMuted, muteMessages, adopting, setAdopting, adoptionNews }
}
