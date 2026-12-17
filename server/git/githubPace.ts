import type { Limit } from './githubAccount.ts'

/**
 * When a background read of GitHub may START, so that Kehikot's share of the person's hourly limit lasts the hour
 * instead of going in its first minutes. Pure; `githubAccount.ts` keeps the numbers, `githubRoom.ts`
 * judges and `server/trackers/readGate.ts` asks. The share itself is still the hard stop on every call (`decide`).
 *
 * At the start of the window `BURST` of the share may be spent at once; the rest comes free evenly until the reset.
 * A read that would go over that waits, and the reading stays as it was: no error, since nothing failed.
 */
export const BURST = 0.25
const HOUR = 60 * 60_000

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

/**
 * GitHub counts one login's GraphQL points in more than one place: two answers a second apart said 1,453 used until
 * 11:25 and 632 until 11:47 (2026-12-17), and `gh api rate_limit` only ever says one of them. The one with the least
 * left is what holds Kehikot back, until its own window ends.
 */
export function leastLeft(was: Limit | null, said: Limit, now: number): Limit {
  const another = was?.reset != null && said.reset !== null && was.reset > now && Math.abs(was.reset - said.reset) > 60_000
  return another && was.remaining < said.remaining ? was : said
}
