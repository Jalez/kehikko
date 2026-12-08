import type { Database } from 'bun:sqlite'
import {
  linkKey,
  linkRefusal,
  mapSpaces,
  spaceAt,
  spaceLinkCallRefusal,
  spaceLinkOwnerRefusal,
  spacesLinkParams,
  spacesLinkResult,
  eachSpace,
  spacesParentParams,
  type ParentMark,
  type SpaceEdge,
  type SpaceLink,
  type SpaceLinkBy,
  type SpacesLinkResult,
  type SpacesLinksResult,
  type SpacesParentResult,
  type SpacesStatesResult,
  type SpaceStateRow,
  type SpacesTreeResult,
  type SpaceKehikko,
  type SpaceMapNode,
  type SpaceStepRow,
  type StepsStatusResult,
} from 'kehikot-module-protocol'

import type { Entry } from '../../src/shared/inbox.ts'
import { NO_SPACE, kehikkoOfSpace, rememberedIn } from '../../src/shared/spaceKehikot.ts'
import { listCanvases, type Canvas } from '../projects/canvases.ts'
import { SpaceKehikot } from '../projects/spaceKehikot.ts'
import { ownsHeld, type HeldNode } from '../../src/shared/spaceHeld.ts'
import { sessionIdOf } from '../messages/agentMessages.ts'
import type { Here } from '../messages/doorPlaces.ts'
import { FinishedSpaces } from '../projects/checkoutCare.ts'
import { LinkMarks } from '../projects/linkMarks.ts'
import { listProjects, type Project } from '../projects/projects.ts'
import { editSpaceLinks, readSpaceLinks, stackedOf, type LinkEdit } from '../projects/spaceLinks.ts'
import { eachStateNode, placeSteps, planStepsOf, plansOf, readSpaceStates, type StateNode } from '../projects/spaceStates.ts'
import { spaceTree } from '../projects/spaces.ts'

/**
 * The spaces' map answered to a module (protocol 2.132.0, `space-map.ts`): `spaces.tree`, `spaces.links`,
 * `spaces.states`, `spaces.link` and `spaces.parent`, from what the host already holds and through its one writers —
 * `spaceTree`, `readSpaceLinks` / `editSpaceLinks`, `readSpaceStates` for the states, `LinkMarks` for who made an agent's link,
 * and the parent spaces' own switch. No storage of its own.
 *
 * ## Whose an edit is
 *
 * `edit` takes who it is for from its caller, never from the params: the person's (`/host/spaces/edit`, a page-only
 * route the page reaches only on their fresh press in the module's frame) or an agent's (`fromServer`, a module's server
 * passing the place token of the conversation it acts for). An agent's link is signed with that conversation's module,
 * marked with the conversation and why, paced per conversation and per project (one map, `paces`), held
 * to `linkRefusal`, and never removes, keeps or takes back the person's link. The person's is theirs: no `by`, no pace.
 */

/** How many links one conversation may change in an hour, and one project in a day (an agent's links through a module's server). */
export const LINKS_PER_SESSION_HOUR = 20
export const LINKS_PER_PROJECT_DAY = 200
const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Who an edit is for: the person, or an agent's conversation (its module and session id). */
export type EditWho = { kind: 'person' } | { kind: 'agent'; module: string; session: string }

export interface SpaceMapDeps {
  db: Database
  /** The Inbox's open entries for a project. */
  entries(project: number): readonly Entry[]
  /** Whose turn each step of an epic is (`steps.status`'s own cache). */
  turns?(root: string, epic: string): Promise<StepsStatusResult | null>
  /** A module as the person reads it. */
  nameOf(module: string): string
  /** Parent spaces' open watches, by the space key each names. */
  watched?(project: number): ReadonlyMap<string, number>
  /** The parent spaces and whether each runs its sub-spaces, by key. */
  parents?(project: number): ReadonlyMap<string, ParentMark>
  /** The project itself as a parent of the top-level spaces; null when it says nothing. */
  rootParent?(project: Project): ParentMark | null
  /** The person's switch of one space's running of its sub-spaces (`[]`: the project). */
  setOff?(project: Project, space: string[], off: boolean): { ok: true } | { ok: false; why: string }
  /** Every page showing the project's map reads it again. */
  mapChanged(project: number): void
  /** The link changes counted, by `session:<id>` and `project:<id>`. */
  paces?: Map<string, number[]>
  /** The place a token names, as its module's record says now. */
  resolve?(token: string): Promise<{ here: Here | null }>
  /**
   * Parent spaces (protocol 2.128.0): why an agent's edit is refused for the conversation `here` names — a run of a
   * stopped parent's tree acts on nothing — or null; and, after an agent's link was added, the parent's log of it
   * (with Take back), when the conversation is a parent's and the link is below it.
   */
  parentRefusal?(here: Here): string | null
  linkedBy?(here: Here, link: { from: string[]; to: string[]; kind: 'blocks' | 'shares' }): void
  now?(): number
}

export const SPACE_MAP_SAYS = {
  noProject: 'This call is standing in no project, so it has no spaces.',
  elsewhere: 'Nothing was changed: that conversation is in another project than the one the question names.',
  noLink: 'There is no such link; nothing changed.',
  notBlocks: 'Only a blocks link is stacked: a shares link makes nothing wait.',
} as const

const keyPath = (key: string): string[] => key.split('/').filter(Boolean)
const done = (outcome: 'changed' | 'unchanged', key: string | null, why = ''): SpacesLinkResult => spacesLinkResult.parse({ outcome, why, key })
const declined = (why: string, key: string | null = null): SpacesLinkResult => spacesLinkResult.parse({ outcome: 'declined', why, key })

export class SpaceMap {
  constructor(private readonly deps: SpaceMapDeps) {}

  /** The project at a folder, as this host holds it; null when it holds none there. */
  projectAt(root: string | null): Project | null {
    if (!root) return null
    const found = listProjects(this.deps.db).find((one) => one.path === root) ?? null
    return found && !found.missing ? found : null
  }

  #finished(project: Project): string[][] {
    return project.uid ? [...new FinishedSpaces(this.deps.db).of(project.uid)].map(keyPath).filter((one) => one.length > 0) : []
  }

  /**
   * `spaces.tree`: the tree at every depth, each space with the one kehikko it uses (protocol 2.134.0: its own, else
   * the nearest above it with one, else the project's first — `kehikkoOfSpace`, the rule the page and the jump use),
   * and the finished spaces.
   */
  tree(root: string): SpacesTreeResult | null {
    const project = this.projectAt(root)
    if (!project) return null
    const memory = new SpaceKehikot(this.deps.db).all()
    const theirs = listCanvases(this.deps.db).filter((one) => one.project === project.id)
    const said = (canvas: Canvas | null, own: boolean): SpaceKehikko | null =>
      canvas?.key ? { key: canvas.key, name: canvas.name, id: canvas.id, own } : null
    const kehikkoOf = (key: string): SpaceKehikko | null => {
      const own = rememberedIn(memory, project.id, key, theirs)
      if (own) return said(own, true)
      return said(kehikkoOfSpace(memory, project.id, key, theirs) ?? theirs[0] ?? null, false)
    }
    const held = spaceTree(project.path)
    const tree = mapSpaces(held, (node, path, children: SpaceMapNode[]): SpaceMapNode => ({ id: node.id, name: node.name, kehikko: kehikkoOf(path.join('/')), children }))
    return { tree, finished: this.#finished(project), holds: holdsOf(held), root: { kehikko: kehikkoOf(NO_SPACE) } }
  }

  /** `spaces.links`: every link with whose it is, and every plan's order between spaces. */
  links(root: string): SpacesLinksResult | null {
    const project = this.projectAt(root)
    if (!project) return null
    const read = readSpaceLinks(project.path)
    const edges: SpaceEdge[] = []
    if (read.ok) {
      const stacked = stackedOf(read.file)
      const marks = project.uid ? new Map(new LinkMarks(this.deps.db).all(project.uid).map((one) => [one.key, one])) : new Map()
      for (const link of read.file.links) {
        const key = linkKey(link)
        const mark = link.by ? marks.get(key) : undefined
        edges.push({
          key,
          from: link.from,
          to: link.to,
          kind: link.kind,
          source: 'link',
          at: link.at,
          by: link.by ?? null,
          session: mark?.session ?? null,
          why: mark?.why ?? null,
          stacked: stacked.has(key),
          plan: null,
        })
      }
    }
    const tree = spaceTree(project.path)
    const plans = plansOf(this.deps.db, project, tree, this.deps.nameOf)
    const seen = new Set<string>()
    for (const edge of plans.edges) {
      const key = `plan:${edge.from.join('/')}>${edge.to.join('/')}`
      if (seen.has(key)) continue
      seen.add(key)
      const step = plans.steps?.find((one) => one.space.join('/') === edge.to.join('/'))
      const module = step?.plan.split('/')[0] ?? null
      edges.push({ key, from: [...edge.from], to: [...edge.to], kind: 'blocks', source: 'plan', at: null, by: null, session: null, why: null, stacked: false, plan: module ? this.deps.nameOf(module) : null })
    }
    return { edges, off: read.ok ? null : read.why }
  }

  /** `spaces.states`: every space's state, worked out now; the steps' turns only for the top-level space `space` is in. */
  async states(root: string, space?: readonly string[]): Promise<SpacesStatesResult | null> {
    const project = this.projectAt(root)
    if (!project) return null
    const map = await readSpaceStates(
      {
        db: this.deps.db,
        project,
        entries: this.deps.entries(project.id),
        nameOf: this.deps.nameOf,
        ...(this.deps.turns ? { turns: this.deps.turns } : {}),
        ...(this.deps.watched ? { watched: this.deps.watched } : {}),
        ...(this.deps.parents ? { parents: this.deps.parents } : {}),
      },
      space?.length ? [space[0]!] : [],
    )
    const finished = new Set(map.finished ?? [])
    const all = eachStateNode(map.nodes)
    const states: SpaceStateRow[] = all
      .filter((node) => !node.ghost)
      .map((node) => ({ space: node.path, state: node.state, why: node.why, watched: node.watched ?? 0, parent: node.parent ?? null, finished: [...finished].some((key) => node.key === key || node.key.startsWith(`${key}/`)) }))
    return { states, root: { parent: this.deps.rootParent?.(project) ?? null }, steps: space?.length ? this.#steps(project, space[0]!, all) : [] }
  }

  /**
   * The plans' steps of one top-level space, started or not (protocol 2.134.0), in plan order: each with the space
   * a start made for it (null: a ghost, not started) and the state the map worked out for its node.
   */
  #steps(project: Project, top: string, nodes: readonly StateNode[]): SpaceStepRow[] {
    const tree = spaceTree(project.path)
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    return placeSteps(this.deps.db, project.uid, tree, top, planStepsOf(project.path, top)).flatMap((one) => {
      const node = byKey.get(one.key)
      if (!node) return []
      return [{ top, module: one.step.module, id: one.step.id, title: one.step.title, after: [...one.step.after], space: one.space, plan: this.deps.nameOf(one.step.module), state: node.state, why: node.why }]
    })
  }

  /** Whether this conversation, or this project, changed too many links lately: the words, or null. The door's rule. */
  #paced(project: Project, session: string): string | null {
    const paces = this.deps.paces
    if (!paces) return null
    const now = this.deps.now?.() ?? Date.now()
    const mine = (paces.get(`session:${session}`) ?? []).filter((at) => now - at < HOUR)
    const ours = (paces.get(`project:${project.id}`) ?? []).filter((at) => now - at < DAY)
    if (mine.length >= LINKS_PER_SESSION_HOUR) return `You changed ${LINKS_PER_SESSION_HOUR} links in the last hour; ask the person before more.`
    if (ours.length >= LINKS_PER_PROJECT_DAY) return `Agents changed ${LINKS_PER_PROJECT_DAY} links in this project today; ask the person before more.`
    return null
  }

  #counted(project: Project, session: string): void {
    const paces = this.deps.paces
    if (!paces) return
    const now = this.deps.now?.() ?? Date.now()
    for (const key of [`session:${session}`, `project:${project.id}`]) paces.set(key, [...(paces.get(key) ?? []).filter((at) => now - at < DAY), now])
  }

  /**
   * One edit of the links, for the person or an agent (`who`, from where the call came). Params as `spacesLinkParams`
   * parsed them; the token is the caller's business and already spent on `who`.
   */
  edit(project: Project, raw: unknown, who: EditWho): SpacesLinkResult {
    const parsed = spacesLinkParams.safeParse(raw ?? {})
    if (!parsed.success) return declined(`That is not an edit of a link: ${parsed.error.issues[0]?.path.join('.') || 'params'} — ${parsed.error.issues[0]?.message ?? 'malformed'}.`)
    const { act, from, to, kind, stacked } = parsed.data
    const agent = who.kind === 'agent' ? who : null
    const read = readSpaceLinks(project.path)
    if (!read.ok) return declined(read.why)
    const key = linkKey({ from, to, kind })
    const link = read.file.links.find((one) => linkKey(one) === key) ?? null
    const owner = spaceLinkOwnerRefusal(act, link, agent !== null)
    if (owner) return declined(owner, key)
    const why = (parsed.data.why ?? '').replace(/\s+/g, ' ').trim()

    const write = (edit: LinkEdit): SpacesLinkResult => {
      if (agent) {
        const slow = this.#paced(project, agent.session)
        if (slow) return declined(slow, key)
      }
      const wrote = editSpaceLinks(project.path, edit)
      if (wrote.outcome === 'declined') return declined(wrote.why, key)
      if (wrote.outcome === 'unchanged') return done('unchanged', key)
      if (agent) this.#counted(project, agent.session)
      const marks = project.uid ? new LinkMarks(this.deps.db) : null
      if (project.uid && marks) {
        if ('remove' in edit || 'keep' in edit) marks.forget(project.uid, key)
        if ('add' in edit && agent && wrote.link) marks.mark(project.uid, linkKey(wrote.link), agent.module, agent.session, why || null)
      }
      this.deps.mapChanged(project.id)
      return done('changed', key)
    }

    if (act === 'stack' || act === 'unstack' || (act === 'add' && stacked !== undefined && link)) {
      if (!link) return done('unchanged', key, SPACE_MAP_SAYS.noLink)
      if (link.kind !== 'blocks') return declined(SPACE_MAP_SAYS.notBlocks, key)
      return write({ stack: key, on: act === 'add' ? stacked === true : act === 'stack' })
    }
    if (act === 'remove' || act === 'take-back') return link ? write({ remove: key }) : done('unchanged', key, SPACE_MAP_SAYS.noLink)
    if (act === 'keep') return link ? write({ keep: key }) : done('unchanged', key, SPACE_MAP_SAYS.noLink)

    /* add */
    const tree = spaceTree(project.path)
    const ask = { from, to, kind }
    const refused = linkRefusal(read.file.links, plansOf(this.deps.db, project, tree, this.deps.nameOf), tree, ask)
    if (refused === 'Already linked so; nothing changed.') return done('unchanged', key, refused)
    if (refused) return declined(refused, key)
    const by: SpaceLinkBy | undefined = agent ? { module: agent.module, name: this.deps.nameOf(agent.module) } : undefined
    const added: SpaceLink = { from, to, kind, at: new Date(this.deps.now?.() ?? Date.now()).toISOString(), ...(by ? { by } : {}) }
    return write({ add: added, ...(stacked !== undefined ? { stacked } : {}) })
  }

  /**
   * `spaces.link` from a module's SERVER: an agent's, for the conversation its token names (`spaceLinkCallRefusal`).
   * `asked`: the project the question names, when it does; it must be the conversation's.
   */
  async fromServer(raw: unknown, asked: { named: boolean; project: string | null }): Promise<SpacesLinkResult> {
    const parsed = spacesLinkParams.safeParse(raw ?? {})
    if (!parsed.success) return declined(`That is not an edit of a link: ${parsed.error.issues[0]?.path.join('.') || 'params'} — ${parsed.error.issues[0]?.message ?? 'malformed'}.`)
    const token = parsed.data.token
    const found = token && this.deps.resolve ? await this.deps.resolve(token).catch(() => ({ here: null })) : { here: null }
    const here = found.here?.via === 'token' && found.here.module ? found.here : null
    const refused = spaceLinkCallRefusal({ kind: 'server', placed: here !== null }, parsed.data)
    if (refused) return declined(refused)
    const by = here!
    if (asked.named && asked.project !== by.project.path) return declined(SPACE_MAP_SAYS.elsewhere)
    if (by.project.missing) return declined(SPACE_MAP_SAYS.noProject)
    const held = this.deps.parentRefusal?.(by) ?? null
    if (held) return declined(held)
    const done = this.edit(by.project, parsed.data, { kind: 'agent', module: by.module!, session: sessionIdOf(by.conversation, token!) })
    if (done.outcome === 'changed' && parsed.data.act === 'add') this.deps.linkedBy?.(by, { from: [...parsed.data.from], to: [...parsed.data.to], kind: parsed.data.kind })
    return done
  }

  /** `spaces.parent`: the person's switch, from the page on their press. */
  parent(project: Project, raw: unknown): SpacesParentResult {
    const parsed = spacesParentParams.safeParse(raw ?? {})
    if (!parsed.success) return { outcome: 'declined', why: 'spaces.parent names a space ([] for the project itself) and runs: true or false.', mark: null }
    const { space, runs } = parsed.data
    if (space.length && !spaceAt(spaceTree(project.path), space)) return { outcome: 'declined', why: `There is no space ${space.join('/')} in this project.`, mark: null }
    const before = this.#markOf(project, space)
    if (before === (runs ? 'on' : 'off')) return { outcome: 'unchanged', why: '', mark: before }
    if (!this.deps.setOff) return { outcome: 'declined', why: 'This host was not given the parent spaces’ switch.', mark: before }
    const set = this.deps.setOff(project, [...space], !runs)
    if (!set.ok) return { outcome: 'declined', why: set.why, mark: before }
    this.deps.mapChanged(project.id)
    return { outcome: 'changed', why: '', mark: this.#markOf(project, space) }
  }

  #markOf(project: Project, space: readonly string[]): ParentMark | null {
    if (!space.length) return this.deps.rootParent?.(project) ?? null
    return this.deps.parents?.(project.id).get(space.join('/')) ?? null
  }
}

/**
 * Protocol 2.136.0, `spaces.tree`'s `holds`: every space that holds an epic or a part as its own, and which, so a
 * module moving its epic-keyed data into the tree files each where it is now (`spaceOfHeld`), moved spaces included.
 */
export function holdsOf(tree: readonly HeldNode[]): { path: string[]; epic: string; part?: string }[] {
  return eachSpace(tree).flatMap(({ path }) => {
    const held = ownsHeld(tree, path)
    return held ? [{ path, epic: held.epic, ...(held.part !== undefined ? { part: held.part } : {}) }] : []
  })
}
