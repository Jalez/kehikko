/**
 * The window bar's trailing controls, and which of them fold into one "⋯" menu in a narrow window (gh#847).
 *
 * The person's decision: the Inbox control never folds — what needs the person is never one press further
 * away — and the rest of the trailing controls (Updates, Settings, Help, the host's tools and Kehikko modules)
 * fold into one "⋯" menu when the WINDOW is under `BAR_FOLD_UNDER` pixels. At 400, 320 and 280 pixels they
 * used to lie outside the bar, cut off by its `overflow-hidden`, where nobody could press them.
 *
 * Pure, so the bar (`canvas/Bar.tsx`) and its test (`test/bar-fold.test.ts`) share it.
 */

/** The bar's trailing controls, in the order they are drawn (and listed in the "⋯" menu). */
export const BAR_TRAIL = ['inbox', 'updates', 'settings', 'help', 'tools', 'modules'] as const
export type BarControl = (typeof BAR_TRAIL)[number]

/** What stays in the bar at every width. */
export const NEVER_FOLDS: readonly BarControl[] = ['inbox']

/** Under this window width (`width < 480`, Tailwind's `max-[480px]`), the rest fold into "⋯". */
export const BAR_FOLD_UNDER = 480

/** The "⋯" trigger's name: what it holds, so a screen reader hears it before opening it. */
export const BAR_MORE_LABEL = 'More: updates, settings, help, tools and modules'

export interface BarTrail {
  /** Drawn in the bar, each its own control. */
  out: BarControl[]
  /** Items of the one "⋯" menu; empty when the window is wide enough. */
  folded: BarControl[]
}

export function barTrailFor(windowWidth: number): BarTrail {
  if (windowWidth >= BAR_FOLD_UNDER) return { out: [...BAR_TRAIL], folded: [] }
  return {
    out: BAR_TRAIL.filter((one) => NEVER_FOLDS.includes(one)),
    folded: BAR_TRAIL.filter((one) => !NEVER_FOLDS.includes(one)),
  }
}
