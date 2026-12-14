/**
 * What the window bar (`canvas/Bar.tsx`) keeps in its row at a width, and what goes into its "⋯".
 *
 * The bar is one row of fixed-size controls, and below a width they no longer fit: measured on main
 * (gh#847), the row needed about 472 pixels at every width over 300, so at 400 Help, the tools mark and
 * the module list were cut off the right edge, at 320 everything from the Inbox on, at 280 Settings on —
 * drawn outside the bar, where nobody could press them. The rule is the container header's
 * (`modeFor`): what does not fit goes into one "⋯", never off the edge.
 *
 *  - `row` (`BAR_WIDTHS.host` and wider): everything in the row.
 *  - `host`: the host's own controls — Updates, Settings, Help, the tools mark and the module list —
 *    go into the "⋯" first. They are the ones a person reaches for least often, and each is also
 *    reachable another way (Settings has its chord, the module list opens from wherever it is asked for).
 *  - `place` (under `BAR_WIDTHS.place`): the pinned places, the Pin button, the sub-spaces control and the
 *    tracker reading go in too, leaving Back/Forward/Reload, where you are, the Inbox and the "⋯".
 *
 * The Inbox never goes in: it is what says something needs the person (and `Alt+Shift+N`'s mark), and a
 * signal folded away is no signal. A thing that needs attention inside the "⋯" marks the "⋯" itself.
 *
 * Widths are the bar's own, which is the window's. Every control stays reachable at 400, 320, 280 and
 * 200 pixels; the browser tests' `header-not-clipped` rule (`test/ui/invariants.js`) holds it.
 */

export type BarFold = 'row' | 'host' | 'place'

/**
 * The widths the bar's row gives way at. `host`: the row with every part needs about 616 pixels at its
 * widest (full breadcrumbs, a pinned place, the sub-spaces control, the tracker reading). `place`: with
 * the host's controls folded and the breadcrumbs folded (164 pixels at their floors), the row needs
 * about 400 with the place controls and 310 without.
 */
export const BAR_WIDTHS = { host: 640, place: 420 } as const

export function barFoldFor(width: number): BarFold {
  if (width >= BAR_WIDTHS.host) return 'row'
  if (width >= BAR_WIDTHS.place) return 'host'
  return 'place'
}

/** The "⋯"'s name: what it holds, so a person who reads only the label knows where Settings went. */
export function barMoreLabel(fold: BarFold): string {
  return fold === 'place' ? 'More: pinned places, sub-spaces, trackers, updates, Settings, Help, tools and modules' : 'More: updates, Settings, Help, tools and modules'
}
