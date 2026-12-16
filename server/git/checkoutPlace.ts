import { createHash } from 'node:crypto'
import { accessSync, constants, lstatSync, readFileSync, realpathSync, statfsSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path'

/**
 * Where a space's worktree goes and what it is called, and whether a folder and its repository point at each
 * other. Reads; writes nothing.
 *
 * ## Beside the repository, outside every working tree
 *
 * `<folder above>/<repository>-worktrees.noindex/<space>`, the folder above being the first one outward that no
 * working tree holds: a worktree inside another working tree is found by its tools (tests, formatters,
 * watchers, package lookup), and git in it acts on the outer one when its `.git` is gone. One folder to a
 * space, however deep the space: a sub-space's worktree inside its parent's would be nested again.
 *
 * `.noindex`: Spotlight indexes nothing under a folder whose name ends in it. A new worktree and its
 * install write tens of thousands of files, and indexing them cost ~250% CPU while seven spaces started.
 * Worktrees made before that are in `<repository>-worktrees` (`LEGACY_SUFFIX`) and stay where they are.
 */

/** What the folder of a repository's worktrees is called after the repository's name. */
export const CONTAINER_SUFFIX = '-worktrees.noindex'
/** What it was called before `.noindex`: worktrees made then are still there, and still found. */
export const LEGACY_SUFFIX = '-worktrees'

/** A folder's and a branch's name, from the space's path: what every file system and git take, and no longer than this. */
export const NAME_MAX = 72
/** Names tried when the plain one is another space's: `-2` to `-9`. */
const TRIES = 9

/** What some file systems take for a device, whatever its ending. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/

/**
 * The name of a space's worktree: its ids joined by `--`, in `a-z0-9-` alone, so it is one name where case
 * does not matter, holds no separator and nothing hidden, and starts with no dash. A path cut or respelled
 * ends with a digest of the whole, so two of them stay two.
 */
export function checkoutName(space: readonly string[]): string {
  const said = space.join('--')
  let name = said
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!name || RESERVED.test(name)) name = `space-${name}`.replace(/-$/, '')
  if (name === said && name.length <= NAME_MAX) return name
  const digest = createHash('sha256').update(JSON.stringify(space)).digest('hex').slice(0, 8)
  return `${name.slice(0, NAME_MAX - 9).replace(/-+$/, '')}-${digest}`
}

/** The names tried for a space, in order. */
export function checkoutNames(space: readonly string[]): string[] {
  const name = checkoutName(space)
  return Array.from({ length: TRIES }, (_one, at) => (at === 0 ? name : `${name}-${at + 1}`))
}

const there = (path: string) => {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch {
    return undefined
  }
}

/** The folder a repository's worktrees go into. `main`: the real path of its main checkout. */
export function containerOf(main: string): { container: string; above: string; legacy: string } {
  let outermost = main
  for (let at = main; ; at = dirname(at)) {
    if (there(join(at, '.git'))) outermost = at
    if (dirname(at) === at) break
  }
  const above = dirname(outermost)
  return { above, container: join(above, `${basename(main)}${CONTAINER_SUFFIX}`), legacy: join(above, `${basename(main)}${LEGACY_SUFFIX}`) }
}

export type Way = { ok: true } | { ok: false; reason: 'link' | 'missing' | 'not-a-folder'; at: string }

/** Every step of the way to a folder, looked at itself: a real folder, none of them a link. */
export function wayTo(path: string): Way {
  const whole = resolve(path)
  let at = parse(whole).root
  for (const name of whole.slice(at.length).split(sep).filter(Boolean)) {
    at = join(at, name)
    const found = there(at)
    if (!found) return { ok: false, reason: 'missing', at }
    if (found.isSymbolicLink()) return { ok: false, reason: 'link', at }
    if (!found.isDirectory()) return { ok: false, reason: 'not-a-folder', at }
  }
  return { ok: true }
}

/** Why a folder cannot be made in `container`, in words; null when it can. */
export function placeProblem(main: string): string | null {
  const { container, above } = containerOf(main)
  const none = 'so no worktree is made there'
  if (above === main || basename(main) === '') return `This repository is a whole disk: there is no folder beside it, ${none}.`
  const way = wayTo(container)
  if (!way.ok && way.reason === 'link') return `The way to ${container} goes through a link (${way.at}), ${none}.`
  if (!way.ok && way.reason === 'not-a-folder') return `${way.at} is not a folder, ${none}.`
  if (way.ok && there(join(container, '.git'))) return `${container} is a git checkout itself, ${none}.`
  const into = way.ok ? container : above
  try {
    accessSync(into, constants.W_OK | constants.X_OK)
  } catch {
    return `Kehikot may not write in ${into}, ${none}.`
  }
  return null
}

/** Whether a folder is one a cloud service copies: macOS's own places for them, under the person's home. */
export function isSynced(path: string, home: string): boolean {
  const under = (folder: string): boolean => path === folder || path.startsWith(`${folder}${sep}`)
  if (under(join(home, 'Library/Mobile Documents')) || under(join(home, 'Library/CloudStorage'))) return true
  /* Desktop and Documents, while they are kept in iCloud Drive, are there too. */
  return ['Desktop', 'Documents'].some((name) => under(join(home, name)) && there(join(home, 'Library/Mobile Documents/com~apple~CloudDocs', name)) !== undefined)
}

/** Whether two folders are on two disks. */
export function onAnotherDisk(one: string, other: string): boolean {
  try {
    return statSync(one).dev !== statSync(other).dev
  } catch {
    return false
  }
}

/** The room on a folder's disk, in bytes; null when it cannot be said. */
export function roomAt(folder: string): number | null {
  try {
    const said = statfsSync(folder)
    return said.bavail * said.bsize
  } catch {
    return null
  }
}

/* ---- a folder and its repository, pointing at each other ---- */

const real = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/** One small file's text, never through a link. */
function small(path: string): string | null {
  const found = there(path)
  if (!found?.isFile() || found.size > 4096) return null
  try {
    return readFileSync(path, 'utf8').trim()
  } catch {
    return null
  }
}

const gitdirOf = (folder: string): string | null => {
  const said = /^gitdir: (.+)$/.exec(small(join(folder, '.git')) ?? '')?.[1]
  return said ? (isAbsolute(said) ? resolve(said) : resolve(folder, said)) : null
}

export type Links =
  /** `entry`: where the repository keeps it (`<main>/.git/worktrees/<name>`). */
  | { ok: true; entry: string }
  | { ok: false; reason: 'gone' | 'link' | 'not-a-folder' | 'no-git' | 'not-a-worktree' | 'elsewhere' | 'broken' }
  /** Its `.git` names an entry that is not there: the repository was moved. Or the entry names a folder that is not there: the folder was. `entry`: the one in this repository of the same name, whose own word names `said`. */
  | { ok: false; reason: 'moved'; entry: string; said: string }

/**
 * Whether the folder is a linked worktree of the repository kept at `common`, both ways round as git holds it:
 * the folder's `.git` FILE names an entry of it, and that entry names this folder's `.git` back and the
 * repository. A folder anybody could have written the one file of is not one.
 */
export function linksOf(folder: string, common: string): Links {
  const way = wayTo(folder)
  if (!way.ok) return { ok: false, reason: way.reason === 'missing' ? 'gone' : way.reason }
  const dot = there(join(folder, '.git'))
  if (!dot) return { ok: false, reason: 'no-git' }
  const said = gitdirOf(folder)
  if (!dot.isFile() || said === null) return { ok: false, reason: 'not-a-worktree' }
  const home = real(common)
  const entry = real(said)
  if (home === null) return { ok: false, reason: 'broken' }
  if (entry === null) {
    /* Nothing at what it names. This repository may hold it under the same name, at the path it had. */
    const mine = join(home, 'worktrees', basename(said))
    const back = basename(dirname(said)) === 'worktrees' ? backOf(mine) : null
    return back === null ? { ok: false, reason: 'broken' } : { ok: false, reason: 'moved', entry: mine, said: back }
  }
  if (dirname(entry) !== join(home, 'worktrees')) return { ok: false, reason: 'elsewhere' }
  const kept = small(join(entry, 'commondir'))
  if (kept === null || real(resolve(entry, kept)) !== home || small(join(entry, 'HEAD')) === null) return { ok: false, reason: 'broken' }
  const back = backOf(entry)
  if (back === null) return { ok: false, reason: 'broken' }
  if (real(back) === join(folder, '.git')) return { ok: true, entry }
  return there(back) ? { ok: false, reason: 'broken' } : { ok: false, reason: 'moved', entry, said: back }
}

/** The `.git` file an entry of a repository names. */
function backOf(entry: string): string | null {
  const said = small(join(entry, 'gitdir'))
  return said ? (isAbsolute(said) ? resolve(said) : resolve(entry, said)) : null
}

/** Why the worktree of an entry is locked; null when it is not. */
export function lockedWhy(entry: string): string | null {
  return there(join(entry, 'locked')) ? (small(join(entry, 'locked')) ?? '') : null
}
