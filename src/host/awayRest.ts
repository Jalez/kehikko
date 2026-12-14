/**
 * A page nobody is looking at lets go of its news stream, and takes it up again
 * when somebody looks.
 *
 * ## Why
 *
 * An open `/host/watch` stream is one kept-alive HTTP connection, and Bun's
 * server wakes the thread holding one about 75 times a minute whether anything
 * is said on it or not (measured, Bun 1.4.4: ~155 a minute over all threads,
 * against 0–6 for a host with no page). A desktop app left in the background
 * all afternoon was most of the wakes on the machine for news nobody could see.
 *
 * ## What is let go, and what is not
 *
 * Only the stream. The page's own report of what it has open (`reportOpen`,
 * twelve hours) stands, so the host still counts this screen as open: its
 * modules are not stopped and its projects stay watched. Nothing that reaches
 * a person while the window is away rides on the stream: the Inbox record is
 * the host's, and there is no sound, badge or system notification to keep.
 * What the page draws from news (the Inbox dot, a kehikko somebody else
 * changed) is read again on the way back, because the stream reopened is a
 * REOPENING — see `before` in `watchCanvases`, which sweeps and re-reads exactly
 * as after a host restart. Nothing said while it was away is lost: it is not
 * replayed, it is read again.
 *
 * While it rests, an order for this page (an agent pressing a header item,
 * showing an address, jumping the view) is answered "not listening", as for a
 * page that is not there. A page that is hidden is not the one on screen.
 *
 * ## When
 *
 * Away is hidden (`visibilityState`) or not focused. Either has to last
 * `AWAY_MS` first, so a glance at another window, a tab switched there and
 * back, costs no reconnection. Back is visible AND focused, at once.
 */

/** How long a page is away before its stream is let go. */
export const AWAY_MS = 2 * 60_000

/** Where the page reads whether somebody is looking, and hears when that changes. */
export interface Presence {
  away(): boolean
  listen(changed: () => void): () => void
}

export interface RestTimers {
  set(run: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const realTimers: RestTimers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The browser's own presence: hidden, or another window has the focus. */
export function pagePresence(): Presence | null {
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return null
  return {
    away: () => document.visibilityState !== 'visible' || !document.hasFocus(),
    listen(changed) {
      document.addEventListener('visibilitychange', changed)
      window.addEventListener('focus', changed)
      window.addEventListener('blur', changed)
      return () => {
        document.removeEventListener('visibilitychange', changed)
        window.removeEventListener('focus', changed)
        window.removeEventListener('blur', changed)
      }
    },
  }
}

/**
 * Call `rest` once the page has been away for `awayMs`, and `wake` as soon as it
 * is back. Returns the stop. With no presence to read (a test, a worker) it
 * never rests.
 */
export function restWhileAway(
  rest: () => void,
  wake: () => void,
  presence: Presence | null = pagePresence(),
  timers: RestTimers = realTimers,
  awayMs = AWAY_MS,
): () => void {
  if (presence === null) return () => {}
  let resting = false
  let pending: unknown = null
  const disarm = () => {
    if (pending !== null) timers.clear(pending)
    pending = null
  }
  const look = () => {
    if (!presence.away()) {
      disarm()
      if (resting) {
        resting = false
        wake()
      }
      return
    }
    if (resting || pending !== null) return
    pending = timers.set(() => {
      pending = null
      if (!presence.away() || resting) return
      resting = true
      rest()
    }, awayMs)
  }
  const unlisten = presence.listen(look)
  look()
  return () => {
    unlisten()
    disarm()
  }
}
