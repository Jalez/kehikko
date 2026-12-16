/**
 * A page nobody is looking at lets go of its news stream, and takes it up again
 * when somebody looks.
 *
 * ## Why
 *
 * An open `/host/watch` stream is one kept-alive HTTP connection, and Bun's
 * server wakes the thread holding one about 75 times a minute whether anything
 * is said on it or not (measured, Bun 1.4.4: ~155 a minute over all threads,
 * against 0–6 for a host with no page; upstream: https://github.com/oven-sh/bun/issues/50825). A desktop app left in the background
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
 * Before letting go it says so (`reportResting`), and the host keeps an
 * agent's order for it (a press, an address, a jump, a reload) and hands it
 * over on the stream it opens when it is back (`server/page/heldOrders.ts`).
 *
 * ## When
 *
 * Away is hidden (`visibilityState`), and only that. A window that is merely
 * not focused stays live: a person watches Kehikot beside the terminal they
 * type in, and agents' work, the Inbox dot and a jump must land there. Hidden
 * has to last `AWAY_MS` first, so a tab switched away and back costs no
 * reconnection. Back is visible, at once.
 *
 * In the desktop app the shell turns WebKit's window-occlusion detection off
 * (kehikko-desktop `src-tauri/src/rendering.rs`), so a window behind others, or
 * an app that is not frontmost, stays `visible`. What should still make it
 * hidden there is what orders the window out: minimised to the Dock, or the
 * app hidden (Cmd-H) — WebKit's own rule, not measured in the shell. In a
 * browser, a tab switched away from or a minimised window.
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

/** The browser's own presence: hidden or not. Focus is not looked at, on purpose (see above). */
export function pagePresence(): Presence | null {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return null
  return {
    away: () => document.visibilityState !== 'visible',
    listen(changed) {
      document.addEventListener('visibilitychange', changed)
      return () => document.removeEventListener('visibilitychange', changed)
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
