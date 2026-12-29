import type { Space } from 'kehikot-module-protocol'

import { ROOT_SPACE_NAME, type Crumb, type HeldSpace } from '../shared/spaces.ts'

/**
 * The breadcrumbs in the bar: `Project ▾ › Root › Space › Where you are ▾`, the same at every depth.
 *
 * The project comes first, and it is one control: its name and chevron open the projects menu, at every depth. Then
 * the path of spaces, starting at the root space — called Root, as the space picker calls it, and the last part
 * when the page stands at the root: `Project ▾ › Root ▾`. Every part but the last is two controls — its name, which
 * goes there, and a chevron to the spaces beside it — and the last opens the space picker at where you are. Every
 * list of spaces is the space picker's (`canvas/SpacePicker.tsx`); the projects menu holds only projects.
 *
 * As the bar narrows the spaces above the last fold into "…" (its menu lists them), and at the narrowest only the
 * last part shows, the project by its chevron alone (`crumbModeFor`) — the root as any other depth. Pure, so the
 * bar (`canvas/PlaceCrumbs.tsx`) and the tests share it.
 */

/** The way from the root space to where the page stands, Root first and where it stands last. */
export interface PlaceCrumbs {
  path: Crumb[]
  /** Several sub-spaces of the last part picked side by side: how many (0 for none). */
  picked: number
  /**
   * A space that is in more than one parent (protocol 2.160.0's `alsoUnder`) is drawn on its HOME path; `via`
   * is the way the person came to it when that was through another parent: the last part then carries a link
   * mark saying so. Null: it was reached on its home path, or the tree says no such thing (before 2.160.0).
   */
  via: Crumb[] | null
}

/**
 * Where the page stands, as parts: Root, and the path of `here` under it. No space, or the whole project
 * (`all`): Root alone. `via` is the parent path the person came through, for a space linked under
 * several (null until the tree says a space has more than one parent).
 */
export function crumbsOf(here: Space | null, all: boolean, via: Crumb[] | null = null): PlaceCrumbs {
  const root: Crumb = { ids: [], name: ROOT_SPACE_NAME }
  if (all || !here) return { path: [root], picked: 0, via: null }
  const path = [root, ...here.path.map((step, index) => ({ ids: here.path.slice(0, index + 1).map((one) => one.id), name: step.name || step.id }))]
  return { path, picked: here.picked.length, via }
}

/**
 * How the parts are drawn at a bar `width`:
 *  - `full`: every part, each name cut with an ellipsis where it must;
 *  - `folded`: the project, "…" for every space above the last, and the last part (also at full width past
 *    `FULL_PARTS`);
 *  - `current`: the project's chevron and the last part; the picker's own breadcrumb goes up.
 */
export type CrumbMode = 'full' | 'folded' | 'current'

/** The widths the bar's parts give way at, the same steps a container's header takes (`modeFor`). */
export const CRUMB_WIDTHS = { full: 640, folded: 360 } as const
/** More parts than this fold the middle at any width: a deep path is read from its two ends. */
export const FULL_PARTS = 4

export function crumbModeFor(width: number, parts: number): CrumbMode {
  if (width < CRUMB_WIDTHS.folded) return 'current'
  if (width < CRUMB_WIDTHS.full || parts > FULL_PARTS) return parts > 1 ? 'folded' : 'full'
  return 'full'
}

/** What each mode draws: the parts shown before the last, in order, and those folded into "…". */
export function laidOut(path: readonly Crumb[], mode: CrumbMode): { before: Crumb[]; folded: Crumb[]; last: Crumb } {
  const last = path[path.length - 1]!
  const above = path.slice(0, -1)
  if (mode === 'current') return { before: [], folded: [...above], last }
  if (mode === 'folded') return { before: [], folded: [...above], last }
  return { before: [...above], folded: [], last }
}

/**
 * Back, Forward and Reload: three buttons while there is room, one "⋯" menu holding them in a narrow bar — under
 * 480, where the bar's other end folds into its own "⋯" too (`host/barFold.ts`): with both ends as buttons a bar at
 * 400, 320 or 280 pixels pushed its last controls out of itself (gh#847). Under 360 only where you are is shown
 * (`CRUMB_WIDTHS`), for the same reason.
 */
export type NavMode = 'buttons' | 'menu'
export const NAV_MENU_UNDER = 480

export function navModeFor(width: number): NavMode {
  return width < NAV_MENU_UNDER ? 'menu' : 'buttons'
}

/** A project read can outlast the switch cap. Avoid showing Root between two views of the same path. */
export function returningCrumbs(current: PlaceCrumbs, pending: HeldSpace | null | undefined, previous?: PlaceCrumbs): PlaceCrumbs {
  const ids = previous?.path.at(-1)?.ids
  if (!previous || !pending || !ids?.length || ids.length !== pending.ids.length) return current
  if (!ids.every((id, i) => id === pending.ids[i])) return current
  return { ...previous, picked: pending.picked.length }
}
