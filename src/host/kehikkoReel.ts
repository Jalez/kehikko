/**
 * The kehikko reel in the app's footer (`canvas/KehikkoReel.tsx`): the kehikko before the open one, the open one,
 * and the one after, in the kehikko menu's own order; ‹ and ›, or Alt+Shift+[ and Alt+Shift+], step through them.
 * Pure: every rule the footer follows is here, and `test/kehikko-reel.test.ts` holds them.
 *
 * The person: "would it be better if it was at the app footer instead? With arrow keys on both sides of the dropdown
 * that lets user to switch to the next kehikko in the list. I think even better it it looks like a reel where you can
 * see both the previous and the current one in a slightly opace and smaller text to which you can also click to switch
 * to them?"
 */

/** What the reel shows: the open one between its neighbours. A neighbour is null where there is none to show. */
export interface Reel<T> {
  previous: T | null
  current: T | null
  next: T | null
}

/**
 * The reel WRAPS at the ends: after the last kehikko comes the first again. A reel goes round, the arrows never go
 * dead in the middle of a list the person is stepping through, and Previous and Next are always the same two presses
 * apart. With two kehikot the other one is both neighbours, so it is shown once, as the next.
 */
export function reelOf<T extends { id: number }>(order: readonly T[], openId: number | null): Reel<T> {
  const at = order.findIndex((one) => one.id === openId)
  if (at < 0) return { previous: null, current: null, next: order[0] ?? null }
  const n = order.length
  return {
    previous: n > 2 ? order[(at - 1 + n) % n]! : null,
    current: order[at]!,
    next: n > 1 ? order[(at + 1) % n]! : null,
  }
}

/** The kehikko a step lands on (‹ is -1, › is 1), wrapping; null when there is nothing else to go to. */
export function steppedTo<T extends { id: number }>(order: readonly T[], openId: number | null, by: -1 | 1): T | null {
  const n = order.length
  if (n === 0) return null
  const at = order.findIndex((one) => one.id === openId)
  if (at < 0) return order[0]!
  if (n === 1) return null
  return order[(at + by + n) % n]!
}

/**
 * The order the reel steps through, held. It is the menu's (`ordered` in `Canvases.tsx`), taken again when the set of
 * kehikot or the menu's sort changes, or when the menu closes (not as it opens: the reel would move behind it) — but NOT when only a visit moves one up: the menu's
 * default sort is Recent, so the kehikko just stepped to would jump to the front and › would only ever go back and
 * forth between two.
 */
export function heldOrder(was: { sort: string; ids: readonly number[] } | null, sort: string, now: readonly number[], retake: boolean): { sort: string; ids: readonly number[] } {
  const same = was !== null && was.sort === sort && was.ids.length === now.length && now.every((id) => was.ids.includes(id))
  return same && !retake ? was : { sort, ids: [...now] }
}

/** The chord: Alt+Shift+[ for the previous kehikko, Alt+Shift+] for the next (by `code`, so a Mac's Option dead keys do not matter). */
export const REEL_CHORD = { previous: 'Alt+Shift+[', next: 'Alt+Shift+]', previousMac: '⌥⇧[', nextMac: '⌥⇧]' } as const

/**
 * Which step a key press is, or null. Alt+Shift with the bracket keys: next to the Inbox's Alt+Shift+N and Pin's
 * Alt+Shift+P, and never history's ⌘[ / ⌘] or Ctrl+[ / Ctrl+] (no Alt, no Shift there).
 */
export function reelChord(event: Pick<KeyboardEvent, 'code' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>): -1 | 1 | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return null
  if (event.code === 'BracketLeft') return -1
  if (event.code === 'BracketRight') return 1
  return null
}

/** Under 300 pixels the footer shows the open one and the arrows only: the neighbours' names would be cut to nothing. */
export const REEL_NARROW = 300
export type ReelMode = 'full' | 'current'
export const reelMode = (width: number): ReelMode => (width > 0 && width < REEL_NARROW ? 'current' : 'full')

/** The words: the arrows' and neighbours' names, and what a screen reader is told when the kehikko changes. */
export const reelSaid = {
  previous: (name: string) => `Previous kehikko: ${name}`,
  next: (name: string) => `Next kehikko: ${name}`,
  current: (name: string) => `Current kehikko: ${name}`,
  none: 'No other kehikko to switch to',
  moved: (name: string) => `Now on kehikko ${name}`,
}

/** Which way the reel slides when the open kehikko changes: from the side it came from, or not at all. */
export function slideOf(order: readonly number[], from: number | null, to: number | null): 'left' | 'right' | null {
  if (from === null || to === null || from === to) return null
  const n = order.length
  const a = order.indexOf(from)
  const b = order.indexOf(to)
  if (a < 0 || b < 0) return null
  /* The way round that is shorter, wrapping as the reel does: the next one slides in from the right. */
  const forward = (b - a + n) % n
  return forward <= n - forward ? 'right' : 'left'
}
