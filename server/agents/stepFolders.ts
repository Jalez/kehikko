import { realpathSync } from 'node:fs'

import { LIMITS, ROOT_SPACE_NAME, moduleFolder, nodeAt, partIdFor, plainWords, spaceIdFor, stepOfCall, type ServicesCallResult, type SpaceNode, type TaskStep } from 'kehikot-module-protocol'
import type { PublishedPlans } from 'kehikot-module-protocol/serve'
import { allPlans as readPlans } from '../projects/treeReaders.ts'

import { START_SAYS, STEP_SAYS, type StepCheckout, type StepOffer } from '../../src/shared/serviceCalls.ts'
import { CHECKOUT_SAYS, type CheckoutFound, type CheckoutOutcome } from '../../src/shared/spaceCheckout.ts'
import { folderSource } from '../projects/content.ts'
import type { Project } from '../projects/projects.ts'
import type { SpaceCheckouts } from '../projects/spaceCheckout.ts'
import type { SpaceCheckoutRows } from '../projects/spaceCheckoutRows.ts'
import { editSpaces, spaceTree, type SpaceEdit, type SpaceEdited } from '../projects/spaces.ts'
import type { SpacePlanKeys } from '../projects/spacePlanKeys.ts'

/**
 * A start for a step of a module's plan (`services.call` of `agent.tasks.start` with `step`, protocol 2.117.0)
 * works in a space of its OWN, under the step's space, and in that space's worktree: a space has at most one,
 * so a second piece of work is a sub-space and never a second worktree in one space.
 *
 *  - `read`: the step the call names, held to the CALLING module's own published plan (`stepOfCall`). A step that
 *    plan has not is declined in words. No step: a start as before, in the project folder.
 *  - `offer`: what the dialog shows — the space (made already by an earlier start on the step, or the one that would
 *    be), and its worktree as `SpaceCheckouts.find` says it, which makes nothing.
 *  - `place`: after Start only. The space, made once per step (the spaces' plan keys, `space_plan_keys`) and the same
 *    one for every later start while it is there. Nothing is checked out: the start works in the project folder.
 *  - `makeIn`: its worktree, the first time the conversation asks (`my_worktree`, `worktreeOnDemand.ts`), through
 *    `SpaceCheckouts.spaceCheckout`, THE one maker, which keeps one that is there and holds a repository for one
 *    making at a time. A project with no repository of its own has none, which is said.
 *
 * The step's space is the step's part under its epic, or the epic itself for a step of the whole epic. Its own
 * space is named after the step's title; the person may rename or move it, and it is still the step's.
 */

export interface StepFolderDeps {
  projectById(id: number): Project | null
  checkouts: Pick<SpaceCheckouts, 'find' | 'spaceCheckout'>
  rows: Pick<SpaceCheckoutRows, 'get'>
  spaces: SpacePlanKeys
  /** Every module's published plans in a project (`readPlans`). */
  plans?(root: string): readonly PublishedPlans[]
  /** THE writer of a project's spaces (`editSpaces`). */
  edit?(root: string, edit: SpaceEdit): SpaceEdited
  /** How many files are changed and not committed in a folder (`changedIn`), or null when git cannot say. */
  changed?(folder: string): Promise<number | null>
}

/** A step as a start is for it: the step, its title in the plan, and the step's own space. */
export interface StepAt {
  step: TaskStep
  title: string
  /** The space the step is filed in: its part, or its epic. */
  under: string[]
}

/** Where a start is filed (`place`, `placeIn`): its space, and nothing checked out. */
export interface StepPlaced {
  ok: true
  space: string[]
}

/** What `makeIn` had: the space, and its worktree with the row that keeps it; `checkout` null: the project has no repository. */
export interface StepMade {
  ok: true
  space: string[]
  checkout: { id: number | null; folder: string; branch: string; outcome: 'made' | 'kept' } | null
}

type Read = { ok: true; at: StepAt | null } | { ok: false; result: ServicesCallResult }

/** How long the space's name may be: a space is called something of one line. */
const NAME_MAX = LIMITS.TITLE

export class StepFolders {
  /** One making of a step's space at a time in this host: two starts at once make one space. */
  readonly #making = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: StepFolderDeps) {}

  #plans(root: string): readonly PublishedPlans[] {
    return (this.deps.plans ?? readPlans)(root)
  }

  #edit(root: string, edit: SpaceEdit): SpaceEdited {
    return (this.deps.edit ?? editSpaces)(root, edit)
  }

  /** The step a call's body names, as this host takes it, or null for none. Reads the plan; makes nothing. */
  read(project: number, module: string, body: Record<string, unknown>): Read {
    if (body.step === undefined) return { ok: true, at: null }
    const at = this.deps.projectById(project)
    const own = at ? this.#plans(at.path).find((one) => (one.module ?? folderSource(one.folder)) === module || one.folder === folderOf(module)) : undefined
    const read = stepOfCall(body, module, own?.epics ?? null)
    if (!read.ok) return read
    if (read.step === null || !own || !at) return { ok: true, at: null }
    const step = read.step
    const planned = own.epics[step.epic]!.steps.find((one) => one.id === step.id)!
    const tree = spaceTree(at.path)
    const under = planned.part && nodeAt(tree, [step.epic, planned.part]) ? [step.epic, planned.part] : [step.epic]
    if (!nodeAt(tree, under)) return { ok: false, result: { outcome: 'declined', why: STEP_SAYS.noSpace, answer: null } }
    if (under.length >= LIMITS.SPACE_DEPTH) return { ok: false, result: { outcome: 'declined', why: STEP_SAYS.deep(LIMITS.SPACE_DEPTH), answer: null } }
    return { ok: true, at: { step, title: nameOf(planned.title, step.id), under } }
  }

  /** The step's own space as it stands: the one made for it, while it is there. */
  #had(project: Project, at: StepAt, tree: readonly SpaceNode[]): string[] | null {
    const had = project.uid ? this.deps.spaces.get(project.uid, at.step) : null
    return had && nodeAt(tree, had) ? had : null
  }

  /** What the dialog shows. Makes nothing: the space is described as it would be made, and its worktree by `find`. */
  async offer(projectId: number, at: StepAt): Promise<StepOffer> {
    const project = this.deps.projectById(projectId)
    const tree = project ? spaceTree(project.path) : []
    const had = project ? this.#had(project, at, tree) : null
    const ids = had ?? [...at.under, idFor(tree, at.under, at.title)]
    const found = await this.deps.checkouts.find(projectId, ids, undefined, had === null)
    return { title: at.title, space: { ids, names: namesOf(tree, ids, at.title), there: had !== null }, checkout: await this.#said(found, project) }
  }

  async #said(found: CheckoutFound, project: Project | null): Promise<StepCheckout> {
    if (found.outcome === 'declined') return found.why === CHECKOUT_SAYS.noRepository ? { outcome: 'no-git', why: found.why } : found
    if (found.outcome === 'found') {
      const { folder, branch, state, why, changed, notes } = found.checkout
      return { outcome: 'found', folder, branch, ready: state === 'ready', why, changed, notes }
    }
    const dirty = project ? await this.#dirty(project.path) : null
    return { outcome: 'none', folder: found.folder, branch: found.branch, base: found.base, notes: [...(dirty ? [dirty] : []), ...offerSaid(found), ...found.notes] }
  }

  /** What is changed in the project's own folder and not committed is not in a worktree made from the base: said. */
  async #dirty(root: string): Promise<string | null> {
    const real = (() => {
      try {
        return realpathSync.native(root)
      } catch {
        return null
      }
    })()
    const changed = real && this.deps.changed ? await this.deps.changed(real).catch(() => null) : null
    return changed ? `${changed === 1 ? 'A file is' : `${changed} files are`} changed in the project folder and not committed: the worktree starts without ${changed === 1 ? 'it' : 'them'}.` : null
  }

  /**
   * What the dialog shows for a start in a space that is there (protocol 2.138.0, one start path): the space and its
   * worktree as `SpaceCheckouts.find` says it. Makes nothing. Root is the project itself, whose folder it works in.
   */
  async offerIn(projectId: number, space: readonly string[]): Promise<StepOffer> {
    const project = this.deps.projectById(projectId)
    const tree = project ? spaceTree(project.path) : []
    const ids = [...space]
    if (ids.length === 0) return { title: ROOT_SPACE_NAME, space: { ids, names: [], there: true }, checkout: { outcome: 'no-git', why: ROOT_SAYS } }
    const found = await this.deps.checkouts.find(projectId, ids, undefined, false)
    return { title: nodeAt(tree, ids)?.name || ids.at(-1)!, space: { ids, names: namesOf(tree, ids, ids.at(-1)!), there: true }, checkout: await this.#said(found, project) }
  }

  /**
   * THE one maker of a space's worktree (protocol 2.138.0), through `SpaceCheckouts.spaceCheckout`, the same at every
   * depth, asked on demand: by the conversation that is about to change files (`my_worktree`), never by a start. Root
   * is the project itself: nothing is made, and work there is done in the project folder. A project with no repository
   * of its own has none (`checkout` null); every other way it cannot be made is said.
   */
  async makeIn(projectId: number, space: readonly string[], by: string, onBranch?: string, beyond = false): Promise<StepMade | { ok: false; why: string }> {
    const project = this.deps.projectById(projectId)
    if (!project?.uid) return { ok: false, why: CHECKOUT_SAYS.unknown }
    const ids = [...space]
    if (ids.length === 0) return { ok: true, space: [], checkout: null }
    if (!nodeAt(spaceTree(project.path), ids)) return { ok: false, why: 'That space is not in the project’s tree now.' }
    /* `onBranch`: stacked on the blocker's unmerged branch (host slice H2); a worktree there already is kept as it is. */
    const got: CheckoutOutcome = await this.deps.checkouts.spaceCheckout(projectId, ids, { by, ...(onBranch ? { onBranch } : {}), ...(beyond ? { beyond } : {}) })
    if (got.outcome === 'declined') return got.why === CHECKOUT_SAYS.noRepository ? { ok: true, space: ids, checkout: null } : { ok: false, why: got.why }
    const { folder, branch, repository } = got.checkout
    const row = this.deps.rows.get(project.uid, ids, repository)
    return { ok: true, space: ids, checkout: { id: row?.id ?? null, folder, branch, outcome: got.outcome } }
  }

  /**
   * Where a start is filed, had after Start (worktree on demand): the space it names, which must be there, or a step's
   * own space, made once. Root is the project itself. NOTHING is checked out here: a start works in the project folder,
   * and its space's worktree is made by `makeIn` the first time its conversation asks (`my_worktree`,
   * `server/agents/worktreeOnDemand.ts`). A space that only reads, plans or writes through Kehikot never has one.
   */
  async place(projectId: number, at: StepAt): Promise<StepPlaced | { ok: false; why: string }> {
    const project = this.deps.projectById(projectId)
    if (!project?.uid) return { ok: false, why: `Nothing was started: ${CHECKOUT_SAYS.unknown}` }
    const space = await this.#space(project, at)
    return space.ok ? { ok: true, space: space.ids } : space
  }

  /** A start in a space that is there: filed in it, nothing made. Root is the project itself. */
  async placeIn(projectId: number, space: readonly string[]): Promise<StepPlaced | { ok: false; why: string }> {
    const project = this.deps.projectById(projectId)
    if (!project?.uid) return { ok: false, why: `Nothing was started: ${CHECKOUT_SAYS.unknown}` }
    const ids = [...space]
    if (ids.length && !nodeAt(spaceTree(project.path), ids)) return { ok: false, why: START_SAYS.noSpace }
    return { ok: true, space: ids }
  }

  /** The step's own space: the one it has while it is there, else made now, once, however many ask at once. */
  async #space(project: Project & { uid: string | null }, at: StepAt): Promise<{ ok: true; ids: string[] } | { ok: false; why: string }> {
    const key = `${project.uid}\n${at.step.module}\n${at.step.epic}\n${at.step.id}`
    const before = this.#making.get(key) ?? Promise.resolve()
    const mine = before.then(() => this.#spaceNow(project, at))
    const held = mine.catch(() => null)
    this.#making.set(key, held)
    try {
      return await mine
    } finally {
      if (this.#making.get(key) === held) this.#making.delete(key)
    }
  }

  #spaceNow(project: Project, at: StepAt): { ok: true; ids: string[] } | { ok: false; why: string } {
    const had = this.#had(project, at, spaceTree(project.path))
    if (had) return { ok: true, ids: had }
    const done = this.#edit(project.path, { create: { parent: at.under, name: at.title } })
    if (done.outcome !== 'changed' || !done.path) return { ok: false, why: `Nothing was started: a space for the step could not be made. ${done.why}`.trim() }
    this.deps.spaces.set(project.uid!, at.step, done.path)
    return { ok: true, ids: done.path }
  }
}

/** Root's folder is the project's own: it has no worktree beside it, and a start there works in the project folder. */
const ROOT_SAYS = 'Root is the project itself: work there is done in the project’s own folder, not in a worktree.'

const folderOf = (module: string): string | null => {
  try {
    return moduleFolder(module)
  } catch {
    return null
  }
}

/** A space's name from a step's title: one line, as it is read, within the length a name may have. */
function nameOf(title: string, id: string): string {
  const line = plainWords(title).replace(/\s+/g, ' ').trim()
  return (line || id).slice(0, NAME_MAX)
}

/** The id the space would be made with: as `editSpaces` makes one, a part's under an epic and a space's deeper. */
function idFor(tree: readonly SpaceNode[], under: readonly string[], name: string): string {
  if (under.length === 1) return partIdFor(name, nodeAt(tree, under)?.children.map((one) => one.id) ?? [])
  return spaceIdFor(name, tree)
}

/** A path by the names the person gave, the last one the step's when it is not made yet. */
function namesOf(tree: readonly SpaceNode[], ids: readonly string[], last: string): string[] {
  return ids.map((_one, at) => nodeAt(tree, ids.slice(0, at + 1))?.name ?? (at === ids.length - 1 ? last : ids[at]!))
}

/** The branch of a space above with commits the base has not: offered elsewhere, never taken by a start. */
function offerSaid(found: Extract<CheckoutFound, { outcome: 'none' }>): string[] {
  const { offer } = found
  if (!offer) return []
  return [`The branch of the space above, ${offer.branch}, has ${offer.ahead === 1 ? 'a commit' : `${offer.ahead} commits`} the base has not; it starts from the base all the same.`]
}
