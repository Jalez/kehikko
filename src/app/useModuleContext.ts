import { spaceKeyOf } from '../shared/spaceKehikot.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { EpicPart, ModuleContext, ShowingManifest } from 'kehikot-module-protocol'

import { receiverContext, type ContextFacts } from '../host/connectionContext.ts'
import { kehikkoOnWire, spaceOnWire, toWireContext, type Subject } from '../host/context.ts'
import type { RegistryView } from '../host/registry.ts'
import { NOTHING_SAID, passageOn, pointedBy, type Said } from '../host/said.ts'
import { containersKey, containersOf } from '../host/showing.ts'
import type { useDrawnTheme } from '../host/appearanceStore.ts'
import { NO_ADDRESSES, addressOn, slottedOn, type Addresses, type Offer } from '../shared/address.ts'
import type { Canvas } from '../shared/canvases.ts'
import { NO_LOCATIONS, locationOn, readLocations, stillStanding, writeLocations, type Locations } from '../shared/location.ts'
import { showReceivers, type HeldShow } from '../shared/navigate.ts'
import type { subjectOf } from '../shared/subject.ts'
import { exactInboxShow, inboxHere, type InboxSession } from './inboxSession.ts'
import { placedStanding, useKehikkoAgent } from './useKehikkoAgent.ts'
import { useSpaceBranch } from './useSpaceBranch.ts'
import type { useTrackerReading } from './useTrackerReading.ts'

/** Who the host's own pointing is filed under in `said`: its id on the wire. */
export const HOST_POINTS = 'kehikko'

type Reading = ReturnType<typeof useTrackerReading>

/** What the context is made of: the place, the open kehikko, the modules' reading and the project's own facts. */
export interface ModuleContextDeps {
  projectId: number | null
  openId: number | null
  open: Canvas | null
  registry: RegistryView | null
  subjects: Parameters<typeof subjectOf>[0]
  about: ReturnType<typeof subjectOf>
  subject: Subject
  theme: ReturnType<typeof useDrawnTheme>
  marks: Reading['marks']
  tracker: Reading['tracker']
  rewritten: Reading['rewritten']
  /** `context.parts` as one string; see `epicParts` in `App.tsx`. */
  narrowedTo: string
  shownTo: HeldShow | null
  inboxSession: InboxSession | null
}

/**
 * What every module on the open kehikko is told (`kehikot.context`), and the in-memory pointing it
 * is made of: who said what, the code location, the address, and the shared context with each
 * receiver's own beside it.
 */
export function useModuleContext(deps: ModuleContextDeps) {
  const pointing = usePointing(deps)
  const { picked, kehikko, setSaid, setSelectedBy, locationsRef, setLocations, addressesRef, setAddresses, offer, setOffer, placedIds } = pointing
  const { codeAt, addressAt, context, switches, contextsFor } = useContexts(deps, pointing)
  return {
    picked,
    kehikko,
    setSaid,
    setSelectedBy,
    locationsRef,
    setLocations,
    addressesRef,
    setAddresses,
    offer,
    setOffer,
    placedIds,
    codeAt,
    addressAt,
    context,
    switches,
    contextsFor,
  }
}

/** Who said what on the open kehikko, the code location and the address: in memory, cleared with the project. */
function usePointing({ projectId, open, registry, subjects, about }: ModuleContextDeps) {
  /* What every module on the canvas is told. One object, memoised, so that a
     re-render caused by anything else does not look like a context change and
     re-point every frame. */
  /* The theme is part of it, so switching sends every framed module a new
     context and a module that honours it changes with the host. It used to be
     the literal 'dark', which made `kehikot.context.theme` a field this host
     filled in with a constant and never revisited — a lie that happened to be
     true. */
  /**
   * The selection, as a value rather than as an array identity.
   *
   * The project's selection is a fresh array on every read of the canvases —
   * a `.map` over the rows produces new objects — so depending on it directly rebuilt
   * the context whenever anything about any canvas changed, and every rebuild
   * is a `kehikot.context` posted to every framed module. Measured on a canvas
   * with three modules on it: seventeen identical broadcasts during startup,
   * all carrying the same selection.
   *
   * Nothing was visibly wrong, which is why it survived being written. Every
   * module already ignores a context that tells it nothing new — one keeps what
   * it was standing on, another re-asks only when the epic changes —
   * so the cost was noise on the wire and re-renders nobody asked for. It is
   * still a host telling three programs something seventeen times, and the
   * first module to react to context arriving rather than to context CHANGING
   * would have had a bug that looked like its own.
   *
   * A newline joins them because a ref cannot contain one, so two different
   * selections cannot produce the same key.
   */
  const picked = about.selection.join('\n')
  /**
   * Which canvas is open, as the wire spells it.
   *
   * Split out of `open` by value rather than by identity, exactly like the
   * selection above and for exactly the same reason: `open` is a fresh object
   * on every read of the canvases, so depending on it here would rebuild the
   * context — and post a `kehikot.context` to every framed module — whenever
   * anything about any canvas changed.
   */
  /* `key` beside the row number: what a module files things under, because
     it is still this kehikko's after the project is removed and added again.
     `kehikkoOnWire` leaves out one the protocol would not read. This memo is
     what `kehikkoRef` holds, so an event carries the same three fields. */
  const kehikko = useMemo(
    () => kehikkoOnWire(open ? { id: open.id, name: open.name, key: open.key } : null),
    [open?.id, open?.name, open?.key],
  )
  /**
   * Where somebody is pointing inside a document, per kehikko, in memory only.
   *
   * (The essay is the passage's; the state it describes is `said`, below it,
   * which holds every module's pointing and from which a kehikko's passage is
   * read.)
   *
   * ## Per-canvas, and not per-host
   *
   * The epic and the selection are per PROJECT — they are what the person is
   * working on, and every kehikko works with every epic. A passage is not like
   * them: it is what THIS arrangement of containers is looking at. The consumer it exists for is another container beside the
   * one that pointed — a paper on the left, its notes on the right — and both
   * of those are on one canvas. A passage held per-host would mean a highlight
   * made in a paper on one canvas narrowing a notes container on another, where the
   * paper is not even open; the reader would see a container filter itself down to a
   * paragraph they cannot see, on a canvas they are not on, and nothing on
   * screen would explain it. So a kehikko's passage is the latest pointing by
   * a module placed ON it, and switching kehikko shows what the modules there
   * are pointing at.
   *
   * ## Not written down, which is the one place it differs from the selection
   *
   * The selection is stored with the project and survives a reload. This
   * is not, and the reason is what the two things ARE. A ref is an identifier:
   * `gh#131` means the same thing tomorrow, and the module that reads it looks
   * it up afresh. A passage is a claim about a mutable file — these bytes, in
   * that file, said this — made by a module that had the document open at the
   * moment it said so.
   *
   * Restore one and there is nobody to renew it. The reader comes back an hour
   * later, the frames reload, and the canvas asserts to every container that
   * somebody is pointing at bytes 4120–4380 of a chapter that has been edited
   * twice since, quoting words no longer at that offset — with no pointing
   * module in a position to notice, because the module that made the claim may
   * not even be on the canvas any more. The protocol's own essay says a
   * consumer can tell a good anchor from a rotten one by comparing the quote,
   * and a host storing this would be manufacturing rotten anchors on purpose.
   *
   * Nothing is lost by letting it die with the page: the pointing module is
   * loaded, shows its document, and points again. That is a passage somebody is
   * actually making, which is the only kind this field is meant to carry.
   *
   * ## And beside it, what each container says it is showing
   *
   * What each container says it is showing and where it last pointed, per
   * MODULE, in memory only — and who PICKED, per project.
   *
   * In memory for the reason given at length above: a claim about a running
   * program's own state — "I have chapter three open" — that nobody is left to
   * renew once the program is gone. A host that wrote it down would be
   * asserting, after a restart, that a module which may not even be running is
   * showing a file it may have closed a week ago. So it lives with the page,
   * and a module that reloads says it again.
   *
   * Per module and NOT per canvas, which is what it was: a module's page is
   * one document shown on whichever kehikko asks for it, so what it said is
   * true wherever it is placed, and a kehikko is told what the modules ON it
   * said. Filed per canvas, a switch to another kehikko in the same project
   * found nothing — no passage, every row empty — until some module happened
   * to say something new, which a module that deduplicates never does.
   * `host/said.ts` has the argument, and the one thing that stays per kehikko:
   * the passage is the latest pointing among the modules placed on it, so a
   * highlight in a paper still does not narrow a notes container on a kehikko
   * the paper is not on.
   *
   * `host/showing.ts` composes the rows out of this and the selection, and has
   * the argument for why that is a projection and not a second source.
   *
   * `selectedBy` is honest about one gap: a selection read back out of the
   * database after a reload has no setter here, and goes into nobody's row. It
   * is still `context.selection`. Inventing who picked it would be the host
   * stating who said something it did not hear. It is keyed by PROJECT because
   * the selection it names the setter of is the project's.
   */
  const [said, setSaid] = useState<Said>(NOTHING_SAID)
  const [selectedBy, setSelectedBy] = useState<Record<number, string | null>>({})
  /**
   * Where in a change's code somebody is pointing, per kehikko (protocol
   * 2.13.0) — see `shared/location.ts`. In memory and in this tab's
   * `sessionStorage`, so a reload keeps it; never in `kehikot.json`.
   */
  const [locations, setLocations] = useState<Locations>(() =>
    typeof window === 'undefined' ? NO_LOCATIONS : readLocations(window.sessionStorage),
  )
  const locationsRef = useRef(locations)
  locationsRef.current = locations
  useEffect(() => {
    if (typeof window !== 'undefined') writeLocations(window.sessionStorage, locations)
  }, [locations])
  /**
   * The last web address handed to each kehikko (protocol 2.16.0) — see
   * `shared/address.ts`. In memory only: opening a page is a request made once,
   * and a reload is not the person asking again.
   */
  const [addresses, setAddresses] = useState<Addresses>(NO_ADDRESSES)
  const addressesRef = useRef(addresses)
  addressesRef.current = addresses
  /* An address put in front of the person because nothing on the kehikko shows pages. */
  const [offer, setOffer] = useState<Offer | null>(null)

  /**
   * Moving to a different PROJECT clears every passage. Moving to a different
   * EPIC does not, and the difference is the whole of the decision.
   *
   * The selection is dropped on an epic change because a ref was picked out of
   * one epic's references and means nothing in another. Run the same test on a
   * passage and it comes out the other way: a passage names a file and a range
   * of bytes in it, and neither of those belongs to an epic. A reader with
   * chapter three of a thesis open and a paragraph highlighted has not stopped
   * reading that paragraph because the bar now says a different epic — the
   * document is still on screen, the highlight is still on it, and clearing the
   * passage would make the host contradict what the reader can see.
   *
   * A PROJECT is different, and it is different for a reason that only exists
   * now that projects do: a path belongs to one. `projectPath` is the folder
   * every module takes its root from, and switching it re-roots all of them at
   * once. A passage carried across would name a file in the tree they have all
   * just stopped working in — every consumer resolving it would either fail to
   * find it or, worse, find a same-named file in the new project and quietly
   * describe the wrong document. So it goes, whole, for every canvas: canvases
   * can be moved between projects, so "the ones in the old project" is not a
   * set this can be sure of.
   */
  const wasInProject = useRef<number | null>(null)
  useEffect(() => {
    if (wasInProject.current === projectId) return
    wasInProject.current = projectId
    /* Every pointing, and everything a container said it shows, and who
       picked: a document path belongs to the project that was just left, and
       a ref was picked out of an epic in it. */
    setSaid((was) => (was === NOTHING_SAID ? was : NOTHING_SAID))
    setSelectedBy((was) => (Object.keys(was).length === 0 ? was : {}))
  }, [projectId])

  /* A code location lives while its change is picked out. Only once the
     project's selection has been read: before that it is empty for want of
     reading, and a location restored from this tab would be cleared by a
     selection nobody made. Moving to another project prunes every one whose
     change that project has not picked — which is all of them, as a rule. */
  const selectionKnown = projectId !== null && subjects[projectId] !== undefined
  useEffect(() => {
    if (!selectionKnown) return
    setLocations((was) => stillStanding(was, picked ? picked.split('\n') : []))
  }, [picked, selectionKnown])

  /* The latest pointing among the modules placed on the open kehikko — see
     `passageOn`. Switching kehikko changes who is placed, not what was said. */
  const placedIds = (open?.placements ?? []).map((p) => p.i).join('\n')
  /* The open kehikko's agent (`context.agent`, protocol 2.148.0): re-read when what is placed, or how
     those modules answer, changes — an agent module that comes up says how it spells a skill. By value. */
  const agent = useKehikkoAgent(open?.id ?? null, placedStanding(placedIds, registry?.presences), spaceKeyOf(about))
  /* The host's own pointing counts too: "Open the file" in a module's settings points a module that opens files
     at it (see `App.tsx`), and that is the host's word, not a module's. */
  const passage = useMemo(
    () => (placedIds ? passageOn(said, [...placedIds.split('\n'), HOST_POINTS]) : null),
    [said, placedIds],
  )

  return {
    picked,
    kehikko,
    said,
    setSaid,
    selectedBy,
    setSelectedBy,
    locations,
    locationsRef,
    setLocations,
    addresses,
    addressesRef,
    setAddresses,
    offer,
    setOffer,
    placedIds,
    agent,
    passage,
  }
}

/** The shared context and each receiver's own, made of the pointing (`usePointing`) and the place. */
function useContexts(
  { projectId, openId, open, registry, subject, theme, marks, tracker, rewritten, narrowedTo, shownTo, inboxSession, about }: ModuleContextDeps,
  { picked, kehikko, said, selectedBy, locations, addresses, placedIds, agent, passage }: ReturnType<typeof usePointing>,
) {
  /**
   * The passage as a VALUE, for the same reason `picked` is a joined string.
   *
   * `toWireContext` runs the protocol's schema and hands back a fresh object
   * every time, so a memo depending on the passage by identity would rebuild
   * the context — and post a `kehikot.context` into every frame on the canvas —
   * on every render that happened to produce an equal passage. There is a
   * measured history of exactly this here: seventeen identical contexts during
   * startup, because a `.map` over the canvases made a new selection array each
   * time and nobody checked. A passage is worse to get wrong than a selection
   * was, because a highlight changes on every pointer move during a drag.
   */
  const pointing = passage === null ? '' : JSON.stringify(passage)

  /* The code location on the open kehikko, by value (`codeAt`) for `pointing`'s reason. */
  const codeLocation = locationOn(locations, openId, picked ? picked.split('\n') : [])
  const codeAt = codeLocation === null ? '' : JSON.stringify(codeLocation)

  /* The address on the open kehikko, by value (`addressAt`) for `pointing`'s reason. */
  const shownAddress = addressOn(addresses, openId)
  const addressAt = shownAddress === null ? '' : JSON.stringify(shownAddress)
  /* The panes (protocol 2.166.0): the newest per sender and slot, by value for the same reason. */
  const panes = slottedOn(addresses, openId)
  const panesAt = JSON.stringify(panes)

  /* The branch the open space works on (2.166.0), read from its checkouts; a string, so by value already. */
  const standing = spaceOnWire(subject)
  const spaceBranch = useSpaceBranch(projectId, standing ? standing.path.map((step) => step.id).join('/') : null)

  /**
   * Every container on the open kehikko, whether it is picked out, and what it
   * shows — composed on every render, cheaply, and depended on BY VALUE below.
   *
   * `open.placements` is a fresh array on every read of the canvases, every
   * pointing is a fresh object on every context, and `containersOf` builds
   * fresh rows out of both. Depending on any of those by identity is the
   * seventeen-identical-broadcasts problem `picked` and `pointing` exist to
   * prevent, so what the memo reads is the list as one string.
   */
  const described = containersOf({
    placements: open?.placements ?? [],
    said: said.showing,
    pointed: pointedBy(said),
    selection: picked ? picked.split('\n') : [],
    selectedBy: projectId === null ? null : (selectedBy[projectId] ?? null),
  })
  const arranged = containersKey(described)

  /* By value, for the reason `pointing` is: a re-read that found the same
     marks is a fresh array, and must not be a `kehikot.context` to every frame. */
  const marked = JSON.stringify(marks)
  /* By value too: the bar's state carries the sources, which the context does
     not, and a re-read that changed only a source's sentence is not news for
     the frames. */
  const trackerAt = tracker.at
  const trackerBusy = tracker.refreshing
  /* When what the reading holds last changed (protocol 2.185.0): a read that changed nothing leaves it, and no module re-asks. */
  const trackerChanged = tracker.changedAt

  const context = useMemo(
    () =>
      toWireContext(subject, theme, {
        selection: picked ? picked.split('\n') : [],
        kehikko,
        passage,
        containers: described,
        dispositions: marks,
        tracker: { at: trackerAt, refreshing: trackerBusy, ...(trackerChanged !== undefined ? { changedAt: trackerChanged } : {}) },
        content: rewritten,
        parts: JSON.parse(narrowedTo) as EpicPart[],
        location: codeLocation,
        address: shownAddress,
        addresses: panes,
        spaceBranch,
        agent,
      }),
    /* `pointing` and not `passage`, `arranged` and not `described`: the
       value, not the identity. Both objects are intentionally absent from the
       list and the lint rule that would ask for them is wrong here — see the
       essays on `pointing` and `described` above. `agent` is held by value
       (`useKehikkoAgent`). */
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subject, theme, picked, kehikko, pointing, arranged, marked, trackerAt, trackerBusy, trackerChanged, rewritten, narrowedTo, codeAt, addressAt, panesAt, spaceBranch, agent],
  )

  /**
   * What each module on the open kehikko is told when the person switched off a connection into it
   * (`shared/connections.ts`, `receiverContext`): a context of its own, only for those modules; every
   * other frame is sent the shared one. By value, like the shared one.
   */
  const switches = open?.connections ?? null
  const switchesKey = JSON.stringify(switches)
  /* Who is told `context.show` (protocol 2.28.0): the containers on the kehikko it is for whose
     manifests say they show its subject (`showReceivers`), by value. */
  const showTold = showReceivers(shownTo, open?.id ?? null, placedIds ? placedIds.split('\n') : [], (id) =>
    registry?.presences.find((one) => one.id === id)?.module as ShowingManifest | undefined,
  ).join('\n')
  const exact = exactInboxShow(inboxSession, inboxHere(projectId, about, open?.key ?? null), open?.placements ?? [])
  const exactKey = exact ? JSON.stringify([exact.module, exact.show]) : ''
  const showKey = showTold ? JSON.stringify(shownTo?.show) : ''
  const contextsFor = useMemo<Readonly<Record<string, ModuleContext>>>(
    () => {
      const told = showTold ? showTold.split('\n') : []
      const withShow = (out: Record<string, ModuleContext>) => {
        if (shownTo) for (const id of told) out[id] = { ...(out[id] ?? context), show: shownTo.show }
        if (exact) out[exact.module] = { ...(out[exact.module] ?? context), show: exact.show }
        return out
      }
      if (!switches || (switches.off.length === 0 && switches.only.length === 0)) return withShow({})
      const placed = placedIds ? placedIds.split('\n') : []
      const facts: ContextFacts = {
        subject,
        theme,
        selection: picked ? picked.split('\n') : [],
        selectedBy: projectId === null ? null : (selectedBy[projectId] ?? null),
        kehikko,
        said,
        placed: [...placed, HOST_POINTS],
        hostPoints: HOST_POINTS,
        placements: open?.placements ?? [],
        dispositions: marks,
        tracker: { at: trackerAt, refreshing: trackerBusy, ...(trackerChanged !== undefined ? { changedAt: trackerChanged } : {}) },
        content: rewritten,
        parts: JSON.parse(narrowedTo) as EpicPart[],
        location: codeLocation,
        address: shownAddress,
        addresses: panes,
        spaceBranch,
        agent,
      }
      const out: Record<string, ModuleContext> = {}
      for (const id of placed) {
        const own = receiverContext(facts, id, switches)
        if (own) out[id] = own
      }
      return withShow(out)
    },
    /* By value, for the shared context's reasons; the shared context is a dependency so a change
       anything else made is a change here too. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [context, switchesKey, placedIds, showTold, showKey, exactKey],
  )

  return { codeAt, addressAt, context, switches, contextsFor }
}
