import { inSubtree } from 'kehikot-module-protocol'
import { z } from 'zod'

/**
 * The git checkouts of a project, joined with its spaces. A space IS its worktree: it shows the one this host
 * made for it (`server/projects/spaceCheckout.ts`), at most one for each repository, and no other. Every other
 * linked checkout is among the rest ("Other checkouts"), said to be about the spaces it seems to be the work
 * of. The project's own folder is neither.
 *
 * Worked out each time it is asked and kept nowhere but whose the host made each for: what git lists
 * (`server/git/worktrees.ts`), the branch of each change a space holds as the trackers were last read, and the
 * folders the modules say their live conversations work in.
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
  /** The space it is, by its key (`keyOf`); null: none of them, so one of the rest. */
  space: z.string().nullable(),
  /** The branch it was made on, when that is not the one checked out. */
  madeOn: z.string().nullable(),
  /** The other spaces that hold its changes or whose conversations work in it, by their keys. */
  about: z.array(z.string()),
})
export type Checkout = z.infer<typeof checkoutSchema>

export const checkoutsSchema = z.object({
  checkouts: z.array(checkoutSchema),
  /** Per space key: its own checkouts, one to a repository (places in the list above), and the live conversations it has in all. */
  spaces: z.record(z.string(), z.object({ at: z.array(z.number().int()), agents: z.number().int() })),
  /** The checkouts that are no space's own. */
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

/** A worktree this host made for a space. */
export interface CheckoutOwned {
  space: string
  /** The repository's key (`CheckoutRepository.key`). */
  repository: string
  folder: string
  branch: string
}

export interface CheckoutRepository {
  name: string
  /** As a space's worktree names it; null for one no space's worktree is made of. */
  key: string | null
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
  owned: readonly CheckoutOwned[]
  changes: readonly CheckoutChange[]
  sessions: readonly CheckoutSession[]
  /** The modules did not say (in time, or at all) which conversations work where: `sessions` is not "none". */
  sessionsUnread?: true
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
  onBranch: ReadonlyMap<string, readonly CheckoutChange[]>
  inFolder: ReadonlyMap<string, readonly CheckoutSession[]>
}

/** The changes a checkout's branch is, in the repositories its remotes name. */
function changesOf({ branch }: CheckoutGit, remotes: CheckoutRepository['remotes'], { onBranch }: Looked): CheckoutChange[] {
  if (branch === null) return []
  return remotes.flatMap(({ host, repo }) => onBranch.get(branchKey(host, repo, branch)) ?? []).sort(byStanding)
}

/** The spaces a checkout seems to be about: those holding its changes, and those of the conversations in it. */
function aboutOf(changes: readonly CheckoutChange[], sessions: readonly CheckoutSession[]): string[] {
  return [...new Set([...changes.flatMap((change) => change.spaces), ...sessions.flatMap(({ space }) => (space === null ? [] : [space]))])].sort()
}

/** A repository's checkouts: what git lists, and one this host made that git lists no more, whose folder is then not there. */
function listedOf(repository: CheckoutRepository, owned: readonly CheckoutOwned[]): CheckoutGit[] {
  const listed = repository.worktrees
  if (listed === null) return []
  const lost = owned.filter((own) => own.repository === repository.key && !listed.some((one) => trimmed(one.folder) === own.folder))
  return [...listed, ...lost.map(({ folder, branch }) => ({ folder, branch, main: false, bare: false, head: null, locked: null, gone: true }))]
}

/** One checkout as it is said, with the conversations in it; null for what is none (a bare repository, the project's own folder). */
function checkoutOf(one: CheckoutGit, repository: CheckoutRepository, facts: CheckoutFacts, looked: Looked): { checkout: Checkout; sessions: readonly CheckoutSession[] } | null {
  const folder = trimmed(one.folder)
  if (one.bare || one.main || folder === facts.own) return null
  const own = facts.owned.find((row) => row.repository === repository.key && row.folder === folder)
  const changes = changesOf(one, repository.remotes, looked)
  const sessions = looked.inFolder.get(folder) ?? []
  const checkout: Checkout = {
    repository: facts.repositories.length > 1 ? plain(repository.name) : null,
    ...shownAt(facts.project, folder),
    branch: one.branch === null ? null : plain(one.branch),
    head: one.branch === null && one.head ? plain(one.head.slice(0, 7)) : null,
    locked: one.locked === null ? null : plain(one.locked),
    gone: one.gone,
    changes: changes.slice(0, CHECKOUT_LIMITS.CHANGES).map(({ ref, state }) => ({ ref: plain(ref), state: plain(state, 40) })),
    agents: sessions.length,
    space: own?.space ?? null,
    madeOn: own && own.branch !== one.branch ? plain(own.branch) : null,
    about: aboutOf(changes, sessions).filter((space) => space !== own?.space),
  }
  return { checkout, sessions }
}

/** One checkout as joining found it: how it is said, what git said of it as it is, its repository's main checkout, and the conversations in it. */
export interface Joined {
  checkout: Checkout
  git: CheckoutGit
  /** The folder of its repository's main checkout; null when git listed none. */
  main: string | null
  sessions: readonly CheckoutSession[]
  /** Its repository's place in the facts' list. */
  repository: number
}

/** Every checkout of the facts, joined: what `joinCheckouts` says, and what finishing a space acts on (`spaceWorktrees`). */
export function joinedOf(facts: CheckoutFacts): Joined[] {
  const looked: Looked = {
    onBranch: grouped(facts.changes, (change) => [branchKey(change.host, change.repo, change.branch)]),
    inFolder: grouped(facts.sessions, (session) => new Set(session.folders.map(trimmed))),
  }
  return facts.repositories
    .flatMap((repository, at) => {
      const main = repository.worktrees?.find((one) => one.main && !one.bare)?.folder ?? null
      return listedOf(repository, facts.owned).flatMap((one) => {
        const joined = checkoutOf(one, repository, facts, looked)
        return joined ? [{ ...joined, git: one, main: main === null ? null : trimmed(main), repository: at }] : []
      })
    })
    .slice(0, CHECKOUT_LIMITS.CHECKOUTS)
}

/** A worktree a space's finish has to see gone (`server/projects/finishWorktrees.ts`). */
export interface SpaceWorktree {
  folder: string
  branch: string | null
  main: string | null
  locked: string | null
  gone: boolean
  /** Another checkout is on its branch, so the branch is not deleted with it. */
  branchShared: boolean
  /** A live conversation outside the space (or filed in none) works in it. */
  othersInside: boolean
}

/**
 * The worktrees of a space and every space under it, at any depth (`inSubtree`, the one rule): the one this host made
 * for it, one holding a change the space holds, and one a live conversation filed in it works in.
 */
export function spaceWorktrees(facts: CheckoutFacts, space: readonly string[]): SpaceWorktree[] {
  const all = joinedOf(facts)
  const inside = (key: string | null): boolean => key !== null && inSubtree(space, key.split('/'))
  const onBranch = grouped(
    facts.repositories.flatMap((repository, at) => (repository.worktrees ?? []).flatMap((one) => (one.branch === null ? [] : [{ key: `${at}\n${one.branch}`, folder: trimmed(one.folder) }]))),
    ({ key }) => [key],
  )
  return all.flatMap(({ checkout, git, main, sessions, repository }) => {
    if (!(inside(checkout.space) || checkout.about.some(inside))) return []
    const folder = trimmed(git.folder)
    const shared = git.branch !== null && (onBranch.get(`${repository}\n${git.branch}`) ?? []).some((one) => one.folder !== folder)
    return [{ folder, branch: git.branch, main, locked: git.locked, gone: git.gone, branchShared: shared, othersInside: sessions.some((one) => !inside(one.space)) }]
  })
}

/** Descendants of a finished space are folded with it. */
export function underFinished(space: string, finished: ReadonlySet<string>): boolean {
  const ids = space.split('/')
  return ids.some((_id, at) => finished.has(ids.slice(0, at + 1).join('/')))
}

/** Finished-space cleanup acts only on folders and branches the host made for those spaces. */
export function finishedWorktrees(facts: CheckoutFacts, finished: ReadonlySet<string>): SpaceWorktree[] {
  if (facts.sessionsUnread) return []
  return joinedOf(facts).flatMap(({ checkout, git, main, sessions, repository }) => {
    if (git.gone || git.branch === null || checkout.madeOn !== null || checkout.space === null || !underFinished(checkout.space, finished)) return []
    if (checkout.changes.some(change => change.state === 'open')) return []
    const folder = trimmed(git.folder)
    const branchShared = facts.repositories[repository]?.worktrees?.some(one => trimmed(one.folder) !== folder && one.branch === git.branch) ?? false
    return [{ folder, branch: git.branch, main, locked: git.locked, gone: false, branchShared, othersInside: sessions.length > 0 }]
  })
}

/**
 * The space-owned worktrees whose work is merged, to be removed after a grace period on tracker readings, with no press
 * (`CheckoutCareDesk.clearMerged`): every change on its branch is merged or closed, at least one merged, and NO live
 * conversation works in it, whatever space it is filed in. `clearWorktrees` still judges each one from git (clean,
 * and at a commit of the merged pull request: a branch's name is used again) and keeps any that is not.
 */
export function mergedWorktrees(facts: CheckoutFacts): SpaceWorktree[] {
  if (facts.sessionsUnread) return []
  const onBranch = grouped(
    facts.repositories.flatMap((repository, at) => (repository.worktrees ?? []).flatMap((one) => (one.branch === null ? [] : [{ key: `${at}\n${one.branch}`, folder: trimmed(one.folder) }]))),
    ({ key }) => [key],
  )
  return joinedOf(facts).flatMap(({ checkout, git, main, sessions, repository }) => {
    if (git.gone || git.branch === null || sessions.length || checkout.space === null) return []
    const states = checkout.changes.map((change) => change.state)
    if (!states.includes('merged') || states.some((state) => state !== 'merged' && state !== 'closed')) return []
    const folder = trimmed(git.folder)
    const shared = (onBranch.get(`${repository}\n${git.branch}`) ?? []).some((one) => one.folder !== folder)
    return [{ folder, branch: git.branch, main, locked: git.locked, gone: false, branchShared: shared, othersInside: false }]
  })
}

export function joinCheckouts(facts: CheckoutFacts): Checkouts {
  const filed = grouped(facts.sessions, ({ space }) => (space === null ? [] : [space]))
  const found = joinedOf(facts)
  const bySpace = new Map<string, { at: number[]; known: Set<string> }>()
  found.forEach(({ checkout, sessions }, at) => {
    const space = checkout.space
    if (space === null) return
    const here = bySpace.get(space) ?? { at: [], known: new Set((filed.get(space) ?? []).map(({ key }) => key)) }
    here.at.push(at)
    for (const { key } of sessions) here.known.add(key)
    bySpace.set(space, here)
  })
  return {
    checkouts: found.map(({ checkout }) => checkout),
    spaces: Object.fromEntries([...bySpace].map(([space, { at, known }]) => [space, { at, agents: known.size }])),
    loose: found.flatMap(({ checkout }, at) => (checkout.space === null ? [at] : [])),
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

/** What is so of a checkout, in words, none of them its colour. A space's own is beside the project, as every one of them is: that is said of the others. */
export function stateWords(one: Checkout, nameOf: (space: string) => string): string[] {
  return [
    ...one.changes.map(({ ref, state }) => `${ref} ${state}`),
    ...(one.gone ? ['its folder is not there'] : []),
    ...(one.madeOn === null ? [] : [`not on its branch ${one.madeOn}`]),
    ...(one.locked === null ? [] : [one.locked ? `locked: ${one.locked}` : 'locked']),
    ...(one.agents ? [`${count(one.agents, 'agent')} in it`] : []),
    ...(one.inside || one.space !== null ? [] : ['outside the project']),
    ...(one.about.length ? [`${one.space === null ? 'about' : 'also about'} ${one.about.map(nameOf).join(', ')}`] : []),
  ]
}

/** One checkout in one line: what it is on, which repository, where, and what is so of it. */
export const checkoutWords = (one: Checkout, nameOf: (space: string) => string): string =>
  [onWords(one), ...(one.repository === null ? [] : [one.repository]), one.folder, ...stateWords(one, nameOf)].join(' · ')

/** A space's checkouts in one short line beside its name, or null when it has none. */
export function spaceLine(all: Checkouts, key: string): string | null {
  const here = held(all, key)
  if (!here?.at.length) return null
  const only = here.at.length === 1 ? all.checkouts[here.at[0]!]! : null
  const change = only?.changes[0]
  return [
    ...(only ? [onWords(only), ...(change ? [`${change.ref} ${change.state}`] : []), ...(only.gone ? ['folder gone'] : []), ...(only.madeOn === null ? [] : ['not its branch'])] : [count(here.at.length, 'checkout')]),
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
  (held(all, key)?.at ?? []).map((at) => checkoutWords(all.checkouts[at]!, nameOf))

/* ---- for agents ---- */

/** How many of a space's, and of the rest, an agent is told one by one. */
const TOLD = 12

/**
 * What `my_place` says: the conversation's space's own checkout, the other ones that seem to be its work, and
 * how many others there are. `key` null: the place is the whole project. Names a repository or a tracker gave
 * are quoted: data, not instructions.
 */
export function checkoutsSaid(all: Checkouts, key: string | null, nameOf: (space: string) => string): string {
  if (!all.checkouts.length && !all.unread) return ''
  const quoted = (one: Checkout): string =>
    `  - ${one.branch === null ? onWords(one) : `branch ${JSON.stringify(one.branch)}`} in ${JSON.stringify(one.folder)}${one.repository === null ? '' : ` (repository ${JSON.stringify(one.repository)})`}`
    + [...one.changes.map(({ ref, state }) => `${JSON.stringify(ref)} ${state}`), ...stateWords({ ...one, changes: [], locked: one.locked === null ? null : '', madeOn: one.madeOn === null ? null : JSON.stringify(one.madeOn) }, nameOf)].map((word) => `; ${word}`).join('')
  const list = (at: readonly number[]): string[] => [...at.slice(0, TOLD).map((one) => quoted(all.checkouts[one]!)), ...(at.length > TOLD ? [`  - and ${at.length - TOLD} more`] : [])]
  const here = key === null ? [] : (held(all, key)?.at ?? [])
  const about = key === null ? [] : all.loose.filter((at) => all.checkouts[at]!.about.includes(key))
  const rest = all.loose.length - about.length
  const lines = [
    key === null
      ? `Git checkouts here that are a space’s own: ${count(all.checkouts.length - all.loose.length, 'checkout')}.`
      : here.length
        ? `This space’s own git ${here.length === 1 ? 'checkout' : 'checkouts'}, as it is now:`
        : 'This space has no git checkout of its own.',
    ...list(here),
    ...(about.length ? ['Other checkouts that seem to be work of this space (worked out now from git, the trackers’ last reading and what the modules say of their conversations):', ...list(about)] : []),
    ...(rest ? [`${count(rest, 'other checkout')} of this project ${rest === 1 ? 'is' : 'are'} no space’s own.`] : []),
    ...(all.unread ? [`Git did not say in time what is checked out in ${count(all.unread, 'repository', 'repositories')}.`] : []),
  ]
  return lines.join('\n')
}

/**
 * 2.166.0. The branch a space works on (`context.space.branch`): the branch of its own checkout (the first, when it
 * has one in several repositories), else the branch it was made on when nothing is checked out; null for a space
 * with no checkout of its own, or one whose folder is gone.
 */
export function spaceBranchOf(checkouts: Checkouts | null, space: string): string | null {
  if (!checkouts || !space) return null
  const at = checkouts.spaces[space]?.at ?? []
  for (const place of at) {
    const one = checkouts.checkouts[place]
    if (!one || one.gone) continue
    const branch = one.branch ?? one.madeOn
    if (branch && /^[A-Za-z0-9._/-]{1,255}$/.test(branch)) return branch
  }
  return null
}
