import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { plain } from '../../src/shared/checkouts.ts'
import { CHECKOUT_SAYS, MAKING, type SpaceCheckout } from '../../src/shared/spaceCheckout.ts'
import { lockedWhy, type Links } from '../git/checkoutPlace.ts'
import { repositoriesOf, type Worktree } from '../git/worktrees.ts'
import type { Project } from './projects.ts'
import type { CheckoutRow } from './spaceCheckoutRows.ts'

interface Repository {
  key: string
  main: string
  common: string
}

export interface Place {
  project: Project & { uid: string }
  space: string[]
  repository: Repository
}

export type Said<T> = ({ ok: true } & T) | { ok: false; why: string }

export const no = (why: string): { ok: false; why: string } => ({ ok: false, why })
export const declined = (why: string): { outcome: 'declined'; why: string } => ({ outcome: 'declined', why })

export const WAIT_MS = 150_000
/** Kept free on a disk beside what a worktree takes. */
export const ROOM_LEFT = 64 * 1024 * 1024
export const megabytes = (bytes: number): string => `${Math.ceil(bytes / 1024 / 1024)} MB`

export const real = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

export const isThere = (path: string): boolean => {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined
  } catch {
    return false
  }
}

export const isFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

const NOT_ITS: Record<Exclude<Extract<Links, { ok: false }>['reason'], 'moved' | 'gone'>, string> = {
  link: 'the way to it goes through a link',
  'not-a-folder': 'that is not a folder',
  'no-git': 'its .git is missing, so git there would act on another checkout',
  'not-a-worktree': 'it is not a worktree',
  elsewhere: 'it is a worktree of another repository',
  broken: 'it and the repository do not point at each other any more',
}

/** How a row's worktree stands, from what the disk and git say. */
export function standing(row: CheckoutRow, folder: string, links: Links, listed: readonly Worktree[]): Pick<SpaceCheckout, 'state' | 'why'> {
  const other = (why: string) => ({ state: 'other' as const, why })
  if (links.ok) {
    const held = listed.find((one) => one.folder === folder)
    if (!held) return other(`git does not list ${folder}, so nothing is done in it.`)
    if (held.branch !== row.branch) return other(`${folder} is on ${held.branch === null ? 'no branch' : plain(held.branch)}, not on this space’s branch ${row.branch}, so nothing is done in it.`)
    return lockedWhy(links.entry) === MAKING ? { state: 'unfinished', why: 'Making it was stopped part way. Asking for it again finishes it.' } : { state: 'ready', why: '' }
  }
  if (links.reason === 'moved') {
    return links.said === join(row.folder, '.git')
      ? { state: 'moved', why: 'It or the project was moved. Asking for it again puts the link between them right.' }
      : other(`${folder} is held by git for another folder, so nothing is done in it.`)
  }
  if (links.reason !== 'gone') return other(`Nothing is done in ${folder}: ${NOT_ITS[links.reason]}.`)
  const at = listed.find((one) => one.branch === row.branch && one.folder !== row.folder)
  if (at) return other(`This space’s branch ${row.branch} is checked out at ${plain(at.folder, 400)}, and its own folder (${row.folder}) is not there.`)
  return { state: 'gone', why: `Its folder (${row.folder}) is not there.` }
}

/** A repository of a project, by its key: the project's folder itself, or one directly in it. */
export async function repositoryOf(root: string, asked: string | undefined): Promise<Said<{ repository: Repository }>> {
  const mine: Repository[] = []
  let outside: string | null = null
  for (const { common } of await repositoriesOf(root)) {
    const main = dirname(common)
    const key = main === root ? '.' : dirname(main) === root ? basename(main) : null
    if (basename(common) === '.git' && key !== null && isFolder(common)) mine.push({ key, main, common })
    else if (basename(common) === '.git' && key === null) outside = main
    else outside ??= ''
  }
  if (asked !== undefined) {
    const found = mine.find((one) => one.key === asked)
    return found ? { ok: true, repository: found } : no(`This project has no repository called ${plain(asked)} directly in its folder.`)
  }
  const own = mine.find((one) => one.key === '.') ?? (mine.length === 1 ? mine[0] : undefined)
  if (own) return { ok: true, repository: own }
  if (mine.length) return no(`This project has several repositories: say which (${mine.map((one) => plain(one.key)).sort().join(', ')}).`)
  if (outside) return no(`This project’s folder is inside, or a checkout of, the repository at ${plain(outside, 400)}. A space’s worktree is made for that repository’s own folder: open it as a project.`)
  return no(outside === '' ? 'The repository here keeps what git knows somewhere else (a submodule, a bare repository or a separate git folder), and no conversation is started in a worktree of such a one, so none is made.' : CHECKOUT_SAYS.noRepository)
}
