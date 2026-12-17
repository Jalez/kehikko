import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { CHECKOUT_SAYS, MAKING, type CheckoutBase } from '../../src/shared/spaceCheckout.ts'
import { branchNameProblem } from './baseBranch.ts'
import { lockedWhy, wayTo, type Links } from './checkoutPlace.ts'
import { gitRunningIn } from './gitLocks.ts'
import { CHECKOUT_MS, gitSaid, withNoPrograms, type OwnGit } from './ownGit.ts'
import { parseWorktrees, type Worktree } from './worktrees.ts'

/**
 * Making one worktree (`git worktree add`), finishing one whose making was stopped, and what there is to say
 * of a commit before either. Which folder, which branch and for whom is `server/projects/spaceCheckout.ts`'s.
 *
 * ## In two steps, so that a stop in the middle can be finished
 *
 *  1. `git worktree add --no-checkout --lock --reason <MAKING>`: the folder, its branch and its entry, in
 *     milliseconds, with no file of the commit.
 *  2. `git reset --hard` in it, as `git worktree add` itself puts the files in, and then `git worktree unlock`.
 *
 * Stopped in the second (a timeout, a full disk, the host gone), the folder is still locked with that reason,
 * which nothing else writes: `fill` again is how it is finished. Nothing is ever deleted or overwritten for
 * it: a file there must be the commit's, whole or cut short (`strangers`), or it is left and said.
 *
 * Hooks, filters and every other program the repository names are off (`ownGit.ts`).
 */

type Said<T> = ({ ok: true } & T) | { ok: false; why: string }

export async function worktreesNow(git: OwnGit, main: string): Promise<Said<{ listed: Worktree[] }>> {
  const ran = await git(main, ['worktree', 'list', '--porcelain', '-z'])
  return ran.code === 0 ? { ok: true, listed: parseWorktrees(ran.out) } : { ok: false, why: ran.missing ? CHECKOUT_SAYS.noGit : `git could not say what is checked out: ${gitSaid(ran)}.` }
}

async function commitOf(git: OwnGit, at: string, ref: string): Promise<string | null> {
  const ran = await git(at, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`])
  const oid = ran.out.trim()
  return ran.code === 0 && /^[0-9a-f]{40,64}$/.test(oid) ? oid : null
}

export const branchCommit = (git: OwnGit, main: string, branch: string): Promise<string | null> => commitOf(git, main, `refs/heads/${branch}`)

/* ---- what it starts from ---- */

/** When a repository last fetched: the newest of what its checkouts last heard (`FETCH_HEAD`), else when origin's branch was last written. */
function fetchedAt(common: string, branch: string): number | null {
  const when = (path: string): number | null => {
    try {
      return statSync(path).mtimeMs
    } catch {
      return null
    }
  }
  let entries: string[] = []
  try {
    entries = readdirSync(join(common, 'worktrees')).slice(0, 1_000)
  } catch {
    /* None. */
  }
  const heard = [join(common, 'FETCH_HEAD'), ...entries.map((name) => join(common, 'worktrees', name, 'FETCH_HEAD'))].flatMap((path) => when(path) ?? [])
  if (heard.length) return Math.max(...heard)
  return when(join(common, 'logs/refs/remotes/origin', branch)) ?? when(join(common, 'refs/remotes/origin', branch)) ?? when(join(common, 'packed-refs'))
}

/** The commit a worktree of a repository starts from: the base branch as origin last said it, else this computer's. `names`: the base branch as the project sets it and as origin names it, in that order. */
export async function baseCommit(git: OwnGit, main: string, common: string, names: readonly string[]): Promise<Said<{ base: CheckoutBase }>> {
  const wanted = names.filter((name) => branchNameProblem(name) === null)
  for (const branch of wanted.length ? wanted : ['main', 'master']) {
    const commit = await commitOf(git, main, `refs/remotes/origin/${branch}`)
    if (commit) return { ok: true, base: { branch, of: 'origin', commit, fetchedAt: fetchedAt(common, branch) } }
  }
  for (const branch of wanted.length ? wanted : ['main', 'master']) {
    const commit = await commitOf(git, main, `refs/heads/${branch}`)
    if (commit) return { ok: true, base: { branch, of: 'here', commit, fetchedAt: null } }
  }
  const head = await commitOf(git, main, 'HEAD')
  if (head === null) return { ok: false, why: CHECKOUT_SAYS.noCommit }
  if (wanted.length) return { ok: false, why: `The base branch ${wanted[0]} is not in this repository as it was last fetched, so there is nothing to start from. Fetch it, or set another base branch.` }
  const on = (await git(main, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out.trim()
  return { ok: true, base: { branch: on || head.slice(0, 7), of: 'here', commit: head, fetchedAt: null } }
}

/** How many commits a branch has that a commit has not; null when git could not say. */
export async function aheadOf(git: OwnGit, main: string, base: string, tip: string): Promise<number | null> {
  const ran = await git(main, ['rev-list', '--count', '--end-of-options', `${base}..${tip}`])
  const n = Number(ran.out.trim())
  return ran.code === 0 && Number.isInteger(n) ? n : null
}

/* ---- names of branches ---- */

/** Every branch of a repository, its own and origin's, in small letters: where case does not matter two of them are one. */
export async function branchesOf(git: OwnGit, main: string): Promise<Set<string> | null> {
  const ran = await git(main, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'])
  if (ran.code !== 0) return null
  return new Set(ran.out.split('\n').filter(Boolean).map((ref) => ref.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\/[^/]+\//, '').toLowerCase()))
}

/** A branch to make, from the names wanted: the first that is nobody's, and that git can hold beside what is there. Null: every one is taken. */
export function freeBranch(names: readonly string[], taken: ReadonlySet<string>): string | null {
  const held = (branch: string): boolean => {
    const low = branch.toLowerCase()
    if (taken.has(low)) return true
    /* `a` and `a/b` cannot both be branches. */
    for (const one of taken) if (one.startsWith(`${low}/`) || low.startsWith(`${one}/`)) return true
    return false
  }
  for (const prefix of ['space/', 'space-']) for (const name of names) if (!held(prefix + name)) return prefix + name
  return null
}

/** How many numbers a space's branch is looked for in, from the one after its last. */
const NUMBERS = 1000

/**
 * The branch for a space's new piece of work: `space/auth`, then `space/auth-2`, `-3` and on. It counts on from `last`,
 * the branch its piece of work before was on (null: none is known), so a name does not come again when its branch is
 * gone: what a tracker holds on a name used twice would be said of both. Null: every one is taken.
 */
export function nextBranch(name: string, last: string | null, taken: ReadonlySet<string>): string | null {
  const stem = ['space/', 'space-'].map((prefix) => prefix + name).find((one) => last === one || last?.startsWith(`${one}-`))
  const after = stem === undefined ? '' : last!.slice(stem.length + 1)
  const number = stem === undefined ? 0 : after === '' ? 1 : /^\d{1,9}$/.test(after) ? Number(after) : 0
  return freeBranch(Array.from({ length: NUMBERS }, (_one, at) => (number + at === 0 ? name : `${name}-${number + at + 1}`)), taken)
}

export async function branchRefused(git: OwnGit, main: string, branch: string): Promise<string | null> {
  const problem = branchNameProblem(branch)
  if (problem) return problem
  const ran = await git(main, ['check-ref-format', '--branch', branch])
  return ran.code === 0 ? null : `${branch} is not a branch name git would take.`
}

/* ---- what a commit holds ---- */

export interface TreeFacts {
  /** The bytes of its files, where git has them all; null when it has not (a partial clone). */
  bytes: number | null
  submodules: number
  /** Files kept with Git LFS, by the repository's own attributes. */
  lfs: boolean
  /** Another program its files are put through at a checkout, by its configured name. */
  filter: string | null
  /** The repository keeps only part of its files (a sparse checkout), and so will the worktree. */
  sparse: boolean
}

/** What git says when a file a partial clone has not got may not be fetched. */
const PROMISOR_SAID = /from promisor remote|lazy fetching disabled/

/** What a commit's files are, before one is written. */
export async function treeFacts(git: OwnGit, main: string, commit: string): Promise<Said<{ facts: TreeFacts }>> {
  let ran = await git(main, ['ls-tree', '-r', '-l', '-z', '--full-tree', commit], { ms: CHECKOUT_MS })
  /* A partial clone without the files: a newer git says their size is unknown (`-`, below); git before 2.45 stops
     at the first blob it may not fetch (`GIT_NO_LAZY_FETCH`). The same answer either way: asked again without sizes. */
  const missing = ran.code !== 0 && PROMISOR_SAID.test(ran.err)
  if (missing) ran = await git(main, ['ls-tree', '-r', '-z', '--full-tree', commit], { ms: CHECKOUT_MS })
  if (ran.code !== 0) return { ok: false, why: `git could not say what is in it: ${gitSaid(ran)}.` }
  let bytes: number | null = missing ? null : 0
  let submodules = 0
  const paths: string[] = []
  for (const line of ran.out.split('\0')) {
    const tab = line.indexOf('\t')
    if (tab < 0) continue
    const [mode, , , size] = line.slice(0, tab).split(/\s+/)
    if (mode === '160000') submodules += 1
    else {
      /* `BAD`: not here, and not fetched (`GIT_NO_LAZY_FETCH`). */
      bytes = bytes === null || !/^\d+$/.test(size ?? '') ? null : bytes + Number(size)
      paths.push(line.slice(tab + 1))
    }
  }
  const named = await withNoPrograms(git, main)
  if (named === null) return { ok: false, why: 'git could not say which programs this repository’s files are put through.' }
  const used = named.filters.length ? await filtersUsed(git, main, commit, paths) : new Set<string>()
  if (used === null) return { ok: false, why: 'git could not say which of its files are put through a program at a checkout.' }
  const mine = named.filters.filter((name) => used.has(name))
  const sparse = (await git(main, ['config', '--type=bool', '--get', 'core.sparseCheckout'])).out.trim() === 'true'
  return { ok: true, facts: { bytes, submodules, lfs: mine.includes('lfs'), filter: mine.find((name) => name !== 'lfs') ?? null, sparse } }
}

async function filtersUsed(git: OwnGit, main: string, commit: string, paths: readonly string[]): Promise<Set<string> | null> {
  const ran = await git(main, ['check-attr', `--source=${commit}`, '-z', '--stdin', 'filter'], { input: paths.map((path) => `${path}\0`).join(''), ms: CHECKOUT_MS })
  if (ran.code !== 0) return null
  const said = ran.out.split('\0')
  const used = new Set<string>()
  for (let at = 2; at < said.length; at += 3) used.add(said[at]!)
  return used
}

/* ---- making one ---- */

export interface Adding {
  main: string
  folder: string
  branch: string
  /** Make the branch at this commit; null: it is there already. */
  from: string | null
}

/** The first step. The folder above it is made when it is missing, and the way to it looked at again after. `began`: git may have made part of it. */
export async function add(git: OwnGit, { main, folder, branch, from }: Adding): Promise<{ ok: true } | { ok: false; why: string; began: boolean }> {
  const no = (why: string, began = false) => ({ ok: false as const, why, began })
  const container = dirname(folder)
  try {
    mkdirSync(container)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return no(`${container} could not be made: ${(error as Error).message}.`)
  }
  const way = wayTo(container)
  if (!way.ok) return no(`The way to ${container} is not plain folders (${way.at}), so nothing was made there.`)
  if (lstatSync(folder, { throwIfNoEntry: false })) return no(`There is something at ${folder} already.`)
  const named = await withNoPrograms(git, main)
  if (named === null) return no('git could not say which programs this repository names.')
  const fresh = from === null ? [] : ['--no-track', '-b', branch]
  const ran = await git(main, ['worktree', 'add', '--quiet', '--no-checkout', '--lock', '--reason', MAKING, ...fresh, '--', folder, from ?? branch], { config: named.config })
  /* A branch or a folder of that name came between the look and this: git made nothing, and it is not ours. */
  return ran.code === 0 ? { ok: true } : no(`git did not make it: ${gitSaid(ran)}.`, !ran.missing && !ran.nowhere && !/already exists/.test(ran.err))
}

/** How many files are looked at one by one when a stopped one is finished. */
const LOOKED = 200_000

/** Files in a folder that are neither a commit's, whole or cut short, nor of no concern to it: what putting the commit's files in would overwrite. Null: git could not say. */
async function strangers(git: OwnGit, folder: string): Promise<string[] | null> {
  const ran = await git(folder, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], { ms: CHECKOUT_MS })
  if (ran.code !== 0) return null
  const tree = new Map<string, { mode: string; oid: string }>()
  for (const line of ran.out.split('\0')) {
    const [, mode, oid, path] = /^(\d+) \S+ ([0-9a-f]+)\t([\s\S]+)$/.exec(line) ?? []
    if (path) tree.set(path, { mode: mode!, oid: oid! })
  }
  const above = new Set<string>()
  for (const path of tree.keys()) for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) above.add(path.slice(0, at))
  const odd: string[] = []
  let looked = 0
  const walk = async (inside: string): Promise<void> => {
    for (const entry of readdirSync(join(folder, inside), { withFileTypes: true })) {
      const path = inside ? `${inside}/${entry.name}` : entry.name
      if (path === '.git') continue
      if ((looked += 1) > LOOKED) return void odd.push('…')
      const wanted = tree.get(path)
      if (entry.isDirectory()) {
        if (wanted && wanted.mode !== '160000') odd.push(path)
        else if (above.has(path)) await walk(path)
      } else if (above.has(path) || (wanted && !entry.isFile() && !entry.isSymbolicLink())) odd.push(path)
      else if (wanted && !(await isPart(git, folder, path, entry.isSymbolicLink(), wanted.oid))) odd.push(path)
    }
  }
  await walk('')
  return odd
}

/** Whether what is at a path is a blob, whole or the start of it: what a checkout that was stopped leaves. */
async function isPart(git: OwnGit, folder: string, path: string, link: boolean, oid: string): Promise<boolean> {
  const at = join(folder, path)
  const held = link ? Buffer.from(readlinkSync(at)) : readFileSync(at)
  const hash = createHash(oid.length === 64 ? 'sha256' : 'sha1').update(`blob ${held.length}\0`).update(held).digest('hex')
  if (hash === oid) return true
  const ran = await git(folder, ['cat-file', 'blob', oid])
  return ran.code === 0 && held.length <= ran.bytes.length && held.equals(Buffer.from(ran.bytes.buffer, ran.bytes.byteOffset, held.length))
}

/**
 * The locks a killed git leaves in a worktree's entry, kept out of the way (renamed, never deleted). A kill during
 * `reset` can fall on writing the index or on moving HEAD (`update_ref`), so either may be there; the next git
 * refuses while one is.
 */
function setAsideLocks(entry: string): void {
  for (const lock of ['index.lock', 'HEAD.lock']) {
    if (existsSync(join(entry, lock))) renameSync(join(entry, lock), join(entry, `${lock}.left-${Date.now()}`))
  }
}

/** The second step, the first time and again after a stop. `entry`: where the repository keeps it. */
export async function fill(git: OwnGit, main: string, folder: string, entry: string, again: boolean): Promise<Said<object>> {
  if (again) {
    if (await gitRunningIn(folder)) return { ok: false, why: CHECKOUT_SAYS.stillMaking }
    const odd = await strangers(git, folder)
    if (odd === null) return { ok: false, why: `Making ${folder} was stopped part way, and git cannot say what should be in it.` }
    if (odd.length) return { ok: false, why: `Making ${folder} was stopped part way, and there are files in it that are not the branch’s (${odd.slice(0, 3).join(', ')}${odd.length > 3 ? ', …' : ''}). Nothing was changed: move them out of it and try again.` }
    /* What a git that was killed leaves: nothing is using it (above), and it is kept, out of the way. */
    setAsideLocks(entry)
  }
  const named = await withNoPrograms(git, folder)
  if (named === null) return { ok: false, why: 'git could not say which programs this repository names.' }
  const ran = await git(folder, ['reset', '--hard', '--quiet', '--no-recurse-submodules'], { ms: CHECKOUT_MS, config: named.config })
  if (ran.code !== 0) return { ok: false, why: `Not every file could be put in ${folder}: ${gitSaid(ran)}. Asking for it again goes on from there.` }
  const unlocked = await git(main, ['worktree', 'unlock', '--', folder])
  return unlocked.code === 0 || lockedWhy(entry) !== MAKING ? { ok: true } : { ok: false, why: `The files are in ${folder}, and git did not unlock it: ${gitSaid(unlocked)}.` }
}

/* ---- one that was moved ---- */

/**
 * Put the link between a folder and its entry right again, after the repository or the folder was moved:
 * those two files and no other. (`git worktree repair <folder>` also rewrites every other worktree's link of
 * the repository, one that another copy of it holds too.) `was`: the folder as it was recorded, which the
 * entry must still name.
 */
export function relink(folder: string, links: Extract<Links, { reason: 'moved' }>, was: string): Said<object> {
  if (links.said !== join(was, '.git')) return { ok: false, why: `${folder} is held by git for another folder (${dirname(links.said)}), so nothing was changed.` }
  const write = (path: string, text: string): void => {
    const beside = `${path}.kehikot-${process.pid}`
    try {
      writeFileSync(beside, text, { flag: 'wx' })
      renameSync(beside, path)
    } catch (error) {
      try {
        unlinkSync(beside)
      } catch {
        /* Never made. */
      }
      throw error
    }
  }
  try {
    write(join(folder, '.git'), `gitdir: ${links.entry}\n`)
    write(join(links.entry, 'gitdir'), `${join(folder, '.git')}\n`)
    return { ok: true }
  } catch (error) {
    return { ok: false, why: `The link between ${folder} and its repository could not be put right: ${(error as Error).message}.` }
  }
}

/** Files changed or new and not committed there; null when git could not say. */
export async function changedIn(git: OwnGit, folder: string): Promise<number | null> {
  const named = await withNoPrograms(git, folder)
  if (named === null) return null
  const ran = await git(folder, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--no-renames', '--ignore-submodules=none'], { config: named.config })
  return ran.code === 0 ? ran.out.split('\0').filter(Boolean).length : null
}
