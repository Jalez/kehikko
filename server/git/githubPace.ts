/**
 * When a background read of GitHub may START, so that Kehikot's share of the person's hourly limit lasts the hour
 * instead of going in its first minutes. Pure; `githubAccount.ts` keeps the numbers and `server/trackers/readGate.ts`
 * asks. The share itself is still the hard stop on every call (`decide`).
 *
 * At the start of the window `BURST` of the share may be spent at once; the rest comes free evenly until the reset.
 * A read that would go over that waits, and the reading stays as it was: no error, since nothing failed.
 */
export const BURST = 0.25
const HOUR = 60 * 60_000

export type Room = { ok: true } | { ok: false; until: number | null; why: string }

/** How much of `share` points may be spent by `now`, in the window that ends at `reset` (or began at `started`). */
export function allowedBy(share: number, window: { reset: number | null; started: number }, now: number): number {
  const began = window.reset !== null ? window.reset - HOUR : window.started
  const passed = Math.min(1, Math.max(0, (now - began) / HOUR))
  return share * (BURST + (1 - BURST) * passed)
}

/** When `used` points come under what is allowed again: never after the window ends. */
export function freeAgainAt(used: number, share: number, window: { reset: number | null; started: number }): number {
  const began = window.reset !== null ? window.reset - HOUR : window.started
  if (share <= 0) return began + HOUR
  return Math.min(began + HOUR, Math.ceil(began + HOUR * Math.max(0, (used / share - BURST) / (1 - BURST))) + 1)
}
