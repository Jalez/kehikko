import { CHECKOUT_DEFAULTS } from 'kehikot-module-protocol'
import type { SpaceNode } from 'kehikot-module-protocol'

import { projectSettingsAt } from './settingsPlaces.ts'
import { keyOf } from './spaces.ts'

/**
 * Finishing a space and caring for the folders Kehikot made (the server's half is
 * `server/projects/checkoutCare.ts`). Pure: the settings and their bounds, the words, which folders to suggest
 * finishing, and the tree with finished spaces folded away.
 *
 * - Finish on a space: its folder and local branch go when safe (the module that keeps worktrees removes
 *   them, protocol 2.127.0 `checkouts.keeper`; this host never deletes), and the space folds under "Finished"
 *   with its conversations. Reopen makes the folder again from its branch, or on a new one from the base when that is gone.
 * - Past `folders` folders of a project, the person is asked before another is made, with suggestions of what
 *   to finish.
 * - After `quietDays` quiet days, one Inbox line asks: keep, finish or remove.
 *
 * All numbers are the person's, for this computer (Project settings › Worktree folders, `CARE_HEADING`).
 */

/** The heading the numbers are under in a project's settings window, and where a message says they are. */
export const CARE_HEADING = 'Worktree folders'

export const CARE_BOUNDS = {
  folders: { min: 1, max: 200, default: CHECKOUT_DEFAULTS.folders },
  quietDays: { min: 1, max: 365, default: CHECKOUT_DEFAULTS.quietDays },
} as const
export type CareCount = keyof typeof CARE_BOUNDS
export type CheckoutCare = Record<CareCount, number>
export const CARE_COUNTS = ['folders', 'quietDays'] as const satisfies readonly CareCount[]
export const CARE_DEFAULT: CheckoutCare = { folders: CARE_BOUNDS.folders.default, quietDays: CARE_BOUNDS.quietDays.default }

/** One number as it is kept: a whole number inside its bounds, else null. */
export function careCountOf(which: CareCount, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  return value >= CARE_BOUNDS[which].min && value <= CARE_BOUNDS[which].max ? value : null
}

/** What the person typed, clamped into its bounds, or null when it is not a number. */
export function careCountFromInput(which: CareCount, text: string): number | null {
  if (text.trim() === '') return null
  const n = Number(text)
  if (!Number.isFinite(n)) return null
  return Math.min(CARE_BOUNDS[which].max, Math.max(CARE_BOUNDS[which].min, Math.round(n)))
}

/** A change the settings route takes: `{ folders?, quietDays? }`, at least one, each in bounds; null for anything else. */
export function careChange(body: unknown): Partial<CheckoutCare> | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const said = Object.entries(body)
  if (!said.length) return null
  const change: Partial<CheckoutCare> = {}
  for (const [which, value] of said) {
    if (which !== 'folders' && which !== 'quietDays') return null
    const count = careCountOf(which, value)
    if (count === null) return null
    change[which] = count
  }
  return change
}

/* ---- which to finish ---- */

/** One folder Kehikot made for a space, as the suggestions read it. */
export interface CareFolder {
  space: string[]
  name: string
  /** What the tracker says of its change. */
  merged: boolean | null
  /** When work last happened in it, ms; 0 when not known. */
  activeAt: number
}

const DAY = 24 * 60 * 60_000

/** How long it has been quiet, in days. */
export const quietDays = (activeAt: number, now: number): number => (activeAt > 0 ? Math.floor(Math.max(0, now - activeAt) / DAY) : 0)

/** What to finish first: merged ones, then the longest quiet. At most `most`. Pure. */
export function toFinish(folders: readonly CareFolder[], most = 3): CareFolder[] {
  return [...folders]
    .sort((a, b) => Number(b.merged === true) - Number(a.merged === true) || a.activeAt - b.activeAt || a.name.localeCompare(b.name))
    .slice(0, most)
}

/** "Login (merged)", "Search (quiet 40 days)". */
export function suggestionSaid(one: CareFolder, now: number): string {
  if (one.merged === true) return `${one.name} (merged)`
  const days = quietDays(one.activeAt, now)
  return days > 0 ? `${one.name} (quiet ${days} day${days === 1 ? '' : 's'})` : one.name
}

const listed = (names: readonly string[]): string => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

export const CARE_SAYS = {
  /** Past the limit: asked before another is made. */
  full: (count: number, limit: number, suggestions: readonly string[]) =>
    `This project has ${count} worktree folders, and you asked to be asked past ${limit}.${suggestions.length ? ` Finishing ${listed(suggestions)} would free ${suggestions.length === 1 ? 'one' : 'some'}.` : ''}`,
  /** The same, where nobody pressed: nothing is made. */
  fullNobody: (count: number, limit: number, suggestions: readonly string[]) => `${CARE_SAYS.full(count, limit, suggestions)} Nothing was made: start it yourself to make another, or change the number in ${projectSettingsAt(CARE_HEADING)}.`,
  /** The same, in the dialog the person presses Start in. */
  fullAsk: (count: number, limit: number, suggestions: readonly string[]) => `${CARE_SAYS.full(count, limit, suggestions)} Start makes one more.`,
  quiet: (name: string, days: number) => `Nothing has happened in ${name}’s worktree for ${days} days. Keep it, finish the space, or remove its folder?`,
  quietDetail: 'Finish folds the space away and removes its folder and local branch when nothing in it would be lost. Remove takes the folder only; its branch stays, and the space makes it again when work starts. Keep asks again after the same quiet time.',
  choices: { keep: 'Keep', finish: 'Finish', remove: 'Remove folder' },
  noKeeper: 'No module that keeps worktrees is running here, so the folder was left where it is.',
  keeperSilent: (name: string) => `${name} did not answer, so the folder was left where it is. Try again in a moment.`,
} as const

/* ---- the tree, with finished spaces folded away ---- */

/** A finished space, as the picker's fold lists it. */
export interface FinishedSpace {
  ids: string[]
  name: string
}

/**
 * The tree less every finished space (and what is under it), and the finished ones, in tree order. A space
 * under a finished one is not listed on its own: it folds with it. Pure.
 */
export function foldFinished(tree: readonly SpaceNode[], finished: ReadonlySet<string>): { open: SpaceNode[]; finished: FinishedSpace[] } {
  const out: FinishedSpace[] = []
  const walk = (nodes: readonly SpaceNode[], above: readonly string[], names: readonly string[]): SpaceNode[] =>
    nodes.flatMap((node) => {
      const ids = [...above, node.id]
      if (finished.has(keyOf(ids))) {
        out.push({ ids, name: [...names, node.name || node.id].join(' › ') })
        return []
      }
      return [{ ...node, children: walk(node.children, ids, [...names, node.name || node.id]) }]
    })
  if (!finished.size) return { open: [...tree], finished: [] }
  return { open: walk(tree, [], []), finished: out }
}
