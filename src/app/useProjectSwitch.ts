import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { nodeAt } from 'kehikot-module-protocol'
import type { GotoAnswer, HereCall } from '@/host/ask.ts'
import { inProject, type Canvas } from '@/shared/canvases.ts'
import { answerPress, type JumpOrder } from '@/host/canvasesClient.ts'
import { showSettingsOrder } from '@/host/showSettingsOrder.ts'
import { inboxGo } from './inboxGo.ts'
import { moduleSaid } from '@/shared/hostIds.ts'
import type { Entry } from '@/shared/inbox.ts'
import type { useInbox } from '@/canvas/useInbox.ts'
import { JUMP_SIGNED, backGone, goMark, markAfter, markStands, offerAsk, planJump as planAgentJump, sameView, sameViewIn, walkersOf, type JumpMark as JumpMarkShape, type Origin, type Place as ViewPlace, type PlaceNames, type Told } from '@/shared/jump.ts'
import { usePlaceHistory, type GoQuietly } from './usePlaceHistory.ts'
import { placePieces } from '@/shared/activity.ts'
import { namerOf } from '@/host/inboxNames.ts'
import { walkAll, walkSoon } from '@/host/jumpWalk.ts'
import { ARRIVAL_WAIT_MS, NAVIGATE_SAYS, shownBy, type HeldShow } from '@/shared/navigate.ts'
import type { Presses } from '@/host/presses.ts'
import type { Epics as HeldEpics, Project } from '@/shared/projects.ts'
import { subjectOf, type SubjectEdit, type Subjects } from '@/shared/subject.ts'
import type { SpaceNode } from 'kehikot-module-protocol'
import { kehikkoKeyForPlace, withSpaceKehikko } from './useSpaceKehikot.ts'
import { announceStepShown } from '@/host/stepRecord.ts'

export interface ProjectSwitchInputs {
  projectId: number | null
  openId: number | null
  /** The open kehikko as drawn: its key, for where the person is. */
  open: { key?: string } | null
  about: ReturnType<typeof subjectOf>
  held: HeldEpics | null
  /** Which project `held` is of: until it is the open one's, the page is on its way there (`useHeld`). */
  heldFor: number | null
  spaceTree: readonly SpaceNode[]
  projects: readonly Project[]
  subjects: Subjects
  presses: Presses
  openRef: MutableRefObject<{ id: number; placements: readonly { i: string }[] } | null>
  canvasesRef: MutableRefObject<Canvas[]>
  projectRef: MutableRefObject<number | null>
  setOpenId: (next: number | null) => void
  onProject: (id: number) => void
  changeSubjectRef: MutableRefObject<(edit: SubjectEdit) => void>
  setSelectedByRef: MutableRefObject<Dispatch<SetStateAction<Record<number, string | null>>>>
  setShownTo: Dispatch<SetStateAction<HeldShow | null>>
  setTrouble: Dispatch<SetStateAction<string | null>>
  gotoHereRef: MutableRefObject<(call: HereCall, from?: string) => GotoAnswer>
  walkStepRef: MutableRefObject<(target: { epic: string; step: number }, from: string) => void>
  jumpedRef: MutableRefObject<((order: JumpOrder) => void) | null>
  /** The canvas that scrolls, for where Go back puts it; and once a switch has shown the kehikko it is on. */
  surface?: { readonly current: HTMLElement | null }
  whenShownRef?: { readonly current: (then: () => void) => void }
  /**
   * What the page declares further down — the open project's kehikot and the Inbox — each read
   * when it is called, as the code read them when it lived in `App.tsx`.
   */
  later: {
    here: () => readonly Canvas[]
    inbox: () => Pick<ReturnType<typeof useInbox>, 'act'>
  }
}

/** A jump or a taken offer that named a step and arrived there: the step's own page opens, folded (protocol 2.124.0). */
function stepShownAfter(target: { step?: number | null }, at: { project: number; epic: string | null; step?: number | null }): void {
  if (target.step == null || at.step == null || !at.epic) return
  announceStepShown({ project: at.project, epic: at.epic, n: at.step })
}

/** Who a taken offer's Go back mark says made it: the module, as a person is told its name (`moduleSaid`), or the agent signing. */
const offeredBy = (entry: Pick<Entry, 'module' | 'name'>): string => (entry.name ? moduleSaid(entry.module, entry.name) : JUMP_SIGNED)

/**
 * Going places: where the person is now (`placeNow`), going somewhere as the
 * person's own pickers go (`goPlace`, into another project with the calm
 * switch, then `gotoHere` within it, then the step walked), an agent's `jump`
 * and a taken offer made with it and marked with Go back, a go from the Inbox
 * marked the same (`origin`, `leaveMark`), and the page's Back and Forward
 * (`history`, `usePlaceHistory`), which the mark's Go back is.
 *
 * Moved out of `App.tsx`. Its own effects only keep the mark, so where it
 * is called changes no order; the effect that carries an agent's jump on once
 * the other project's epics are read stays in `App.tsx` beside its two
 * siblings, reading `agentArrival` from here.
 */
/**
 * The landing of the page's own move within the project: on the kehikko named (else the one open), standing
 * where `edit` says — a space, or Root, the whole project, as the picker's Root does — with nothing picked.
 * `refuse` is the last check, made once the kehikko is known to be there.
 */
function land(
  call: { key: string | undefined; show: HereCall['show']; from: string | undefined; now: string | null; epic: string | null },
  edit: SubjectEdit,
  io: {
    here: readonly Canvas[]
    openId: number | null
    setOpenId: (id: number) => void
    setShownTo: Dispatch<SetStateAction<HeldShow | null>>
    changeSubject: (edit: SubjectEdit) => void
    project: number | null
    setSelectedBy: Dispatch<SetStateAction<Record<number, string | null>>>
  },
  refuse: () => GotoAnswer | null = () => null,
): GotoAnswer {
  const canvas = call.key === undefined ? null : (io.here.find((one) => one.key === call.key) ?? null)
  if (call.key !== undefined && canvas === null) return { outcome: 'no-such-target', epic: call.now, why: `This project has no kehikko ${call.key}.` }
  const refused = refuse()
  if (refused) return refused
  if (canvas !== null) io.setOpenId(canvas.id)
  io.changeSubject(edit)
  const id = io.project
  if (id !== null) io.setSelectedBy((was) => (was[id] === null ? was : { ...was, [id]: null }))
  const landed = canvas?.id ?? io.openId
  if (call.show && landed !== null) io.setShownTo({ kehikko: landed, show: shownBy(call.show, call.from, new Date()) })
  return { outcome: 'moved', epic: call.epic, why: '' }
}

export function useProjectSwitch({
  projectId,
  openId,
  open,
  about,
  held,
  heldFor,
  spaceTree,
  projects,
  subjects,
  presses,
  openRef,
  canvasesRef,
  projectRef,
  setOpenId,
  onProject,
  changeSubjectRef,
  setSelectedByRef,
  setShownTo,
  setTrouble,
  gotoHereRef,
  walkStepRef,
  jumpedRef,
  surface,
  whenShownRef,
  later,
}: ProjectSwitchInputs) {
  /**
   * An agent's jump of the view (`jump`), or a go from the Inbox, and the step the open kehikko was last walked
   * to. The page's alone; see `shared/jump.ts`.
   */
  const [jumpMark, setJumpMark] = useState<JumpMarkShape | null>(null)
  const standingStep = useRef<{ kehikko: number; epic: string; step: number } | null>(null)
  /* An agent's jump into another project, carried on once that project's epics are read there. */
  const agentArrival = useRef<{ project: number; cleared: boolean; timer: number; resolve(answer: GotoAnswer): void; apply(): GotoAnswer } | null>(null)

  /**
   * Where the person is now, as a jump moves it and Go back restores it. The
   * step is the last one the open kehikko was walked to on this epic. Through
   * a ref, so that a jump's later half — after a switch has arrived — reads
   * the screen as it is then. See `shared/jump.ts`.
   */
  const placeNow: ViewPlace | null =
    projectId === null
      ? null
      : {
          project: projectId,
          kehikko: open?.key ?? null,
          epic: about.epic,
          ...(about.scope === 'project' ? { scope: 'project' as const } : {}),
          parts: [...about.parts],
          ...(about.space ? { space: [...about.space.ids] } : {}),
          ...(about.space?.picked.length ? { spacePicked: [...about.space.picked] } : {}),
          selection: [...about.selection],
          step: standingStep.current && standingStep.current.kehikko === openId && standingStep.current.epic === about.epic ? standingStep.current.step : null,
        }
  const placeRef = useRef(placeNow)
  placeRef.current = placeNow

  /** What the place on screen is called now, for a mark to say once the person has left it. */
  const namesNow = (place: ViewPlace): PlaceNames => {
    const names = namerOf(held, later.here())
    const pieces = placePieces(
      {
        ...(place.epic !== null ? { epic: place.epic } : {}),
        parts: place.parts,
        ...(place.space ? { space: place.space } : {}),
        ...(place.kehikko !== null ? { kehikko: place.kehikko } : {}),
      },
      names,
    )
    const several = !place.space && place.parts.length > 1 ? place.parts.flatMap((id) => names.part(place.epic, id) ?? []) : []
    const path = [...(pieces?.space ?? []).map((one) => one.name), ...(several.length ? [several.join(', ')] : [])].join(' › ')
    return {
      project: projects.find((one) => one.id === place.project)?.name ?? 'the project you were in',
      /* The whole project is its root space: called Root (`ROOT_SPACE_NAME`), as no space is. */
      space: place.scope === 'project' ? null : path || null,
      kehikko: pieces?.kehikko ?? null,
    }
  }
  /** Where the person is as a go begins: what Go back returns to, with its names and the canvas's scroll. */
  const originRef = useRef<() => Origin | null>(() => null)
  originRef.current = () => {
    const place = placeRef.current
    if (!place) return null
    const box = surface?.current
    return { place, names: namesNow(place), ...(box ? { scroll: { top: box.scrollTop, left: box.scrollLeft } } : {}) }
  }
  const origin = useCallback(() => originRef.current(), [])

  /* How many gos (`goPlace`) are under way: each says where it ended itself, so the history waits for it. */
  const going = useRef(0)
  const goQuietly = useRef<GoQuietly>(async () => ({ ok: false, why: '' }))
  const kehikotOf = (project: number) => inProject(canvasesRef.current, project).flatMap((one) => (one.key ? [{ key: one.key, name: one.name }] : []))
  /* The page's Back and Forward: every place this page settles on, the jump mark's Go back among them. */
  const history = usePlaceHistory({
    placeKey: placeNow ? JSON.stringify(placeNow) : null,
    /* Not a moment of a switch: the open kehikko and the spaces read are the project's, and no arrival is pending. */
    settled: projectId !== null && heldFor === projectId && canvasesRef.current.find((one) => one.id === openId)?.project === projectId && agentArrival.current === null,
    going: () => going.current > 0,
    origin,
    go: goQuietly,
    wayGone: (way, to) => backGone(way, to, { projects, kehikotOf }),
    restoreScroll: (scroll) => {
      const put = () => {
        const box = surface?.current
        if (box) Object.assign(box, { scrollTop: scroll.top, scrollLeft: scroll.left })
      }
      if (whenShownRef) whenShownRef.current(put)
      else put()
    },
    setTrouble: (why) => setTrouble(why),
  })

  /*
   * A go from the Inbox is done moving: its mark is made of the render that shows where it landed, so
   * that the mark and the place are one. `taken` is called when the mark carries `note`, which is
   * then not said beside it.
   */
  const [went, setWent] = useState<{ from: Origin; note: string | null; taken(): void } | null>(null)
  const leaveMark = useCallback((from: Origin, note: string | null, taken: () => void) => setWent({ from, note, taken }), [])
  useLayoutEffect(() => {
    if (!went) return
    setWent(null)
    const now = originRef.current()
    const mark = now ? goMark(went.from, now.place, { note: went.note }) : null
    if (!mark || !now) return
    /* A step of its own, so that Back (the mark's Go back) undoes this go and nothing more. */
    history.moved(went.from, now, true)
    setJumpMark(mark)
    if (mark.note) went.taken()
  }, [went])
  /* Once the person is somewhere else the mark is gone, also if they come back by themselves — but not
     while a go is being made: it is not where it is going yet. */
  useEffect(() => {
    if (jumpMark && placeNow && going.current === 0 && !markStands(jumpMark, placeNow)) setJumpMark((was) => (was === jumpMark ? null : was))
  })

  /** The containers on the open kehikko, but `except`, walked to a step: a person's press on a step in a module that shows steps. */
  const turnHere = (target: { epic: string; step: number }, except?: string) => {
    const canvas = openRef.current
    if (!canvas) return Promise.resolve([])
    standingStep.current = { kehikko: canvas.id, epic: target.epic, step: target.step }
    return walkAll(presses, walkersOf(canvas.placements.map((placement) => placement.i), () => true, except), target)
  }
  /* A module's `view.goto { epic, step }` — a person's press on a step in a module
     that shows steps: their own step, so an agent's mark goes. */
  walkStepRef.current = (target, from) => {
    setJumpMark(null)
    void turnHere(target, from)
  }

  /** Whether the screen shows `target` (the step aside), polled while a switch settles. */
  const untilThere = async (target: ViewPlace, ms = ARRIVAL_WAIT_MS): Promise<ViewPlace | null> => {
    const until = Date.now() + ms
    for (;;) {
      const now = placeRef.current
      /* By the tree: a space said by its own id (a pin) is there when the screen says it by the epic and part it holds. */
      if (now && sameViewIn(spaceTree, { ...target, kehikko: target.kehikko ?? now.kehikko }, now)) return now
      if (Date.now() > until) return null
      await new Promise((done) => window.setTimeout(done, 100))
    }
  }

  /**
   * Go to a place as the person's own pickers go: another project with the
   * calm switch (`onProject`), then the kehikko, epic and parts in it
   * (`gotoHere`, or "All epics"), then the step walked once the frames there
   * are up. Answers where it arrived and who was told of the step.
   *
   * A place naming no kehikko opens the one last looked at in its space, read
   * as it is gone to (`shared/spaceKehikot.ts`); with none there, the kehikko
   * stays (into another project, `onProject` chose).
   *
   * Where it ended is a step of the page's history (`usePlaceHistory`), said once it ended: `move` makes it a
   * step of its own even when only the step or the picks changed (an agent's jump, a taken offer); `none` is
   * Back and Forward themselves, which are no new place.
   */
  const goPlace = async (asked: ViewPlace, step: 'place' | 'move' | 'none' = 'place'): Promise<{ ok: true; at: ViewPlace; told?: Told[] } | { ok: false; why: string }> => {
    const from = originRef.current()
    going.current += 1
    try {
      return await goPlaceNow(asked)
    } finally {
      going.current -= 1
      const to = originRef.current()
      if (step !== 'none' && from && to) history.moved(from, to, step === 'move')
    }
  }
  /* Back and Forward. Stopped short, they go as far as they can: the kehikko, where the space is what is gone. */
  goQuietly.current = async (place) => {
    const came = await goPlace(place, 'none')
    const there = came.ok ? null : inProject(canvasesRef.current, place.project).find((one) => one.key === place.kehikko)
    if (there && placeRef.current?.project === place.project) setOpenId(there.id)
    return came
  }
  const goPlaceNow = async (asked: ViewPlace): Promise<{ ok: true; at: ViewPlace; told?: Told[] } | { ok: false; why: string }> => {
    const start = placeRef.current
    if (!start) return { ok: false, why: 'No project is open on this page, so nothing moved.' }
    let target = asked
    const apply = (): GotoAnswer => {
      target = withSpaceKehikko(asked, canvasesRef.current)
      const now = placeRef.current
      if (now && sameView({ ...target, kehikko: target.kehikko ?? now.kehikko }, now)) return { outcome: 'moved', epic: now.epic, why: '' }
      if (target.scope === 'project' || target.epic === null) {
        const canvas = target.kehikko === null ? null : inProject(canvasesRef.current, target.project).find((one) => one.key === target.kehikko)
        if (canvas) setOpenId(canvas.id)
        changeSubjectRef.current(target.scope === 'project' ? { scope: 'project' } : { epic: null })
        return { outcome: 'moved', epic: null, why: '' }
      }
      return gotoHereRef.current({ epic: target.epic, parts: target.parts, ...(target.space ? { space: target.space } : {}), ...(target.spacePicked ? { spacePicked: target.spacePicked } : {}), ...(target.kehikko !== null ? { kehikko: target.kehikko } : {}) })
    }
    let went: GotoAnswer
    if (target.project !== start.project) {
      went = await new Promise<GotoAnswer>((resolve) => {
        agentArrival.current?.resolve({ outcome: 'declined', epic: null, why: 'Another jump came first.' })
        const name = projects.find((one) => one.id === target.project)?.name ?? 'that project'
        const timer = window.setTimeout(() => {
          if (agentArrival.current?.timer !== timer) return
          agentArrival.current = null
          resolve({ outcome: 'declined', epic: null, why: NAVIGATE_SAYS.notArrived(name) })
        }, ARRIVAL_WAIT_MS)
        agentArrival.current = { project: target.project, cleared: false, timer, resolve, apply }
        onProject(target.project)
      })
    } else {
      went = apply()
    }
    if (went.outcome !== 'moved') return { ok: false, why: went.why || 'It did not move.' }
    const at = await untilThere(target)
    if (!at) return { ok: false, why: 'The view did not arrive there in time.' }
    /* What was picked there, when the place says (Go back): after the move, which clears it. */
    if (target.selection && target.selection.join('+') !== (at.selection ?? []).join('+')) {
      changeSubjectRef.current({ selection: [...target.selection] })
      setSelectedByRef.current((was) => (was[target.project] === null ? was : { ...was, [target.project]: null }))
    }
    if (target.step === null || target.epic === null) return { ok: true, at }
    const epic = target.epic
    const step = target.step
    const told = await walkSoon(
      presses,
      () => {
        const now = placeRef.current
        const canvas = openRef.current
        return now && canvas && sameView(now, at) ? canvas.placements.map((placement) => placement.i) : null
      },
      { epic, step },
    )
    const canvas = openRef.current
    if (canvas) standingStep.current = { kehikko: canvas.id, epic, step }
    return { ok: true, at: { ...at, step }, told }
  }

  /**
   * An agent's `jump`, made by this page: planned from where the person is
   * (`planJump` in `shared/jump.ts`, which refuses what this page does not hold
   * and ignores a jump to where they already are), gone to as the person's
   * own pickers go, and marked with Go back. Answered like a press.
   */
  const jumpsMade = useRef<string[]>([])
  jumpedRef.current = (order) => {
    if (jumpsMade.current.includes(order.id)) return
    jumpsMade.current = [...jumpsMade.current.slice(-31), order.id]
    /* The project's settings at one page, a field lit (#700): the view stays, and closing the window is going back. */
    if (order.settings) {
      void answerPress(order.id, showSettingsOrder(order.settings, projectRef.current, openRef.current, canvasesRef.current))
      return
    }
    /* An Inbox line of Kehikot's own, its buttons lit (Jalez/kehikko#743): the view stays; `app/inboxGo.ts`. */
    if (order.inbox) {
      const why = inboxGo.current ? inboxGo.current(order.inbox) : 'This page has no Inbox.'
      void answerPress(order.id, why === null ? { ok: true, why: '' } : { ok: false, why })
      return
    }
    const before = placeRef.current
    if (!before) {
      void answerPress(order.id, { ok: false, why: 'No project is open on the page on screen.' })
      return
    }
    const plan = planAgentJump(order, before, {
      projects,
      kehikotOf,
      subjectOf: (project) => subjectOf(subjects, project),
      remembered: (place) => kehikkoKeyForPlace(place, canvasesRef.current),
    })
    if (plan.kind !== 'go') {
      void answerPress(order.id, plan.kind === 'ignored' ? { ok: true, ignored: true, why: plan.why } : { ok: false, why: plan.why })
      return
    }
    void (async () => {
      /* A step of its own: Back undoes this jump, one press. */
      const came = await goPlace(plan.target, 'move')
      if (!came.ok) {
        setJumpMark((was) => markStands(was, placeRef.current))
        await answerPress(order.id, { ok: false, why: came.why })
        return
      }
      setJumpMark(markAfter(before, came.at, order.title, JUMP_SIGNED))
      stepShownAfter(plan.target, came.at)
      await answerPress(order.id, { ok: true, why: '', ...(came.told ? { told: came.told } : {}) })
    })()
  }
  /**
   * An agent's offer, taken on the person's press (protocol 2.87.0, `go`): planned and gone to as the
   * agent's `jump` would have gone (`offerAsk`, `planJump`), marked with Go back, and closed as taken
   * — an offer is done once taken. Already there: taken, nothing moves. Refused or not arrived: the
   * offer stays, and the page says why.
   */
  const takeOfferRef = useRef<(entry: Entry, project: number, from?: Origin | null) => void>(() => {})
  takeOfferRef.current = (entry, project, asked) => {
    const before = placeRef.current
    const from = asked ?? originRef.current()
    if (!before || !from) return
    const took = () => later.inbox().act('took', [{ module: entry.module, id: entry.id }], null, project)
    const plan = planAgentJump(offerAsk(entry, project, before.project), before, {
      projects,
      kehikotOf,
      subjectOf: (one) => subjectOf(subjects, one),
      remembered: (place) => kehikkoKeyForPlace(place, canvasesRef.current),
    })
    if (plan.kind === 'ignored') {
      took()
      return
    }
    if (plan.kind === 'refused') {
      setTrouble(`That offer could not be taken: ${plan.why}`)
      return
    }
    const leave = (at: ViewPlace) => {
      const mark = goMark(from, at, { offer: offeredBy(entry), ...(entry.go?.title ? { title: entry.go.title } : {}) })
      if (mark) setJumpMark(mark)
    }
    void goPlace(plan.target, 'move').then((came) => {
      if (!came.ok) {
        setTrouble(`That offer could not be taken: ${came.why}`)
        /* Stopped part of the way, in its project: the way back is left all the same. */
        const now = placeRef.current
        if (now && now.project === plan.target.project) leave(now)
        return
      }
      leave(came.at)
      took()
      stepShownAfter(plan.target, came.at)
    })
  }
  /* The mark stands while the person is where it took them. Its way back is the history's step before (Go back
     is Back): what of it is gone is said, and the rest is gone back to. */
  const shownJumpMark = markStands(jumpMark, placeNow)
  const shownJumpGone = shownJumpMark && placeNow && history.previous ? backGone(history.previous, placeNow, { projects, kehikotOf }) : null
  /* The mark's Go back: Back, and the mark is answered — it goes, also when Back can move nothing. */
  const jumpBack = () => {
    setJumpMark(null)
    history.back()
  }

  /* The move within the open project: what `view.goto` always did, and what
     the Inbox's press uses. With a `show` (2.28.0), the show is handed to the
     kehikko the move ended on once it moved. */
  const gotoHere = ({ epic, parts, kehikko: key, show, space, spacePicked }: HereCall, from?: string): GotoAnswer => {
    const now = about.epic
    const io = { here: later.here(), openId, setOpenId, setShownTo, changeSubject: changeSubjectRef.current, project: projectRef.current, setSelectedBy: setSelectedByRef.current }
    /* Root, the whole project (`space: []`): a space like any other, stood in as the picker's Root does. */
    if (epic === null) return space?.length === 0 ? land({ key, show, from, now, epic }, { scope: 'project', selection: [] }, io) : { outcome: 'no-such-target', epic: now, why: 'That names no space.' }
    if (held === null) {
      return { outcome: 'declined', epic: now, why: "This project's spaces are still being read. Ask again in a moment." }
    }
    /*
     * A space is a space of the tree, at any depth: an epic record is not needed. A space moved up from a part to the
     * top holds no epic of its own, and the picker opens it all the same (#902's cause, here in the move).
     */
    const row = held.epics.find((one) => one.slug === epic) ?? null
    const top = nodeAt(spaceTree, [epic])
    /* A space deeper than a part (protocol 2.89.0): it must be in the tree, and it is where the project stands. */
    const deep = space && space[0] === epic ? space : null
    if (!row && !top && !deep) return { outcome: 'no-such-target', epic: now, why: `This project has no space ${epic}.` }
    if (!deep) {
      /* The parts are its children in the tree, and what its epic record lists. */
      const known = new Set([...(top?.children ?? []).map((child) => child.id), ...(row?.parts ?? []).map((part) => part.id)])
      const missing = (parts ?? []).filter((id) => !known.has(id))
      if (missing.length) return { outcome: 'no-such-target', epic: now, why: `${epic} holds no space ${missing.join(', ')}.` }
    }
    const picked = parts ? [...new Set(parts)] : []
    /* With no epic record, the space is stood in by its path, as the picker does: never told as an epic it is not. */
    const ids = deep ?? (row ? null : [epic])
    const edit: SubjectEdit = ids
      ? { space: { ids: [...ids], ...(deep ? (spacePicked ? { picked: spacePicked } : {}) : picked.length ? { picked } : {}) }, selection: [] }
      : { epic, selection: [], ...(parts ? { parts: picked } : {}) }
    return land({ key, show, from, now, epic }, edit, io, () => (deep && !nodeAt(spaceTree, deep) ? { outcome: 'no-such-target', epic: now, why: `This project has no space ${deep.join('/')}.` } : null))
  }
  gotoHereRef.current = gotoHere

  return { placeNow, goPlace, gotoHere, agentArrival, origin, leaveMark, shownJumpMark, shownJumpGone, history, jumpBack, setJumpMark, takeOfferRef }
}

/** Whether a move into this project is still to be carried on there, once its epics are read: what a switch waits for (`useCalmSwitch`). */
export function arrivalPending(project: number | null, ...arrivals: readonly { readonly current: { project: number } | null }[]): boolean {
  return arrivals.some(({ current }) => current !== null && current.project === project)
}

/**
 * An agent's jump into another project, carried on once that project's epics
 * are read there: the same rule as the page's other arrivals (`goElsewhere`,
 * and a module's `view.goto`), and called in `App.tsx` between them, where it
 * always ran. The epics of the project left still stand for a render after the
 * switch; the read of the new one clears them (`cleared`), and its landing is
 * the arrival.
 */
export function useAgentArrival(
  agentArrival: ReturnType<typeof useProjectSwitch>['agentArrival'],
  projectId: number | null,
  held: HeldEpics | null,
) {
  useEffect(() => {
    const pending = agentArrival.current
    if (!pending || pending.project !== projectId) return
    if (held === null) {
      pending.cleared = true
      return
    }
    if (!pending.cleared) return
    agentArrival.current = null
    window.clearTimeout(pending.timer)
    pending.resolve(pending.apply())
  }, [projectId, held])
}
