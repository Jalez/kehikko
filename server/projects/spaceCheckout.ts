import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { nodeAt, spaceIdsSchema } from 'kehikot-module-protocol'
import { z } from 'zod'

import { plain } from '../../src/shared/checkouts.ts'
import {
  CHECKOUT_FROM,
  CHECKOUT_SAYS,
  MAKING,
  type CheckoutBase,
  type CheckoutFound,
  type CheckoutFrom,
  type CheckoutOffer,
  type CheckoutOutcome,
  type SpaceCheckout,
} from '../../src/shared/spaceCheckout.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import { CARE_SAYS, suggestionSaid, toFinish, type CareFolder } from '../../src/shared/checkoutCare.ts'
import { isReadOnlyRoot, READ_ONLY_SAID } from '../base/projectRoot.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { originDefault, readBaseBranch } from '../git/baseBranch.ts'
import { checkoutNames, containerOf, isSynced, linksOf, lockedWhy, onAnotherDisk, placeProblem, roomAt, type Links } from '../git/checkoutPlace.ts'
import { add, aheadOf, baseCommit, branchCommit, branchesOf, branchRefused, changedIn, fill, nextBranch, relink, treeFacts, worktreesNow, type TreeFacts } from '../git/ownCheckout.ts'
import { runOwnGit, type OwnGit } from '../git/ownGit.ts'
import { repositoriesOf, type Worktree } from '../git/worktrees.ts'
import type { Project } from './projects.ts'
import type { CheckoutRow, SpaceCheckoutRows } from './spaceCheckoutRows.ts'
import { spaceTree } from './spaces.ts'

/**
 * A space's own worktree: found, described and, when work starts, made. THE one place in this host that makes
 * one (`spaceCheckout`), and nothing here removes one.
 *
 * ## Who asks for what
 *
 * A space of a project, and which of its repositories when there are several. Never a folder, a branch or a
 * commit: the folder is beside the repository (`checkoutPlace.ts`), the branch is named after the space —
 * a new one for each piece of work (`nextBranch`), so a merged change is never said to be the next one's — and
 * it starts from the project's base branch as last fetched, or — only when asked — from the branch of the
 * space above, where that has commits the base has not.
 *
 * ## One, and the same one
 *
 * At most one for a space and a repository, whoever asks, however often, from two hosts at once: the row is
 * made before the folder (`spaceCheckoutRows.ts`), and one making at a time is held per repository. One that
 * is there is kept as it is — changed files and all — when its folder is on its branch and it and the
 * repository point at each other; anything else is said and nothing is done in it.
 *
 * The repositories are the project's own folder and those directly in it: the ones an agent module runs a
 * conversation in (protocol 2.117.0, `taskFolder`).
 */

export interface SpaceCheckoutDeps {
  rows: SpaceCheckoutRows
  projectById(id: number): Project | null
  /** The person's home folder: where a cloud service's folders are looked for. */
  home: string
  git?: OwnGit
  /** The branches the changes of a repository (`main`, its main checkout) are or were on, as the project's trackers were last read. Absent: not known. */
  changeBranches?(root: string, main: string): Promise<readonly string[]>
  room?(folder: string): number | null
  log?(line: string): void
  /** How long a making waits for another one of the same repository. */
  waitMs?: number
  /**
   * The person's limit of folders per project, and the folders it counts (`checkoutCare.ts`): past it, a new one is
   * made only when the person was asked (`CheckoutAsk.beyond`). Absent: no limit.
   */
  care?: { limit(): number; crowd(project: Project & { uid: string }): CareFolder[]; now?(): number }
  /**
   * A space's worktree was made (or finished, or made again): told with the project's id, so the pages read the
   * space's branch again (`context.space.branch`, protocol 2.166.0). However it was asked: a start, the person's
   * Start dialog, or a conversation's `my_worktree`, which all go through this one maker.
   */
  made?(projectId: number): void
}

export interface CheckoutAsk {
  /** `.` or the name of a repository's folder in the project; needed only where there are several. */
  repository?: string
  from?: CheckoutFrom
  /** `person`, or the module whose call it is for. */
  by: string
  /**
   * Stacked starts (host slice H2): the branch of the step that blocks this one, unmerged, to start from instead of
   * the base — only on a blocks link marked so, and only for a worktree made now. Never rebased by the host.
   */
  onBranch?: string
  /** The person was told the project is past its limit of folders, and pressed for one more. Only the page and a person's own Start say so. */
  beyond?: boolean
}

interface Repository {
  key: string
  main: string
  common: string
}

interface Place {
  project: Project & { uid: string }
  space: string[]
  repository: Repository
}

type Said<T> = ({ ok: true } & T) | { ok: false; why: string }

const no = (why: string): { ok: false; why: string } => ({ ok: false, why })
const declined = (why: string): { outcome: 'declined'; why: string } => ({ outcome: 'declined', why })

const WAIT_MS = 150_000
/** Kept free on a disk beside what a worktree takes. */
const ROOM_LEFT = 64 * 1024 * 1024
const megabytes = (bytes: number): string => `${Math.ceil(bytes / 1024 / 1024)} MB`

const real = (path: string): string | null => {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

const isThere = (path: string): boolean => {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined
  } catch {
    return false
  }
}

const isFolder = (path: string): boolean => {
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

export class SpaceCheckouts {
  readonly #git: OwnGit

  constructor(private readonly deps: SpaceCheckoutDeps) {
    this.#git = deps.git ?? runOwnGit
  }

  /* ---- what is asked about ---- */

  /** `planned`: the space is one about to be made, so only the space above it has to be there. */
  async #place(projectId: number, space: readonly string[], asked: string | undefined, planned = false): Promise<Said<{ place: Place }>> {
    const project = this.deps.projectById(projectId)
    if (!project || project.missing) return no(CHECKOUT_SAYS.noProject)
    if (isReadOnlyRoot(project.path)) return no(READ_ONLY_SAID)
    if (!project.uid) return no(CHECKOUT_SAYS.unknown)
    const root = real(project.path)
    if (root === null) return no(CHECKOUT_SAYS.noProject)
    const tree = spaceTree(project.path)
    if (!space.length || !(planned ? space.length > 1 && nodeAt(tree, space.slice(0, -1)) && !nodeAt(tree, space) : nodeAt(tree, space))) return no(CHECKOUT_SAYS.noSpace)
    const found = await repositoryOf(root, asked)
    if (!found.ok) return found
    return { ok: true, place: { project: { ...project, uid: project.uid }, space: [...space], repository: found.repository } }
  }

  /* ---- how one stands ---- */

  /** A row's worktree, as git and the disk say it now. */
  async #look(row: CheckoutRow, place: Place): Promise<Said<{ checkout: SpaceCheckout; links: Links; listed: Worktree[] }>> {
    const { main, common } = place.repository
    const trees = await worktreesNow(this.#git, main)
    if (!trees.ok) return trees
    const { listed } = trees
    let folder = row.folder
    let links = linksOf(folder, common)
    if (!links.ok && links.reason === 'gone') {
      /* Moved with what it stands beside: at the place it would be made now, and its entry still names the old one. */
      /* Where it is made now, or where it was made before `.noindex`: a worktree is never moved from one to the other. */
      const { container, legacy } = containerOf(main)
      for (const beside of [join(container, basename(folder)), join(legacy, basename(folder))]) {
        const there = beside === folder ? links : linksOf(beside, common)
        if (!there.ok && there.reason === 'moved' && there.said === join(folder, '.git')) {
          folder = beside
          links = there
          break
        }
      }
    }
    const { state, why } = standing(row, folder, links, listed)
    const locked = links.ok && state === 'ready' ? lockedWhy(links.entry) : null
    const notes = locked === null ? [] : [locked ? `It is locked: ${plain(locked)}.` : 'It is locked.']
    return { ok: true, checkout: { space: place.space, repository: place.repository.key, folder, branch: row.branch, state, why, changed: null, notes }, links, listed }
  }

  /** The same after something was done for it: there now, or why not. */
  async #lookAgain(row: CheckoutRow, place: Place): Promise<Said<{ checkout: SpaceCheckout }>> {
    const looked = await this.#look(row, place)
    if (!looked.ok) return looked
    return looked.checkout.state === 'ready' ? { ok: true, checkout: await this.#changed(looked.checkout) } : no(looked.checkout.why)
  }

  async #changed(checkout: SpaceCheckout): Promise<SpaceCheckout> {
    return checkout.state === 'ready' ? { ...checkout, changed: await changedIn(this.#git, checkout.folder) } : checkout
  }

  /**
   * A space's worktree as it stands, or what would be made. Makes nothing, and changes nothing. `toBe`: of a space
   * not made yet, whose path is said (a start's space for a step, `server/agents/stepFolders.ts`): what would be made
   * for it once it is.
   */
  async find(projectId: number, space: readonly string[], repository?: string, toBe = false): Promise<CheckoutFound> {
    const asked = await this.#place(projectId, space, repository, toBe)
    if (!asked.ok) return declined(asked.why)
    const { place } = asked
    const row = this.deps.rows.get(place.project.uid, place.space, place.repository.key)
    if (row) {
      const looked = await this.#look(row, place)
      return looked.ok ? { outcome: 'found', checkout: await this.#changed(looked.checkout) } : declined(looked.why)
    }
    const planned = await this.#plan(place, 'base')
    if (!planned.ok) return declined(planned.why)
    const { folder, branch, base, facts, notes } = planned
    const full = this.#full(place)
    return {
      outcome: 'none',
      repository: place.repository.key,
      folder,
      branch,
      base,
      offer: await this.#offer(place, base.commit),
      notes: [...(full ? [CARE_SAYS.fullAsk(full.count, full.limit, full.suggestions)] : []), ...notes, ...this.#notes(place, folder, facts)],
    }
  }

  /** Past the person's limit of folders for the project: how many there are, the limit, and what to finish. Null within it. */
  #full(place: Place): { count: number; limit: number; suggestions: string[] } | null {
    const care = this.deps.care
    if (!care) return null
    const limit = care.limit()
    const crowd = care.crowd(place.project)
    if (crowd.length < limit) return null
    const now = care.now?.() ?? Date.now()
    return { count: crowd.length, limit, suggestions: toFinish(crowd).map((one) => suggestionSaid(one, now)) }
  }

  /* ---- what would be made ---- */

  async #base(place: Place): Promise<Said<{ base: CheckoutBase }>> {
    const { main, common } = place.repository
    const names = [readBaseBranch(place.project.path), originDefault(main)].filter((name): name is string => name !== null)
    return baseCommit(this.#git, main, common, names)
  }

  /** The nearest space above with a branch that has commits the base has not. */
  async #offer(place: Place, base: string): Promise<(CheckoutOffer & { commit: string }) | null> {
    const { key, main } = place.repository
    for (let depth = place.space.length - 1; depth > 0; depth -= 1) {
      const above = place.space.slice(0, depth)
      const row = this.deps.rows.get(place.project.uid, above, key)
      const commit = row && (await branchCommit(this.#git, main, row.branch))
      const ahead = commit ? await aheadOf(this.#git, main, base, commit) : null
      if (row && commit && ahead) return { space: above, branch: row.branch, ahead, commit }
    }
    return null
  }

  /** Where it would go, on which branch, from which commit, and whether that can be. */
  async #plan(place: Place, from: CheckoutFrom, onBranch?: string): Promise<Said<{ folder: string; branch: string; base: CheckoutBase; facts: TreeFacts; notes: string[] }>> {
    const { main } = place.repository
    const based = await this.#base(place)
    if (!based.ok) return based
    let { base } = based
    if (onBranch) {
      const commit = await branchCommit(this.#git, main, onBranch)
      if (!commit) return no(`The branch ${onBranch} it was to be stacked on is not in this repository, so nothing was made.`)
      base = { branch: onBranch, of: 'stacked', commit, fetchedAt: null }
    } else if (from === 'parent') {
      const offer = await this.#offer(place, base.commit)
      if (!offer) return no(CHECKOUT_SAYS.noParent)
      base = { branch: offer.branch, of: 'parent', commit: offer.commit, fetchedAt: null }
    }
    const problem = placeProblem(main)
    if (problem) return no(problem)
    const { container } = containerOf(main)
    const names = checkoutNames(place.space)
    const name = names.find((one) => !this.deps.rows.knows(join(container, one)))
    if (name === undefined) return no(`Every folder it could have in ${container} is another space’s.`)
    const folder = join(container, name)
    if (isThere(folder)) return no(`There is already something at ${folder} that Kehikot did not make, so nothing was made. Move it, or rename it, and try again.`)
    const trees = await worktreesNow(this.#git, main)
    if (!trees.ok) return trees
    const { listed } = trees
    if (listed.some((one) => one.folder === folder)) return no(`git still holds a worktree at ${folder} that Kehikot did not make and that is not there. Remove it with git worktree prune, or move it back, and try again.`)
    const named = await this.#newBranch(place, listed, null)
    if (!named.ok) return named
    const { branch } = named
    const fits = await this.#fits(place, base.commit)
    if (!fits.ok) return fits
    const wanted = `space/${names[0]}`
    const notes = [
      ...(branch === wanted ? [] : [`Its branch is ${branch}: ${wanted} is taken.`]),
      ...(name === names[0] ? [] : [`Its folder is called ${name}: ${names[0]} is another space’s.`]),
    ]
    return { ok: true, folder, branch, base, facts: fits.facts, notes }
  }

  /** The branch for a new piece of work: nobody's here or on a remote, no change's, and not one this host gave before. */
  async #newBranch(place: Place, listed: readonly Worktree[], last: string | null): Promise<Said<{ branch: string }>> {
    const { main } = place.repository
    const taken = await branchesOf(this.#git, main)
    if (taken === null) return no('git could not say which branches this repository has.')
    for (const one of listed) if (one.branch) taken.add(one.branch.toLowerCase())
    for (const one of this.deps.rows.branchesIn(containerOf(main).container)) taken.add(one)
    const changes = (await this.deps.changeBranches?.(place.project.path, main).catch(() => [])) ?? []
    for (const one of changes) taken.add(one.toLowerCase())
    const name = checkoutNames(place.space)[0]!
    const branch = nextBranch(name, last, taken)
    if (branch === null) return no(`Every branch name it could have is taken (space/${name}, space/${name}-2 and on).`)
    const refused = await branchRefused(this.#git, main, branch)
    return refused ? no(refused) : { ok: true, branch }
  }

  /** Whether a commit's files can be put on that disk, and by this host. */
  async #fits(place: Place, commit: string): Promise<Said<{ facts: TreeFacts }>> {
    const { main } = place.repository
    const said = await treeFacts(this.#git, main, commit)
    if (!said.ok) return said
    const { bytes, filter, sparse } = said.facts
    /* Of a sparse checkout git may well have the part it needs. */
    if (bytes === null && !sparse) return no('Some of its files are not on this computer (the repository is a partial clone), and Kehikot fetches nothing. Fetch them with git, and try again. Nothing was made.')
    if (filter !== null) return no(`Files of this repository are put through a program (filter ${plain(filter)}) when they are checked out, and Kehikot runs no program a repository names, so they would not be right. Nothing was made.`)
    const room = (this.deps.room ?? roomAt)(containerOf(main).above)
    if (bytes !== null && room !== null && bytes + ROOM_LEFT > room) return no(`Its files take ${megabytes(bytes)} and there are ${megabytes(room)} free there, so nothing was made.`)
    return said
  }

  #notes(place: Place, folder: string, facts: TreeFacts): string[] {
    const { main, common } = place.repository
    const { container, above } = containerOf(main)
    return [
      ...(facts.lfs ? [CHECKOUT_SAYS.lfs] : []),
      ...(facts.submodules ? [`Its ${facts.submodules === 1 ? 'submodule is' : `${facts.submodules} submodules are`} empty there: git submodule update --init in it fills ${facts.submodules === 1 ? 'it' : 'them'}.`] : []),
      ...(existsSync(join(common, 'shallow')) ? [CHECKOUT_SAYS.shallow] : []),
      ...(facts.sparse ? [CHECKOUT_SAYS.sparse] : []),
      ...(onAnotherDisk(main, isFolder(container) ? container : above) ? [CHECKOUT_SAYS.volume] : []),
      ...(isSynced(folder, this.deps.home) ? [CHECKOUT_SAYS.synced] : []),
    ]
  }

  /* ---- making ---- */

  /** A space's worktree, made when there is none. The one there is, is kept as it is. */
  async spaceCheckout(projectId: number, space: readonly string[], ask: CheckoutAsk): Promise<CheckoutOutcome> {
    const asked = await this.#place(projectId, space, ask.repository)
    if (!asked.ok) return declined(asked.why)
    const { place } = asked
    return this.#held(place.repository.common, async () => {
      const row = this.deps.rows.get(place.project.uid, place.space, place.repository.key)
      const out = await (row ? this.#again(row, place) : this.#make(place, ask))
      if (out.outcome === 'made') this.deps.made?.(projectId)
      return out
    })
  }

  async #held(common: string, work: () => Promise<CheckoutOutcome>): Promise<CheckoutOutcome> {
    const { rows } = this.deps
    const holder = crypto.randomUUID()
    const until = Date.now() + (this.deps.waitMs ?? WAIT_MS)
    while (!rows.hold(common, holder)) {
      if (Date.now() > until) return declined(CHECKOUT_SAYS.busy)
      await Bun.sleep(50)
    }
    try {
      return await work()
    } finally {
      rows.letGo(common, holder)
    }
  }

  async #make(place: Place, ask: CheckoutAsk): Promise<CheckoutOutcome> {
    /* Past the person's limit, another folder is made only when they were asked and pressed for it. */
    const full = this.#full(place)
    if (full && !ask.beyond) return declined(CARE_SAYS.fullNobody(full.count, full.limit, full.suggestions))
    const planned = await this.#plan(place, ask.from ?? 'base', ask.onBranch)
    if (!planned.ok) return declined(planned.why)
    const { folder, branch, base, facts, notes } = planned
    const row = this.deps.rows.claim({ project: place.project.uid, space: keyOf(place.space), repository: place.repository.key, branch, folder, by: plain(ask.by) })
    if (!row) return declined(CHECKOUT_SAYS.busy)
    return this.#put(row, place, { from: base.commit, base, notes: [...notes, ...this.#notes(place, folder, facts)], fresh: true })
  }

  /** The two steps, and what is left when the first was not made: nothing, or a branch that the row goes on naming. */
  async #put(row: CheckoutRow, place: Place, how: { from: string | null; base: CheckoutBase | null; notes: string[]; fresh: boolean }): Promise<CheckoutOutcome> {
    const { main, common } = place.repository
    const { folder, branch } = row
    const added = await add(this.#git, { main, folder, branch, from: how.from })
    const links = linksOf(folder, common)
    if (!added.ok || !links.ok) {
      const left = added.ok || (added.began && (isThere(folder) || (await branchCommit(this.#git, main, branch)) !== null))
      if (how.fresh && !left) this.deps.rows.drop(row.id)
      return declined(added.ok ? `git made ${folder}, and it and the repository do not point at each other.` : added.why)
    }
    const filled = await fill(this.#git, main, folder, links.entry, false)
    if (!filled.ok) return declined(filled.why)
    this.deps.log?.(`kehikko: made the worktree ${folder} on ${branch} for the space ${row.space} (${row.by})`)
    const done = await this.#lookAgain(row, place)
    return done.ok ? { outcome: 'made', checkout: { ...done.checkout, notes: [...how.notes, ...done.checkout.notes] }, base: how.base } : declined(done.why)
  }

  /** The one a space has, whatever became of it. */
  async #again(row: CheckoutRow, place: Place): Promise<CheckoutOutcome> {
    const looked = await this.#look(row, place)
    if (!looked.ok) return declined(looked.why)
    const { checkout, links, listed } = looked
    if (checkout.state === 'ready') return { outcome: 'kept', checkout: await this.#changed(checkout), base: null }
    if (checkout.state === 'unfinished' && links.ok) return this.#finish(row, place, checkout, links.entry)
    if (checkout.state === 'moved' && !links.ok && links.reason === 'moved') return this.#relink(row, place, checkout, links)
    if (checkout.state === 'gone') return this.#remake(row, place, listed)
    return declined(checkout.why)
  }

  async #finish(row: CheckoutRow, place: Place, checkout: SpaceCheckout, entry: string): Promise<CheckoutOutcome> {
    const filled = await fill(this.#git, place.repository.main, checkout.folder, entry, true)
    if (!filled.ok) return declined(filled.why)
    this.deps.log?.(`kehikko: finished the worktree ${checkout.folder}, whose making was stopped`)
    const done = await this.#lookAgain(row, place)
    return done.ok ? { outcome: 'made', checkout: { ...done.checkout, notes: ['Making it was stopped part way; it is whole now.', ...done.checkout.notes] }, base: null } : declined(done.why)
  }

  async #relink(row: CheckoutRow, place: Place, checkout: SpaceCheckout, links: Extract<Links, { reason: 'moved' }>): Promise<CheckoutOutcome> {
    if (checkout.folder !== row.folder && this.deps.rows.knows(checkout.folder)) return declined(`${checkout.folder} is another space’s folder, so nothing was changed.`)
    const put = relink(checkout.folder, links, row.folder)
    if (!put.ok) return declined(put.why)
    if (checkout.folder !== row.folder) this.deps.rows.movedTo(row.id, checkout.folder)
    this.deps.log?.(`kehikko: put the link of the worktree ${checkout.folder} right, after a move`)
    const now = { ...row, folder: checkout.folder }
    const looked = await this.#look(now, place)
    if (looked.ok && looked.checkout.state === 'unfinished' && looked.links.ok) return this.#finish(now, place, looked.checkout, looked.links.entry)
    const done = await this.#lookAgain(now, place)
    return done.ok ? { outcome: 'kept', checkout: { ...done.checkout, notes: ['It or the project was moved; the link between them is right again.', ...done.checkout.notes] }, base: null } : declined(done.why)
  }

  /** Its folder is not there. Made again from its branch, or when that is gone too (its work merged, or was taken away) from the base on a new branch — unless git still holds the folder, which may only be away. */
  async #remake(row: CheckoutRow, place: Place, listed: readonly Worktree[]): Promise<CheckoutOutcome> {
    const { main } = place.repository
    if (listed.some((one) => one.folder === row.folder)) {
      return declined(`The folder of this space’s worktree (${row.folder}) is not there, and git still holds it. Put it back if you moved it; if it was deleted, run git worktree prune in ${main} and try again: its branch ${row.branch} is kept.`)
    }
    const problem = placeProblem(main)
    if (problem) return declined(problem)
    const folder = join(containerOf(main).container, basename(row.folder))
    if (isThere(folder)) return declined(`There is already something at ${folder} that Kehikot did not make, so nothing was made.`)
    const tip = await branchCommit(this.#git, main, row.branch)
    const based = tip ? null : await this.#base(place)
    if (based && !based.ok) return declined(based.why)
    const base = based?.ok ? based.base : null
    const fits = await this.#fits(place, tip ?? base!.commit)
    if (!fits.ok) return declined(fits.why)
    const named = tip ? { ok: true as const, branch: row.branch } : await this.#newBranch(place, listed, row.branch)
    if (!named.ok) return declined(named.why)
    const { branch } = named
    if (folder !== row.folder && !this.deps.rows.movedTo(row.id, folder)) return declined(`${folder} is another space’s folder, so nothing was made.`)
    const said = tip ? `Its folder was gone, and was made again from its branch ${row.branch}.` : `Its folder and its branch ${row.branch} were gone: it was made again on a new branch, ${branch}, from ${base!.branch}.`
    if (branch !== row.branch) this.deps.rows.onBranch(row.id, branch)
    return this.#put({ ...row, folder, branch }, place, { from: tip ? null : base!.commit, base, notes: [said, ...this.#notes(place, folder, fits.facts)], fresh: false })
  }

  /** Whose each is, for the list of a project's checkouts: those of the spaces it has now. */
  ownedIn(project: Pick<Project, 'uid' | 'path'>): { space: string; repository: string; folder: string; branch: string }[] {
    if (!project.uid) return []
    const rows = this.deps.rows.of(project.uid)
    if (!rows.length) return []
    const tree = spaceTree(project.path)
    return rows.flatMap(({ space, repository, folder, branch }) => (space !== null && nodeAt(tree, space.split('/')) ? [{ space, repository, folder, branch }] : []))
  }
}

/** How a row's worktree stands, from what the disk and git say. */
function standing(row: CheckoutRow, folder: string, links: Links, listed: readonly Worktree[]): Pick<SpaceCheckout, 'state' | 'why'> {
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

/* ---- the page's way to it ---- */

/**
 * `POST /host/spaces/checkout` — `{ project, space, repository?, from? }`: the space's worktree, made when
 * there is none. The page's alone: it writes outside the project and runs git. Nobody names a folder, a branch
 * or a commit, so any other key is refused.
 */
export const SPACE_CHECKOUT_ROUTES = {
  checkout: { method: 'POST', path: '/host/spaces/checkout', pageOnly: true },
} as const satisfies RouteTable

const askBody = z
  .object({
    project: z.number().int().positive(),
    space: spaceIdsSchema,
    repository: z.string().min(1).max(255).optional(),
    from: z.enum(CHECKOUT_FROM).optional(),
    /** The person was told the project is past its limit of folders, and pressed for one more. */
    beyond: z.literal(true).optional(),
  })
  .strict()

const BODY_MAX = 16 * 1024

export interface SpaceCheckoutRouteDeps {
  checkouts: Pick<SpaceCheckouts, 'spaceCheckout'>
  /** This request may take as long as a checkout does. */
  patient(request: Request): void
}

export function spaceCheckoutDesk({ checkouts, patient }: SpaceCheckoutRouteDeps): Desk {
  return routes(SPACE_CHECKOUT_ROUTES, {
    checkout: async (request) => {
      const text = await request.text().catch(() => '')
      let body: unknown = null
      try {
        body = text.length > BODY_MAX ? null : JSON.parse(text)
      } catch {
        /* Not JSON. */
      }
      const got = askBody.safeParse(body)
      if (!got.success) return json({ error: 'A worktree is asked for with one project and one of its spaces, and the repository where there are several.' }, 400)
      patient(request)
      const { project, space, repository, from, beyond } = got.data
      return json({ ok: true, result: await checkouts.spaceCheckout(project, space, { repository, from, by: 'person', ...(beyond ? { beyond } : {}) }) })
    },
  })
}
