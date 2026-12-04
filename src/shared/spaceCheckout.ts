import { DAY, HOUR, MINUTE } from './relativeTime.ts'

/**
 * A space's own git worktree: the shapes and the words (the server's half is `server/projects/spaceCheckout.ts`).
 *
 * A space has at most one per repository, made by this host beside the repository when work starts, never
 * before. Nobody who asks for one names its folder or its branch. What state it is in is read from git each
 * time and kept nowhere. Pure.
 */

/** What a worktree of a space starts from: the project's base branch, or the branch of the space above it. */
export const CHECKOUT_FROM = ['base', 'parent'] as const
export type CheckoutFrom = (typeof CHECKOUT_FROM)[number]

/** A commit a worktree starts from, and what is known of how old that is. */
export interface CheckoutBase {
  branch: string
  /** `origin`: the branch as origin last said it. `here`: this computer's own branch; the repository has no origin that names one. */
  of: 'origin' | 'here' | 'parent' | 'stacked'
  commit: string
  /** When the repository last fetched, where that is known. Nothing is fetched for it. */
  fetchedAt: number | null
}

/** The branch of the nearest space above that has one with commits the base branch has not. Offered, never taken by itself. */
export interface CheckoutOffer {
  space: string[]
  branch: string
  /** How many commits it has that the base branch has not. */
  ahead: number
}

/**
 * How a space's worktree stands, as git says it now.
 *
 *  - `ready`: its folder is on its branch, and it and the repository point at each other.
 *  - `unfinished`: making it was stopped part way; asking for it again finishes it.
 *  - `moved`: the project or the folder was moved, and the link between them can be put right; asking for it does.
 *  - `gone`: its folder is not there.
 *  - `other`: its folder is there and is not what was made (`why`). Nothing is done in it.
 */
export type CheckoutState = 'ready' | 'unfinished' | 'moved' | 'gone' | 'other'

export interface SpaceCheckout {
  space: string[]
  /** `.` for the repository the project's folder is, else the name of its folder in the project. */
  repository: string
  /** Its real path. */
  folder: string
  branch: string
  state: CheckoutState
  /** In words, when the state is not `ready`. */
  why: string
  /** Files changed or new there and not committed, whoever made them; null when that was not asked or not answered. Never cleaned. */
  changed: number | null
  /** What else is so of it, a sentence each. */
  notes: string[]
}

export type CheckoutOutcome =
  /** `made`: it was not there and is now. `kept`: it was there already, and is as it was left. */
  | { outcome: 'made' | 'kept'; checkout: SpaceCheckout; base: CheckoutBase | null }
  | { outcome: 'declined'; why: string }

/** What there is, and what would be made: nothing is, by asking. */
export type CheckoutFound =
  | { outcome: 'found'; checkout: SpaceCheckout }
  | { outcome: 'none'; repository: string; folder: string; branch: string; base: CheckoutBase; offer: CheckoutOffer | null; notes: string[] }
  | { outcome: 'declined'; why: string }

/** The reason git keeps while the files are still being put in (`git worktree lock`): how an unfinished one is known. */
export const MAKING = 'Kehikot is still putting the files here'

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** How long ago, in the one unit that says it. */
export function ago(at: number, now: number): string {
  const ms = Math.max(0, now - at)
  if (ms < MINUTE) return 'less than a minute ago'
  if (ms < HOUR) return `${count(Math.floor(ms / MINUTE), 'minute')} ago`
  if (ms < DAY) return `${count(Math.floor(ms / HOUR), 'hour')} ago`
  return `${count(Math.floor(ms / DAY), 'day')} ago`
}

/** What it starts from, and how old that is. */
export function baseSaid(base: CheckoutBase, now: number): string {
  const at = `${base.branch} (${base.commit.slice(0, 7)})`
  if (base.of === 'parent') return `It starts from ${at}, the branch of the space above.`
  if (base.of === 'stacked') return `It starts from ${at}, the unmerged branch of the step that blocks it (stacked). Kehikot never rebases it.`
  if (base.of === 'here') return `It starts from ${at} as it is on this computer: origin names no base branch.`
  return `It starts from ${at} as last fetched${base.fetchedAt === null ? '; when that was is not known' : `, ${ago(base.fetchedAt, now)}`}. Nothing was fetched for it.`
}

export const CHECKOUT_SAYS = {
  noProject: 'That project’s folder is not there, so nothing was made.',
  unknown: 'Kehikot has not met this project in its folder yet, so it keeps nothing for its spaces.',
  noSpace: 'There is no such space in this project.',
  noRepository: 'This project has no git repository of its own in its folder, so its spaces have no worktree.',
  noGit: 'git is not installed here, so no worktree can be made.',
  noCommit: 'This repository has no commits yet, so there is nothing to start a worktree from.',
  noParent: 'No space above this one has a branch with commits the base branch has not, so there is none to start from.',
  busy: 'Another Kehikot is making a worktree of this repository. Try again in a moment.',
  stillMaking: 'git is still putting the files in its folder. Try again in a moment.',
  lfs: 'Files kept with Git LFS are pointers there: run git lfs pull in it to have them.',
  shallow: 'The repository is a shallow clone, so its history is cut short there too.',
  sparse: 'It has only the part of the files the repository’s sparse checkout names.',
  volume: 'It is on another disk than the repository: take that disk away and git finds it missing.',
  synced: 'It is in a folder that is synced to the cloud, which copies every file of it and can disturb git.',
} as const
