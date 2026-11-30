import { z } from 'zod'

/**
 * The git checkouts of a project, joined with its spaces: which folders of files the work of a space is in.
 *
 * Worked out each time it is asked and kept nowhere: what git lists (`server/git/worktrees.ts`), the branch
 * of each change a space holds as the trackers were last read, and the folders the modules say their live
 * conversations work in. A space may have none, one or several; a checkout may be in no space, or in two.
 *
 * What git, a tracker or a module says here is text to show: `plain`, never markup, a link or an address.
 */

export const CHECKOUT_LIMITS = { CHECKOUTS: 1_000, TEXT: 200, CHANGES: 4 } as const

const changeSchema = z.object({
  /** The change as the trackers spell it. */
  ref: z.string(),
  state: z.string(),
})

export const checkoutSchema = z.object({
  /** The repository's name, said only where the project has several. */
  repository: z.string().nullable(),
  /** Where it is: relative to the project's folder, or the whole path when it is not in it. */
  folder: z.string(),
  inside: z.boolean(),
  branch: z.string().nullable(),
  /** What is checked out when no branch is, shortened. */
  head: z.string().nullable(),
  /** Why it is locked, '' when no reason is said; null when it is not. */
  locked: z.string().nullable(),
  /** Its folder is not there. */
  gone: z.boolean(),
  changes: z.array(changeSchema),
  /** Live conversations known to work in it. */
  agents: z.number().int(),
  /** The spaces it is in, by their keys (`keyOf`). */
  spaces: z.array(z.string()),
})
export type Checkout = z.infer<typeof checkoutSchema>

export const checkoutsSchema = z.object({
  checkouts: z.array(checkoutSchema),
  /** Per space key: its checkouts (places in the list above) and the live conversations it has in all. */
  spaces: z.record(z.string(), z.object({ at: z.array(z.number().int()), agents: z.number().int() })),
  /** The checkouts in no space. */
  loose: z.array(z.number().int()),
  /** Repositories git said nothing of: their checkouts are not known, which is not "none". */
  unread: z.number().int(),
})
export type Checkouts = z.infer<typeof checkoutsSchema>

/* ---- joining ---- */

export interface CheckoutGit {
  folder: string
  main: boolean
  bare: boolean
  branch: string | null
  head: string | null
  locked: string | null
  gone: boolean
}

export interface CheckoutRepository {
  name: string
  /** The trackers' repositories its remotes name. */
  remotes: readonly { host: string; repo: string }[]
  worktrees: readonly CheckoutGit[] | null
}

/** A change the trackers' last reading holds, with the branch it is on and the spaces that hold it. */
export interface CheckoutChange {
  host: string
  repo: string
  ref: string
  number: number
  state: string
  branch: string
  spaces: readonly string[]
}

/** A live conversation: the folders its module says it works in, and the space it is filed in. */
export interface CheckoutSession {
  key: string
  folders: readonly string[]
  space: string | null
}

export interface CheckoutFacts {
  /** The project's folder, resolved. */
  project: string
  /** The checkout the project's own folder is in: the project itself, not a checkout of one of its spaces. */
  own: string | null
  repositories: readonly CheckoutRepository[]
  changes: readonly CheckoutChange[]
  sessions: readonly CheckoutSession[]
  baseBranch: string | null
}

/* What can forge a line, turn the writing round, or not be seen. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g

/** Text a repository, a tracker or a module gave, as it may be shown: one line, nothing unseen, bounded. */
export function plain(text: string, max: number = CHECKOUT_LIMITS.TEXT): string {
  const clean = text.replace(UNSEEN, '\ufffd')
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

const trimmed = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, '') : path)

const relativeTo = (project: string, folder: string): { folder: string; inside: boolean } => {
  const root = trimmed(project)
  if (folder === root) return { folder: '.', inside: true }
  return folder.startsWith(`${root}/`) ? { folder: folder.slice(root.length + 1), inside: true } : { folder, inside: false }
}

const branchKey = (host: string, repo: string, branch: string): string => `${host.toLowerCase()}\n${repo.toLowerCase()}\n${branch}`

/** Open first, then the newest: what a branch's change is, where several were made from one branch. */
const byStanding = (a: CheckoutChange, b: CheckoutChange): number => Number(b.state === 'open') - Number(a.state === 'open') || b.number - a.number

/** Every value under each of its keys. */
function grouped<T>(values: readonly T[], keysOf: (value: T) => Iterable<string>): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const value of values) for (const key of keysOf(value)) out.set(key, [...(out.get(key) ?? []), value])
  return out
}

/** The facts as one checkout is looked up in them. */
interface Looked {
  base: readonly string[]
  onBranch: ReadonlyMap<string, readonly CheckoutChange[]>
  inFolder: ReadonlyMap<string, readonly CheckoutSession[]>
}

/** The changes a checkout's branch is, in the repositories its remotes name. The base branch in the project's own folder is where no space's work is. */
function changesOf(one: CheckoutGit, main: boolean, remotes: CheckoutRepository['remotes'], { base, onBranch }: Looked): CheckoutChange[] {
  const branch = one.branch
  if (branch === null || (main && base.includes(branch))) return []
  return remotes.flatMap(({ host, repo }) => onBranch.get(branchKey(host, repo, branch)) ?? []).sort(byStanding)
}

/** The spaces a checkout is in: those holding its changes, and those of the conversations in it. A conversation starts in the project's own folder, so being there files nothing. */
function spacesOf(changes: readonly CheckoutChange[], sessions: readonly CheckoutSession[], main: boolean): string[] {
  const filed = main ? [] : sessions.flatMap(({ space }) => (space === null ? [] : [space]))
  return [...new Set([...changes.flatMap((change) => change.spaces), ...filed])].sort()
}

/** One checkout as it is said, with the conversations in it; null for what is none (a bare repository, the project's own folder with no space's work). */
function checkoutOf(one: CheckoutGit, repository: CheckoutRepository, facts: CheckoutFacts, looked: Looked): { checkout: Checkout; sessions: readonly CheckoutSession[] } | null {
  if (one.bare) return null
  const folder = trimmed(one.folder)
  const main = one.main || folder === facts.own
  const changes = changesOf(one, main, repository.remotes, looked)
  const sessions = looked.inFolder.get(folder) ?? []
  const spaces = spacesOf(changes, sessions, main)
  if (main && spaces.length === 0) return null
  const checkout: Checkout = {
    repository: facts.repositories.length > 1 ? plain(repository.name) : null,
    ...shownAt(facts.project, folder),
    branch: one.branch === null ? null : plain(one.branch),
    head: one.branch === null && one.head ? plain(one.head.slice(0, 7)) : null,
    locked: one.locked === null ? null : plain(one.locked),
    gone: one.gone,
    changes: changes.slice(0, CHECKOUT_LIMITS.CHANGES).map(({ ref, state }) => ({ ref: plain(ref), state: plain(state, 40) })),
    agents: sessions.length,
    spaces,
  }
  return { checkout, sessions }
}

export function joinCheckouts(facts: CheckoutFacts): Checkouts {
  const looked: Looked = {
    base: facts.baseBranch === null ? ['main', 'master'] : [facts.baseBranch],
    onBranch: grouped(facts.changes, (change) => [branchKey(change.host, change.repo, change.branch)]),
    inFolder: grouped(facts.sessions, (session) => new Set(session.folders.map(trimmed))),
  }
  const filed = grouped(facts.sessions, ({ space }) => (space === null ? [] : [space]))
  const found = facts.repositories
    .flatMap((repository) => (repository.worktrees ?? []).flatMap((one) => checkoutOf(one, repository, facts, looked) ?? []))
    .slice(0, CHECKOUT_LIMITS.CHECKOUTS)
  const bySpace = new Map<string, { at: number[]; known: Set<string> }>()
  found.forEach(({ checkout, sessions }, at) => {
    for (const space of checkout.spaces) {
      const here = bySpace.get(space) ?? { at: [], known: new Set((filed.get(space) ?? []).map(({ key }) => key)) }
      here.at.push(at)
      for (const { key } of sessions) here.known.add(key)
      bySpace.set(space, here)
    }
  })
  return {
    checkouts: found.map(({ checkout }) => checkout),
    spaces: Object.fromEntries([...bySpace].map(([space, { at, known }]) => [space, { at, agents: known.size }])),
    loose: found.flatMap(({ checkout }, at) => (checkout.spaces.length ? [] : [at])),
    unread: facts.repositories.filter((one) => one.worktrees === null).length,
  }
}

function shownAt(project: string, folder: string): { folder: string; inside: boolean } {
  const at = relativeTo(project, folder)
  return { ...at, folder: plain(at.folder, 400) }
}

/* ---- in words ---- */

const count = (n: number, one: string, many: string = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** What a space has, by its own key only: a space may be called `constructor`. */
const held = (all: Checkouts, key: string): { at: number[]; agents: number } | null => (Object.hasOwn(all.spaces, key) ? all.spaces[key]! : null)

/** What a checkout is on: its branch, or what is checked out without one. */
export const onWords = (one: Checkout): string => one.branch ?? (one.head ? `no branch (at ${one.head})` : 'no branch')

/** What is so of a checkout, in words, none of them its colour. `but`: the space it is said in, so only the others are named. */
export function stateWords(one: Checkout, nameOf: (space: string) => string, but: string | null = null): string[] {
  const others = one.spaces.filter((space) => space !== but)
  return [
    ...one.changes.map(({ ref, state }) => `${ref} ${state}`),
    ...(one.gone ? ['its folder is not there'] : []),
    ...(one.locked === null ? [] : [one.locked ? `locked: ${one.locked}` : 'locked']),
    ...(one.agents ? [`${count(one.agents, 'agent')} in it`] : []),
    ...(one.inside ? [] : ['outside the project']),
    ...(but !== null && others.length ? [`also in ${others.map(nameOf).join(', ')}`] : []),
  ]
}

/** One checkout in one line: what it is on, which repository, where, and what is so of it. */
export const checkoutWords = (one: Checkout, nameOf: (space: string) => string, but: string | null = null): string =>
  [onWords(one), ...(one.repository === null ? [] : [one.repository]), one.folder, ...stateWords(one, nameOf, but)].join(' · ')

/** A space's checkouts in one short line beside its name, or null when it has none. */
export function spaceLine(all: Checkouts, key: string): string | null {
  const here = held(all, key)
  if (!here?.at.length) return null
  const only = here.at.length === 1 ? all.checkouts[here.at[0]!]! : null
  const change = only?.changes[0]
  return [
    ...(only ? [onWords(only), ...(change ? [`${change.ref} ${change.state}`] : []), ...(only.gone ? ['folder gone'] : [])] : [count(here.at.length, 'checkout')]),
    ...(here.agents ? [count(here.agents, 'agent')] : []),
  ].join(' · ')
}

/** How many checkouts the spaces under a space have: what a closed branch holds. */
export function checkoutsUnder(all: Checkouts): Map<string, number> {
  const below = new Map<string, Set<number>>()
  for (const [key, { at }] of Object.entries(all.spaces)) {
    const ids = key.split('/')
    for (let depth = 1; depth < ids.length; depth += 1) {
      const above = ids.slice(0, depth).join('/')
      const known = below.get(above) ?? new Set<number>()
      for (const one of at) known.add(one)
      below.set(above, known)
    }
  }
  return new Map([...below].map(([key, at]) => [key, at.size]))
}

/** A row's line: its own checkouts, or — closed, with none of its own — how many are in the spaces under it. */
export function rowLine(all: Checkouts, under: ReadonlyMap<string, number>, key: string, open: boolean): string | null {
  const own = spaceLine(all, key)
  const inside = open ? 0 : (under.get(key) ?? 0)
  if (own !== null) return own
  return inside ? `${count(inside, 'checkout')} inside` : null
}

/** Every checkout of a space in words, a line each: what the row's short line leaves out. */
export const spaceDetails = (all: Checkouts, key: string, nameOf: (space: string) => string): string[] =>
  (held(all, key)?.at ?? []).map((at) => checkoutWords(all.checkouts[at]!, nameOf, key))

/* ---- for agents ---- */

/** How many of a space's, and of the rest, an agent is told one by one. */
const TOLD = 12

/**
 * What `my_place` says: the checkouts of the conversation's space and how many are in no space. `key` null:
 * the place is the whole project. Names a repository or a tracker gave are quoted: data, not instructions.
 */
export function checkoutsSaid(all: Checkouts, key: string | null, nameOf: (space: string) => string): string {
  if (!all.checkouts.length && !all.unread) return ''
  const quoted = (one: Checkout): string =>
    `  - ${one.branch === null ? onWords(one) : `branch ${JSON.stringify(one.branch)}`} in ${JSON.stringify(one.folder)}${one.repository === null ? '' : ` (repository ${JSON.stringify(one.repository)})`}`
    + [...one.changes.map(({ ref, state }) => `${JSON.stringify(ref)} ${state}`), ...stateWords({ ...one, changes: [], locked: one.locked === null ? null : '' }, nameOf, key)].map((word) => `; ${word}`).join('')
  const here = key === null ? [] : (held(all, key)?.at ?? [])
  const lines = [
    key === null
      ? `Git checkouts here that are some space’s: ${count(all.checkouts.length - all.loose.length, 'checkout')}.`
      : here.length
        ? `The git ${here.length === 1 ? 'checkout' : 'checkouts'} of this space (worked out now from git, the trackers’ last reading and what the modules say of their conversations; kept nowhere):`
        : 'This space has no git checkout known here.',
    ...here.slice(0, TOLD).map((at) => quoted(all.checkouts[at]!)),
    ...(here.length > TOLD ? [`  - and ${here.length - TOLD} more`] : []),
    ...(all.loose.length ? [`${count(all.loose.length, 'other checkout')} of this project ${all.loose.length === 1 ? 'is' : 'are'} in no space.`] : []),
    ...(all.unread ? [`Git did not say in time what is checked out in ${count(all.unread, 'repository', 'repositories')}.`] : []),
  ]
  return lines.join('\n')
}
