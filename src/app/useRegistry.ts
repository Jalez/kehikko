import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import { setRegisteredIcons } from '../canvas/ModuleIcon.tsx'
import { framesWaiting, frameUseIn, onAddressesChange, SETTLE_MS, settledLine, settleFrames } from '../host/addressCheck.ts'
import { rememberModules } from '../host/arriving.ts'
import { MISSED_NEWS_MS, oneAfterAnother, stillMoving } from '../host/looks.ts'
import { decide } from '../host/pageLog.ts'
import { isNotAnswering, notAnswering } from '../host/reachable.ts'
import { fetchRegistry, newerReading, type RegistryView } from '../host/registry.ts'
import { Runs } from '../host/standing.ts'
import { tellStartup } from '../host/startupReport.ts'
import type { Live } from './live.ts'

/**
 * How long after a sweep the canvas stops re-sweeping on focus.
 *
 * Three seconds, and the number is chosen for one behaviour: a person moving
 * between an editor and the canvas and back again in the same breath. Without a
 * floor, every one of those passes is another round of manifest requests to
 * every registered program, none of which can have changed in the second since
 * the last round. It is deliberately short — long enough to absorb a flurry of
 * window switching, far too short to make "I just started a module" wait.
 */
const QUIET_BETWEEN_SWEEPS_MS = 3000

/**
 * How long the page waits before looking again while its own server is silent.
 *
 * ## Why this is not the polling loop this host refuses everywhere else
 *
 * `look` is deliberately tied to attention — see the essay on the focus sweep
 * below — because a sweep is N requests to N programs and paying for it while
 * nobody is looking is paying for nothing. This is the one case that rule gets
 * wrong, and it is wrong for the reason `server/page/wake.ts` was written about: the
 * moment worth catching is a person SITTING and WATCHING while something
 * changes underneath them. `run.sh` now starts the API again a second or two
 * after it dies, and without this the canvas would go on saying the server is
 * not answering until they happened to alt-tab away and back — a fault that has
 * already fixed itself, still on screen, which is exactly as misleading as a
 * fault that has not.
 *
 * Three properties keep it from becoming the request-per-tick this host argues
 * against. It runs ONLY while the host's own server is silent, which is
 * normally never. It DOUBLES to half a minute, so a host left broken overnight
 * makes a couple of requests a minute rather than thousands. And it stops while
 * the tab is not visible, which is the focus sweep's own argument: nobody is
 * reading the line, so nothing is gained by clearing it.
 */
const FIRST_RETRY_MS = 2000
const LONGEST_RETRY_MS = 30_000

/** What the sweep reads and writes of the page: the reading, the fault line, and what each frame found. */
export interface RegistryDeps {
  registry: RegistryView | null
  setRegistry: Dispatch<SetStateAction<RegistryView | null>>
  trouble: string | null
  setTrouble: Dispatch<SetStateAction<string | null>>
  setLooking: Dispatch<SetStateAction<boolean>>
  setGenerations: Dispatch<SetStateAction<Record<string, number>>>
  liveRef: MutableRefObject<Record<string, Live>>
  setLive: Dispatch<SetStateAction<Record<string, Live>>>
}

/**
 * The page's reading of the modules: a look (the sweep), a reading taken, and when to look again —
 * the stable-address check settling, the first look, the window coming back to the front, the
 * host's own server silent, and news about something moving that never came.
 */
export function useRegistry({ registry, setRegistry, trouble, setTrouble, setLooking, setGenerations, liveRef, setLive }: RegistryDeps) {
  /*
   * When the last sweep finished, for the focus sweep's quiet floor. A ref,
   * because it should cause no render. That sweeps never overlap — a sweep asks
   * every registered module for its manifest, and two at once are two answers
   * racing to land — is `oneAfterAnother`.
   */
  const sweptAt = useRef(0)
  /** Which process each module was last seen ready on, to see a restart. */
  const runs = useRef(new Runs())
  /** The current `look`, for the effects declared above it. See `reportOpen`. */
  const lookRef = useRef<(() => Promise<void>) | null>(null)

  /** The reading the page holds, for `newerReading`: a ref, because it should cause no render. */
  const heldReading = useRef<RegistryView | null>(null)

  /**
   * A reading of the modules, taken: a look's answer, or the one the host sent with its news
   * (`{ registry: true, modules }` on `/host/watch`). Not one older than the reading held — a look
   * asked before a module came up can land after the news that it did.
   */
  const take = useCallback((view: RegistryView) => {
    if (!newerReading(heldReading.current, view)) return
    heldReading.current = view
    tellStartup('page modules read')
    /* A module the host has restarted gets a new document, not the one the
       old server sent. See `Runs` in `host/standing.ts`. */
    const again = runs.current.seen(view.presences, (id) => liveRef.current[id]?.condition === 'ready')
    if (again.length) {
      setGenerations((was) => {
        const next = { ...was }
        for (const id of again) next[id] = (next[id] ?? 0) + 1
        return next
      })
    }
    setRegistry(view)
    setRegisteredIcons(view.presences)
    rememberModules(view.presences)
    setTrouble(null)
    /* A sweep replaces what the server knew; it does not replace what a frame
       has since found out. Live findings are kept for modules still present
       and dropped for the rest. */
    setLive((was) => {
      const kept: Record<string, Live> = {}
      for (const presence of view.presences) {
        const previous = was[presence.id]
        if (previous) kept[presence.id] = previous
      }
      return kept
    })
  }, [])
  const takeRef = useRef(take)
  takeRef.current = take

  /* One at a time, and a call made during one gets one more after it rather
     than nothing: see `oneAfterAnother`. */
  const look = useMemo(() => oneAfterAnother(async (fresh) => {
    setLooking(true)
    try {
      /* `fresh` after a person's press: every manifest asked again, not the host's kept ones. */
      take(await fetchRegistry(undefined, fresh))
    } catch (error) {
      /* The sentence, and the recognition of it, both come from
         `host/reachable.ts`. Four places in this program used to write their own
         wording of this one fault and none of them said what to do about it —
         see the essay there. The extra clause is this caller's alone: a failed
         sweep means the host knows nothing about what is registered, which is
         not true of the other three. */
      setTrouble(notAnswering(error, 'Nothing is known about what is registered until it does.'))
    } finally {
      sweptAt.current = Date.now()
      setLooking(false)
    }
  }), [take])

  lookRef.current = look

  /* The stable-address check passed on a later try (`host/addressCheck.ts`): frames move onto their
     addresses, each when it is not in use — a frame on a new origin is loaded again. Settled now and
     every `SETTLE_MS` while some wait; what moves takes effect at the reading this asks for. */
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const settle = () => {
      timer = null
      const view = heldReading.current
      if (view) {
        const result = settleFrames(
          view.presences.flatMap((presence) => (presence.module ? [presence.module] : [])),
          frameUseIn(document),
        )
        const line = settledLine(result)
        if (line) decide('addresses', line)
        if (result.moved.length) void look()
      }
      // kehikot-polling: allow frames waiting to move to their stable address are settled again, only while some wait
      if (framesWaiting()) timer = setTimeout(settle, SETTLE_MS)
    }
    const stop = onAddressesChange(settle)
    return () => {
      stop()
      if (timer) clearTimeout(timer)
    }
  }, [look])

  /* The first look, joined rather than queued: StrictMode runs this twice in development, and
     one answer serves both. The look after the report is `arrive`'s. */
  useEffect(() => {
    void look.join()
  }, [look])

  /**
   * Look again when the window comes back to the front.
   *
   * ## Why this is here and why there is no longer a button
   *
   * There was a ↻ in the strip and it was the only thing in the program that
   * could re-read the registry. That capability is not redundant, and this is
   * not its removal — it is the same sweep, moved to the moment somebody would
   * have pressed it.
   *
   * The sweep matters because the alternative is a reload, and a reload of this
   * page destroys every module's document: a terminal mid-command, a half-typed
   * item, every scroll position on the canvas. `Frames.tsx` exists in the shape
   * it does entirely to prevent that, and re-asking eleven programs what they
   * are without touching their pages is the whole point of having a host.
   *
   * What was wrong was the button. Its purpose was not guessable from an icon —
   * the person who owns this asked what it was for — and a control nobody can
   * name is one that is pressed by accident or never pressed at all. Meanwhile
   * the thing it fixed happens on a schedule anybody could predict: you start a
   * module in a terminal, you come back to the canvas, and it should simply be
   * right.
   *
   * ## Why focus and not an interval
   *
   * A sweep is N requests to N localhost programs. Cheap, not free, and paid
   * forever by a canvas nobody is looking at. Tying it to attention means the
   * cost is paid when somebody is there to benefit from it, and a canvas left
   * open overnight makes no requests at all.
   *
   * Both events are listened for because neither covers the case alone:
   * `visibilitychange` fires for a tab switch and not for another window taking
   * focus over the top of this one, and `focus` fires for the second and not
   * reliably for the first. The floor below is what keeps a person alt-tabbing
   * between an editor and the canvas from sweeping on every pass.
   */
  useEffect(() => {
    const maybe = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - sweptAt.current < QUIET_BETWEEN_SWEEPS_MS) return
      void look()
    }
    window.addEventListener('focus', maybe)
    document.addEventListener('visibilitychange', maybe)
    return () => {
      window.removeEventListener('focus', maybe)
      document.removeEventListener('visibilitychange', maybe)
    }
  }, [look])

  /**
   * Look again, on a widening interval, while the host's own server is silent.
   *
   * The exception to the rule directly above, and the argument for it is in
   * `FIRST_RETRY_MS`. In short: the focus sweep is right about a canvas nobody
   * is looking at and wrong about a person watching a fault that is in the
   * middle of repairing itself, which is what this fault now is.
   *
   * ## Why the effect keys on the message
   *
   * `trouble` is what a failed sweep wrote, and `isNotAnswering` is the module
   * that wrote it recognising its own line. Keying on it means the timer exists
   * exactly while the fault does: the sweep that succeeds calls `setTrouble(null)`,
   * this effect's cleanup runs, and the timer is gone without anything having to
   * remember to cancel it.
   *
   * A retry that fails writes the SAME string again, so React bails out of the
   * render, the effect is not torn down, and the backoff keeps widening —
   * which is the behaviour wanted. A retry that fails DIFFERENTLY restarts the
   * effect and the backoff with it. That is not ideal and it is not worth
   * machinery: two different failures in a row means something is changing, and
   * asking again sooner is the right response to that.
   */
  useEffect(() => {
    if (!isNotAnswering(trouble)) return

    let waiting = FIRST_RETRY_MS
    let timer = 0

    const again = () => {
      /* Not while nobody is looking. The same argument the focus sweep makes,
         and it matters more here: this is the one timer in the program that
         would otherwise run forever on a canvas left open on a dead host. */
      if (document.visibilityState === 'visible') void look()
      waiting = Math.min(waiting * 2, LONGEST_RETRY_MS)
      // kehikot-polling: allow reads the registry again after a wait that doubles, only while the page is visible and it failed
      timer = window.setTimeout(again, waiting)
    }

    timer = window.setTimeout(again, waiting)
    return () => window.clearTimeout(timer)
  }, [trouble, look])

  /**
   * Look again once, if the host has said nothing for a long while about something it said was
   * moving.
   *
   * The host starts a module when a kehikko that has it is opened — see `server/modules/lifecycle.ts` —
   * and tells this page when it is up, or that it gave up waiting, with the reading
   * (`untilAnswered` in `server/server.ts`); an update, a restart and a pinned version being
   * prepared are told at every step (`server/page/wake.ts`). So nothing here polls while modules start.
   * It used to: a look every 1.5 s while anything said "starting", and every 2 s while a version
   * was being prepared, each look asking every module not answering yet — 33 reads of
   * `/host/modules` in 9.1 s after the app started, on the person's Monitor. What is left is one
   * look for news that was missed, after `MISSED_NEWS_MS`, re-armed by a reading that still says
   * something is moving.
   */
  useEffect(() => {
    if (!stillMoving(registry)) return
    const missed = window.setTimeout(() => void look(), MISSED_NEWS_MS)
    return () => window.clearTimeout(missed)
  }, [registry, look])

  return { look, lookRef, takeRef }
}
