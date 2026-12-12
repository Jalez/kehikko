/**
 * How a module's icon moves while its page is on its way (`CoverMotion` in `canvas/CoverMotion.tsx`,
 * drawn by `src/waiting.css`).
 *
 * Every cover shows the module's own icon, so a person sees whose page is coming. A motion of its own
 * makes the wait look like that module's, too: six motions in one visual language (same ink, same
 * size, tempos of 2.4 to 3.2 s eased both ways), one picked per module from its icon and id. The pick
 * is a hash, never a table of ids: the host names no module (`test/module-agnostic-ids.test.ts`). The
 * same hash gives each module a small offset into its cycle, so two neighbours with one motion do not
 * pulse in step.
 *
 * Only transform and opacity move, on the compositor; there is no timer. Under
 * `prefers-reduced-motion` the icon is still and the sentence says the rest. A stopped or failed
 * module never moves: motion means "on its way", stillness "needs you".
 */

/** The motions, in the order the hash picks from. A key here is a class in `src/waiting.css`. */
export const COVER_MOTIONS = ['breathe', 'orbit', 'sweep', 'ripple', 'hop', 'sway'] as const
export type CoverMotionKey = (typeof COVER_MOTIONS)[number]

/** FNV-1a, 32 bits: small, stable across engines, and enough to spread a few dozen modules. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (const char of text) {
    hash ^= char.codePointAt(0)!
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash
}

export interface Motion {
  motion: CoverMotionKey
  /** The length of one cycle, in seconds: 2.4 to 3.2. */
  seconds: number
  /** How far into its cycle the module starts, in seconds: always under `seconds`. */
  offset: number
}

/**
 * The motion for a module: from its icon key as this page draws it (`null` for the initial's frame)
 * and its id. The same module always moves the same way, on every page and machine.
 */
export function motionOf(id: string, icon: string | null | undefined): Motion {
  const hash = fnv1a(`${icon ?? 'initial'}|${id}`)
  const motion = COVER_MOTIONS[hash % COVER_MOTIONS.length]!
  const seconds = Math.round((2.4 + ((hash >>> 8) % 9) * 0.1) * 10) / 10
  const offset = Math.round((((hash >>> 16) % 100) / 100) * seconds * 100) / 100
  return { motion, seconds, offset }
}

/** How long the cover takes to give way to the page beneath it (`.cover-leaving` in `src/waiting.css`). */
export const COVER_LEAVE_MS = 240

/** The media query that stills every motion here. */
export const STILL_QUERY = '(prefers-reduced-motion: reduce)'

/** Whether this window asks for less motion. A test stubs `matchMedia`. */
export function asksForStillness(view: { matchMedia?: (query: string) => { matches: boolean } } | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  return typeof view?.matchMedia === 'function' && view.matchMedia(STILL_QUERY).matches
}
