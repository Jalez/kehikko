import type { Space, SpaceNode } from 'kehikot-module-protocol'

import { keyOf, levelRows, ROOT_SPACE_NAME, type Crumb } from '../shared/spaces.ts'

/**
 * The breadcrumbs in the bar: `Project › Space › Sub-space › Where you are`, every part a place to go.
 *
 * One rule at every depth. The project is the root space (`ids` empty), the first part, called by the project's
 * name; every part but the last is two controls — its name, which goes there, and a chevron listing what is
 * beside it — and the last is one control listing what is beside it and what is inside it. The root is no
 * exception: what is beside the project is the other projects, and what is inside it is its top-level spaces,
 * exactly as for any space. What is beside and inside a space comes from the one tree walk (`levelRows`).
 *
 * As the bar narrows the middle folds into "…" (its menu lists what it holds), and at the narrowest only the
 * last part shows, its menu holding the whole way there on top (`crumbModeFor`). Pure, so the bar
 * (`canvas/PlaceCrumbs.tsx`) and the tests share it.
 */

/** The way from the project to where the page stands, the project first and where it stands last. */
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
 * Where the page stands, as parts: the project, and the path of `here` under it. No space, or the whole project
 * (`all`): the project alone. `via` is the parent path the person came through, for a space linked under
 * several (null until the tree says a space has more than one parent).
 */
export function crumbsOf(project: { name: string } | null, here: Space | null, all: boolean, via: Crumb[] | null = null): PlaceCrumbs {
  const root: Crumb = { ids: [], name: project?.name ?? ROOT_SPACE_NAME }
  if (all || !here) return { path: [root], picked: 0, via: null }
  const path = [root, ...here.path.map((step, index) => ({ ids: here.path.slice(0, index + 1).map((one) => one.id), name: step.name || step.id }))]
  return { path, picked: here.picked.length, via }
}

/** The spaces beside one (its siblings, itself left out). The root's are the other projects: not in the tree. */
export function besideOf(tree: readonly SpaceNode[], ids: readonly string[]): Crumb[] {
  if (!ids.length) return []
  const self = keyOf(ids)
  return levelRows(tree, ids.slice(0, -1))
    .filter((row) => keyOf(row.ids) !== self)
    .map((row) => ({ ids: row.ids, name: row.name || row.ids[row.ids.length - 1]! }))
}

/** The spaces inside one (its children); the root's are the project's top-level spaces. */
export function insideOf(tree: readonly SpaceNode[], ids: readonly string[]): Crumb[] {
  return levelRows(tree, ids).map((row) => ({ ids: row.ids, name: row.name || row.ids[row.ids.length - 1]! }))
}

/**
 * How the parts are drawn at a bar `width`:
 *  - `full`: every part, each name cut with an ellipsis where it must;
 *  - `folded`: the project, "…" for the middle, and the last part (also at full width past `FULL_PARTS`);
 *  - `current`: only the last part, its menu holding the whole way there.
 */
export type CrumbMode = 'full' | 'folded' | 'current'

/** The widths the bar's parts give way at, the same steps a container's header takes (`modeFor`). */
export const CRUMB_WIDTHS = { full: 640, folded: 300 } as const
/** More parts than this fold the middle at any width: a deep path is read from its two ends. */
export const FULL_PARTS = 4

export function crumbModeFor(width: number, parts: number): CrumbMode {
  if (width < CRUMB_WIDTHS.folded) return 'current'
  if (width < CRUMB_WIDTHS.full || parts > FULL_PARTS) return parts > 2 ? 'folded' : 'full'
  return 'full'
}

/** What each mode draws: the parts shown before the last, in order, and those folded into "…". */
export function laidOut(path: readonly Crumb[], mode: CrumbMode): { before: Crumb[]; folded: Crumb[]; last: Crumb } {
  const last = path[path.length - 1]!
  const above = path.slice(0, -1)
  if (mode === 'current') return { before: [], folded: [...above], last }
  if (mode === 'folded') return { before: above.slice(0, 1), folded: above.slice(1), last }
  return { before: [...above], folded: [], last }
}

/** Back, Forward and Reload: three buttons while there is room, one "⋯" menu holding them at the narrowest. */
export type NavMode = 'buttons' | 'menu'
export const NAV_MENU_UNDER = 220

export function navModeFor(width: number): NavMode {
  return width < NAV_MENU_UNDER ? 'menu' : 'buttons'
}
