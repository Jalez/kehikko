import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { Framing, Rect } from '@/host/framing.ts'
import { canGlide, toldAt, type Glide, type Snapshot } from '@/host/glide.ts'
import {
  arrivalMs,
  ask,
  deadline,
  due,
  finish,
  interactive,
  layoutOf,
  looks,
  pagesHeld,
  seenAt,
  shown,
  slow as isSlow,
  stillCopy,
  step,
  timingFor,
  type Look,
  type Phase,
  type Switch,
} from '@/host/switching.ts'
import { useGlideChrome } from './useGlide.ts'

/**
 * The switch between two kehikot, driven: see `host/switching.ts` for the
 * rule and for what was measured.
 *
 * The page calls `leaving()` BEFORE it changes which kehikko is open, while
 * the one being left is still in the DOM, and this takes the still copy of it
 * and remembers where its pages were seen. From then on every painted frame
 * reads the incoming layout and moves the switch on, until it is `shown`.
 *
 * `ready` is whether the incoming kehikko can be drawn at all — the kehikot
 * have been read and the canvas has a width. Until it is, nothing settles —
 * but the cap runs all the same: `capMs` after the newest press the kehikko
 * is shown and takes input, read or not. A canvas that stayed inert because a
 * reading never came is a canvas nobody can use, and that was once the
 * symptom people saw; see `deadline` in `host/switching.ts`.
 */
export function useCalmSwitch({
  ready, projectId, open,
  waits,
  framings,
  instant = false,
}: {
  projectId: number | null
  open: { project: number | null } | null
  ready: boolean
  /** Settings › Appearance › "Switch instantly": a cut once settled, instead of a crossfade or a glide (`INSTANT`, `host/switching.ts`). */
  instant?: boolean
  /**
   * Whether the kehikko arriving is still being decided: a move into another project whose space there
   * is picked once that project's epics are read. Asked on every frame; while it says so nothing
   * settles, and the cap runs all the same, as for `ready`. Shown before, the pick was a second switch
   * in the middle of the first: the pages, half faded, were put in their new places at once.
   */
  waits?: () => boolean
  /** The pages as the page would draw them now, to know where each was seen when a switch begins. */
  framings: readonly Framing[]
}): {
  phase: Phase
  /** Whether a still copy of a kehikko being left is what is on screen. */
  holding: boolean
  /** Whether to say, quietly, that the canvas is being arranged. */
  slow: boolean
  /** Whether the incoming kehikko takes the pointer and the keyboard. */
  interactive: boolean
  /** Whether the pages on screen are the ones being left, held, and take no input. */
  pagesStill: boolean
  incoming: Look
  outgoing: Look
  pages: Look
  /** Where the pages that were seen stay while they are held; `null` when they are not held. */
  seen: ReadonlyMap<string, Rect> | null
  /** What every page was told beside the context as the switch began, held with it (`toldAt`, `host/glide.ts`); `null` when not held. */
  told: Snapshot | null
  /** While a switch glides (`host/glide.ts`): how. `null` otherwise. */
  glide: Glide | null
  /** Where the pages being left were seen, for the whole hand-over (the underlay); `null` at rest. */
  left: ReadonlyMap<string, Rect> | null
  /** The underlay's two sets of panels: where pages were, and where they are going. */
  underlay: { from: Look; to: Look }
  /** Give the element the incoming grid is drawn in. */
  incomingRef: (element: HTMLElement | null) => void
  /** Give the element the still copy of the outgoing grid is put in. */
  outgoingRef: (element: HTMLElement | null) => void
  /**
   * Call before changing which kehikko (or project) is open — or, with `epicOnly`, what the kehikko that
   * is open is about: the same containers in the same places, so while the pages being left are still
   * held there is nothing to prepare again, and they are told it as they are released.
   */
  leaving: (epicOnly?: boolean) => void
  /** Run `then` once the kehikko is shown: at once if it is. */
  whenShown: (then: () => void) => void
} {
  const reduced = useReducedMotion()
  const timing = timingFor(reduced, instant)
  /*
   * The switch itself lives in a ref, and moves on every frame; the page is
   * re-rendered only when what it draws changes — the phase, or what is being
   * left. Counting settled frames in state would re-render the whole canvas
   * once a frame for nothing.
   *
   * The first kehikko of a load is prepared like any other, with nothing to
   * leave.
   */
  const machine = useRef<Switch | null>(null)
  if (machine.current === null) machine.current = ask(shown(now()), now(), false)
  const stateRef = machine as { current: Switch }
  const [state, setState] = useState<Switch>(stateRef.current)
  const move = useCallback((next: Switch) => {
    const was = stateRef.current
    stateRef.current = next
    if (next.phase !== was.phase) said(was, next)
    if (next.phase !== was.phase || next.asked !== was.asked || next.pressed !== was.pressed || next.outgoing !== was.outgoing) setState(next)
  }, [stateRef])
  const [slow, setSlow] = useState(false)

  const incoming = useRef<HTMLElement | null>(null)
  const outgoing = useRef<HTMLElement | null>(null)
  const seen = useRef<Map<string, Rect> | null>(null)
  /* What each page was told and where it stood as the switch began, and the pages that glide (`host/glide.ts`). */
  const snap = useRef<Snapshot | null>(null)
  /* A second press while preparing keeps the original copy and its project. A project
     picker can change before its canvas arrives, so require agreement at both ends. */
  const project = useRef<number | null>(null)
  project.current = open?.project === projectId ? projectId : null
  const leftProject = useRef<number | null>(null)
  const glides = useCallback(() => canGlide(leftProject.current, project.current, seen.current, snap.current, framingsRef.current), [])
  /** The phase last drawn: what the timers' layout effects ran for. */
  const drawn = useRef<Phase | null>(null)
  const framingsRef = useRef(framings)
  framingsRef.current = framings
  const readyRef = useRef(ready)
  readyRef.current = ready
  const waitsRef = useRef(waits)
  waitsRef.current = waits
  const waiting = useRef<Array<() => void>>([])

  const incomingRef = useCallback((element: HTMLElement | null) => {
    incoming.current = element
  }, [])
  const outgoingRef = useCallback((element: HTMLElement | null) => {
    outgoing.current = element
  }, [])

  const clear = useCallback(() => {
    outgoing.current?.replaceChildren()
    seen.current = null
    leftProject.current = null
    snap.current = null
  }, [])

  const leaving = useCallback((epicOnly = false) => {
    /* The press is now, before the still copy is made: the cap counts from the press, and copying
       a whole kehikko's grid is part of the switch it caps, not time before it. */
    const pressedAt = now()
    const was = stateRef.current
    /* Already preparing: what is on screen is already the kehikko being left,
       and the newest press is what will be waited for. */
    if (was.phase === 'preparing') {
      move(ask(was, pressedAt, false))
      return
    }
    /* The pages are on their way out, at their old places: what the kehikko arriving is about is told to
       them when they are released. Begun again here, they were put in their new places in full sight. */
    if (epicOnly && was.phase === 'leaving') return
    /* Mid-fade: the fade is finished at once, and what is now on screen is
       what is left. */
    clear()
    const grid = incoming.current?.querySelector('.react-grid-layout') ?? null
    const host = outgoing.current
    if (grid && host) host.replaceChildren(stillCopy(grid))
    seen.current = grid && host ? seenAt(framingsRef.current) : null
    leftProject.current = project.current
    snap.current = grid && host ? toldAt(framingsRef.current) : null
    move(ask(stateRef.current, pressedAt, grid !== null && host !== null))
  }, [clear, move, stateRef])

  /* Every painted frame while a switch is under way, and a timer for when no
     frame will be painted (a hidden tab): read the layout, move the switch on. */
  const phase = state.phase
  useLayoutEffect(() => {
    if (phase === 'shown') return
    /* A fade is timed from when it is DRAWN, which is now, after the commit —
       not from the frame that decided on it. A render between the two (a
       heavy one: a whole kehikko) would otherwise eat the fade, and the pages
       would be moved while they could still be seen. */
    if (phase === 'leaving' || phase === 'arriving') stateRef.current = { ...stateRef.current, since: now() }
    drawn.current = phase
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      /* Armed for this phase: a frame or a timer left over after a move it did not draw yet is not its to take. */
      if (stateRef.current.phase !== phase) return
      const layout = readyRef.current && !waitsRef.current?.() ? (layoutOf(incoming.current) ?? '') : null
      const next = step(stateRef.current, now(), layout, timing, glides)
      move(next)
      /* A new phase is a new run of this effect, which schedules its own. */
      if (next.phase === phase) schedule()
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      frame = requestAnimationFrame(tick)
      const wait = due(stateRef.current, now(), timing)
      // kehikot-polling: allow the switch’s next due moment, while a switch runs; no request
      if (wait !== null) timer = setTimeout(tick, wait + 20)
    }
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [phase, timing, move, stateRef, glides])

  /* The hard ceiling, on a timer of its own: whatever the frames and the
     layout readings did, the pages arrive by `deadline` and the canvas takes
     input; and once arriving, it is shown when their fade is over and whatever
     waited for it runs. Read against where the switch is when it fires, not
     the phase it was armed in: a busy page can make two moves before it draws
     either, and an arriving not yet drawn is given a moment to be (`drawn`),
     so the pages are not released and shown in one commit, at full opacity.
     Never longer than that: a page that draws nothing is still not left inert. */
  const pressed = state.pressed
  useLayoutEffect(() => {
    if (phase === 'shown') return
    return deadlineTimer(stateRef, drawn, timing, move, glides)
  }, [phase, pressed, timing, move, stateRef, glides])

  /* The quiet word, only for a switch slower than `slowMs`. */
  const asked = state.asked
  useEffect(() => {
    if (phase !== 'preparing') {
      setSlow(false)
      return
    }
    const left = asked + timing.slowMs - now()
    const timer = setTimeout(() => setSlow(isSlow(stateRef.current, now(), timing)), Math.max(0, left))
    return () => clearTimeout(timer)
  }, [phase, asked, timing, stateRef])

  /* Shown: the copy goes, the pages are released, and whatever waited for it runs. */
  useLayoutEffect(() => {
    if (phase !== 'shown') return
    clear()
    const queued = waiting.current
    waiting.current = []
    for (const then of queued) then()
  }, [phase, clear])

  const whenShown = useCallback((then: () => void) => {
    if (stateRef.current.phase === 'shown') then()
    else waiting.current.push(then)
  }, [stateRef])

  const look = looks(state, timing)
  const gliding = phase === 'arriving' && state.glide === true
  /* Begun now, as `arriving` is (`since`, set as it is drawn, a moment later): its animations land by the time it is shown. */
  const glide = useMemo<Glide | null>(() => (gliding ? { ms: timing.glideMs, moves: timing.glideMoves, startsAt: now() } : null), [gliding, timing])
  /* The containers on both kehikot move from where the still copy has them to their own places. */
  useGlideChrome(glide, incoming, outgoing)
  return {
    phase,
    holding: pagesHeld(phase) && state.outgoing,
    slow,
    interactive: interactive(phase),
    pagesStill: pagesHeld(phase),
    incoming: look.incoming,
    outgoing: look.outgoing,
    pages: look.pages,
    seen: pagesHeld(phase) ? seen.current : null,
    told: pagesHeld(phase) ? snap.current : null,
    glide,
    left: phase === 'shown' ? null : seen.current,
    underlay: look.underlay,
    incomingRef,
    outgoingRef,
    leaving,
    whenShown,
  }
}

/**
 * The switch's own timer (`deadline`, `finish`), read against where the switch is whenever it fires: it releases
 * the pages by the cap, gives an arriving not yet drawn one moment to be drawn, and sees it through to shown.
 * Answers what stops it.
 */
function deadlineTimer(
  stateRef: { current: Switch },
  drawn: { readonly current: Phase | null },
  timing: ReturnType<typeof timingFor>,
  move: (next: Switch) => void,
  glides: () => boolean,
): () => void {
  let waited = false
  let timer: ReturnType<typeof setTimeout>
  const arm = (at: Switch) => {
    // kehikot-polling: allow the switch’s deadline, armed again while a switch is not yet shown; no request
    timer = setTimeout(fire, Math.max(0, deadline(at, timing) - now()))
  }
  const fire = () => {
    const at = stateRef.current
    if (at.phase === 'shown') return
    if (at.phase === 'arriving' && drawn.current !== 'arriving' && !waited) {
      waited = true
      // kehikot-polling: allow one wait for the arriving page to draw, then the deadline; no request
      timer = setTimeout(fire, arrivalMs(at, timing) + 40)
      return
    }
    if (deadline(at, timing) > now()) return arm(at)
    const next = finish(at, now(), timing, glides)
    move(next)
    /* Arriving now: this timer sees it through too, in case the page never draws it. */
    if (next.phase !== 'shown') arm(next)
  }
  arm(stateRef.current)
  return () => clearTimeout(timer)
}

/**
 * Each move of phase, as a User Timing mark (`calm:<phase>`), for the drives that time a switch
 * (`dev/perf/renders.mjs`): when it was pressed, when the incoming layout was first read, and whether
 * preparing ended settled or at the cap. Nothing reads them on the page.
 */
function said(was: Switch, next: Switch): void {
  if (typeof performance === 'undefined' || typeof performance.mark !== 'function') return
  try {
    performance.mark(`calm:${next.phase}`, {
      detail: { from: was.phase, pressed: next.pressed, drawn: next.drawn, still: next.still, glide: next.glide === true, outgoing: next.outgoing },
    })
  } catch {}
}

function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now()
}

/** `prefers-reduced-motion: reduce`, followed as it changes. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => motionQuery()?.matches ?? false)
  useEffect(() => {
    const query = motionQuery()
    if (!query) return
    const changed = () => setReduced(query.matches)
    query.addEventListener?.('change', changed)
    return () => query.removeEventListener?.('change', changed)
  }, [])
  return reduced
}

function motionQuery(): MediaQueryList | null {
  return typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia('(prefers-reduced-motion: reduce)')
}
