import { useCallback, useEffect, useRef, useState } from 'react'

import type { BackGone, Origin, Place, Scroll } from '@/shared/jump.ts'
import { onMac } from '@/host/openSettings.ts'
import { arrived, canStep, historyChord, landed, moved, NO_HISTORY, previous, stepped, stoppedShort, type PlaceHistory } from '@/host/placeHistory.ts'

/** A go as the person's own pickers go (`goPlace`), made without a step of its own: Back and Forward are not new places. */
export type GoQuietly = (place: Place) => Promise<{ ok: true; at: Place } | { ok: false; why: string }>

export interface PlaceHistoryInputs {
  /** The place on screen with its details, as one string: a change is something to look at. Null: no project. */
  placeKey: string | null
  /** Whether the place on screen is one a person sees, not a moment of a switch on its way somewhere. */
  settled: boolean
  /** Whether a go (`goPlace`) is under way: it says where it ended itself (`moved`). */
  going: () => boolean
  /** Where the person is, with names and the canvas's scroll. */
  origin: () => Origin | null
  /** How a step is gone to. */
  go: { readonly current: GoQuietly }
  /** What of a step is gone (`backGone`), from where the person is. */
  wayGone: (way: Origin, to: Place) => BackGone | null
  /** Where the canvas is put back to, once a step that kept a scroll is shown. */
  restoreScroll: (scroll: Scroll) => void
  setTrouble: (why: string) => void
}

export interface PlaceHistoryView {
  back(): void
  forward(): void
  canBack: boolean
  canForward: boolean
  /** The step Back goes to: what an agent's jump mark says the person came from. */
  previous: Origin | null
  /** A go that ended (`host/placeHistory.ts`'s `moved`): `force` for an agent's jump or an Inbox go. */
  moved(from: Origin, to: Origin, force?: boolean): void
}

/**
 * The page's Back and Forward (`host/placeHistory.ts`), held by this page in memory. Every place the page settles
 * on is a step, however it got there; a go that is under way says where it ended itself, once. Back and Forward go
 * as the person's own pickers go and are no step of their own. ⌘[ and ⌘] (Ctrl off a Mac) press them, except
 * while the keyboard is in a field: there those keys are the field's.
 */
export function usePlaceHistory(io: PlaceHistoryInputs): PlaceHistoryView {
  const [history, setHistory] = useState<PlaceHistory>(NO_HISTORY)
  const historyRef = useRef(history)
  const travelling = useRef(false)
  const ioRef = useRef(io)
  ioRef.current = io
  const apply = useCallback((change: (was: PlaceHistory) => PlaceHistory) => {
    historyRef.current = change(historyRef.current)
    setHistory(historyRef.current)
  }, [])

  /* Every place the page settles on, whoever moved it. */
  useEffect(() => {
    if (!io.settled || travelling.current || io.going()) return
    const seen = io.origin()
    if (seen) apply((was) => arrived(was, seen))
  }, [io.placeKey, io.settled]) // eslint-disable-line react-hooks/exhaustive-deps

  const step = useCallback(
    (by: -1 | 1) => {
      const { origin, wayGone, go, setTrouble, restoreScroll } = ioRef.current
      if (travelling.current) return
      const now = origin()
      /* Where the person leaves is written first, with its scroll, so coming back puts it back. */
      const left = now ? arrived(historyRef.current, now) : historyRef.current
      const next = stepped(left, by)
      if (!next) return
      const target = next.entries[next.at]!
      const gone = now ? wayGone(target, now.place) : null
      if (gone && !gone.target) {
        apply(() => left)
        setTrouble(gone.words)
        return
      }
      apply(() => next)
      travelling.current = true
      void go.current(gone?.target ?? target.place).then((came) => {
        travelling.current = false
        const seen = ioRef.current.origin()
        if (!came.ok) {
          setTrouble(`${by < 0 ? 'Go back' : 'Forward'} stopped short: ${came.why}`)
          if (seen) apply((was) => stoppedShort(was, left.at, seen))
          return
        }
        if (seen) apply((was) => landed(was, next.at, { ...seen, ...(target.scroll ? { scroll: target.scroll } : {}) }))
        if (target.scroll && !gone) restoreScroll(target.scroll)
      })
    },
    [apply],
  )

  /* ⌘[ and ⌘], or Ctrl+[ and Ctrl+]. Not from a field, where the keys are its own. */
  useEffect(() => {
    const mac = onMac()
    const onKey = (event: KeyboardEvent) => {
      const by = historyChord(event, mac)
      if (by === null || typing(event.target)) return
      event.preventDefault()
      step(by)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  return {
    back: () => step(-1),
    forward: () => step(1),
    canBack: canStep(history, -1),
    canForward: canStep(history, 1),
    previous: previous(history),
    moved: (from, to, force = false) => apply((was) => moved(was, from, to, force)),
  }
}

/** Whether a key goes to a field of the host page: text there is the field's, its shortcuts too. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'
}
