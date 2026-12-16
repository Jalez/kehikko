import type { Database } from 'bun:sqlite'
import type { z } from 'zod'
import {
  linkKey,
  linkRefusal,
  eachSpace,
  mapSpaces,
  sameSpace,
  spaceAt,
  spaceStateOf,
  spaceTurnOf,
  spaceLinkCallRefusal,
  spaceLinkOwnerRefusal,
  spacesLinkParams,
  spacesLinkResult,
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
import { editSpaceLinks, readSpaceLinks, readSpaceLinksView, stackedOf, type LinkEdit } from '../projects/spaceLinks.ts'
import { eachStateNode, plansOf, readSpaceStates, sessionsBySpace } from '../projects/spaceStates.ts'
import { rootSections, spaceTreeView } from '../projects/spaces.ts'
import { alsoUnderSaid } from '../projects/spaceParents.ts'
import { spaceStepsOf } from '../projects/spaceSteps.ts'
import { SpacePlanKeys } from '../projects/spacePlanKeys.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { familyOnce } from '../../src/shared/orchestrator.ts'

/**
 * The spaces' map answered to a module (protocol 2.132.0, `space-map.ts`): `spaces.tree`, `spaces.links`,
 * `spaces.states`, `spaces.link` and `spaces.parent`, from what the host already holds and through its one writers —
 * `spaceTreeView`, `readSpaceLinks` / `editSpaceLinks`, `readSpaceStates` for the states, `LinkMarks` for who made an agent's link,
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
export type EditWho = { kind: 'person' } | AgentWho
/** An agent's conversation, by its module and session id: whose an agent's link is. */
export type AgentWho = { kind: 'agent'; module: string; session: string }
/** One edit of a link, as `spaces.link` takes it (protocol 2.132.0). */
export type SpacesLinkParams = z.infer<typeof spacesLinkParams>

export interface SpaceMapDeps {
  db: Database
  /** The Inbox's open entries for a project. */
  entries(project: number): readonly Entry[]
  /** Whose turn each step of an epic is (`steps.status`'s own cache). */
  turns?(root: string, epic: string): Promise<StepsStatusResult | null>
  /** Protocol 2.138.0: whose turn each loose step of a space's plans is, at any depth (`steps.status { space }`). */
  spaceTurns?(root: string, space: readonly string[]): Promise<StepsStatusResult | null>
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
    /*
     * One answer per version of the tree and the same kehikot and finished spaces, shared by every asker (#625): a
     * module asked twice a second, and each answer walked every space for its kehikko (p50 639 ms on the person's
     * project). Never change what this returns. A project the store does not keep is worked out each time.
     */
    const finished = this.#finished(project)
    const said = JSON.stringify([project.id, memory, theirs.map((one) => [one.id, one.key, one.name]), finished])
    return spaceStore.derive(project.path, `spaces.tree\n${said}`, () => this.#treeNow(project, memory, theirs, finished))
  }

  #treeNow(project: Project, memory: ReturnType<SpaceKehikot['all']>, theirs: Canvas[], finished: string[][]): SpacesTreeResult {
    const said = (canvas: Canvas | null, own: boolean): SpaceKehikko | null =>
      canvas?.key ? { key: canvas.key, name: canvas.name, id: canvas.id, own } : null
    const kehikkoOf = (key: string): SpaceKehikko | null => {
      const own = rememberedIn(memory, project.id, key, theirs)
      if (own) return said(own, true)
      return said(kehikkoOfSpace(memory, project.id, key, theirs) ?? theirs[0] ?? null, false)
    }
    const held = spaceTreeView(project.path)
    /* Protocol 2.158.0: each space's sections and the section of its parent it is in, Root's beside the tree; (2.159.0)
       its summary, null for a space that has none. */
    const tree = mapSpaces(held, (node, path, children: SpaceMapNode[]): SpaceMapNode => ({
      id: node.id,
      name: node.name,
      /* Protocol 2.159.0 (#675): the other parents it is listed under, those that name a space; the protocol's `rooted` shows it under each. */
      ...alsoUnderSaid(held, node, path),
      kehikko: kehikkoOf(path.join('/')),
      sections: (node as HeldNode).sections?.map((one) => ({ ...one })) ?? [],
      section: (node as HeldNode).section ?? null,
      summary: (node as HeldNode).summary ?? null,
      children,
    }))
    return { tree, finished, holds: holdsOf(held), root: { kehikko: kehikkoOf(NO_SPACE), sections: rootSections(project.path) } }
  }

  /** `spaces.links`: every link with whose it is, and every plan's order between spaces. */
  links(root: string): SpacesLinksResult | null {
    const project = this.projectAt(root)
    if (!project) return null
    /* The shared read (`readSpaceLinksView`), not a copy of the whole file per read (#611); each edge has its own arrays. */
    const read = readSpaceLinksView(project.path)
    const edges: SpaceEdge[] = []
    if (read.ok) {
      const stacked = stackedOf(read.file)
      const marks = project.uid ? new Map(new LinkMarks(this.deps.db).all(project.uid).map((one) => [one.key, one])) : new Map()
      for (const link of read.file.links) {
        const key = linkKey(link)
        const mark = link.by ? marks.get(key) : undefined
        edges.push({
          key,
          from: [...link.from],
          to: [...link.to],
          kind: link.kind,
          source: 'link',
          at: link.at,
          by: link.by ? { ...link.by } : null,
          session: mark?.session ?? null,
          why: mark?.why ?? null,
          stacked: stacked.has(key),
          plan: null,
        })
      }
    }
    const tree = spaceTreeView(project.path)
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
    const nodes = eachStateNode(map.nodes).filter((node) => !node.ghost)
    const asked = space ? [...space] : null
    const sessions = asked ? sessionsBySpace(this.deps.entries(project.id)) : null
    const named = new Map(nodes.map((node) => [node.key, node.name]))
    const stateOf = new Map(nodes.map((node) => [node.key, node.state]))
    const now = new Date(this.deps.now?.() ?? Date.now()).toISOString()
    /* The children of the space asked about, by their home paths: its own and those listed under it from elsewhere (#675). */
    const kids = asked ? new Set((familyOnce(spaceTreeView(root), asked)?.children ?? []).map((child) => child.ids.join('/'))) : null
    const states: SpaceStateRow[] = nodes.map((node) => {
      const row: SpaceStateRow = { space: node.path, state: node.state, why: node.why, watched: node.watched ?? 0, parent: node.parent ?? null, finished: [...finished].some((key) => node.key === key || node.key.startsWith(`${key}/`)), turn: null, turnWhy: '', left: node.left ?? null }
      /*
       * Protocol 2.138.0: whose turn each CHILD of the space asked about is (a step is a child space), at any depth, Root
       * included — the one rule (`spaceTurnOf`) over the child's own facts its planners keep (`own.marked`, `own.aside`),
       * the conversations placed in it, and the blocks links into it that are not done.
       */
      if (!kids?.has(node.path.join('/'))) return row
      /* From the store (`plansUnder`), not a walk of each child's subtree on the disk per read (#611). */
      const own = spaceStore.plansUnder(root, node.path).filter((one) => sameSpace(one.ids, node.path) && one.own).map((one) => one.own!)
      const live = sessions?.get(node.key) ?? []
      const holds = map.edges.filter((edge) => edge.kind === 'blocks' && edge.to === node.key && stateOf.get(edge.from) !== 'done').map((edge) => named.get(edge.from) ?? edge.from)
      const turn = spaceTurnOf({
        own: { marked: own.find((one) => one.marked)?.marked, aside: own.find((one) => one.aside)?.aside },
        refs: [],
        runs: live.map((state) => ({ state: state === 'stalled' ? 'waits' : state, at: now })),
        holds,
      })
      /* Its state and why stay the map's (the same rule over the same facts, worked out once in `readSpaceStates`). */
      return { ...row, turn: turn.turn, turnWhy: turn.why }
    })
    /*
     * The plans' steps of the space asked about, at any depth (protocol 2.134.0; 2.138.0 any depth), in plan order, each
     * naming that space as its parent: one a start made a space of is that child space (its row's state and why); one
     * not started yet is loose, its state from its turn (`steps.status { space }`).
     */
    const steps: SpaceStepRow[] = []
    if (asked) {
      const status = this.deps.spaceTurns ? await this.deps.spaceTurns(root, asked).catch(() => null) : null
      const keys = new SpacePlanKeys(this.deps.db)
      for (const step of spaceStepsOf(root, asked) ?? []) {
        const had = project.uid ? keys.get(project.uid, { module: step.module, epic: asked[0] ?? '', id: step.id }) : null
        const child = had ? states.find((row) => sameSpace(row.space, had)) : undefined
        if (child) {
          steps.push({ top: asked[0] ?? '', parent: asked, module: step.module, id: step.id, title: step.title, after: [...step.after], space: child.space, plan: this.deps.nameOf(step.module), state: child.state, why: child.why })
          continue
        }
        /* Its turn as `steps.status` works it out; asked of nothing, the one rule over what holds it: the steps it comes after that are not done. */
        const holds = step.after.filter((id) => steps.find((one) => one.id === id && one.module === step.module)?.state !== 'done')
        const turn = status?.steps.find((one) => one.module === step.module && one.id === step.id) ?? spaceTurnOf({ own: { marked: step.marked ?? undefined, aside: step.aside ?? undefined }, refs: [], runs: [], holds })
        const said = spaceStateOf({ sessions: [], turn: turn.turn, waitsFor: [] })
        steps.push({ top: asked[0] ?? '', parent: asked, module: step.module, id: step.id, title: step.title, after: [...step.after], space: null, plan: this.deps.nameOf(step.module), state: said.state, why: turn.why || said.why })
      }
    }
    return { states, root: { parent: this.deps.rootParent?.(project) ?? null }, steps }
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
    const tree = spaceTreeView(project.path)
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
    return this.byAgent(by.project, parsed.data, { kind: 'agent', module: by.module!, session: sessionIdOf(by.conversation, token!) }, by)
  }

  /**
   * An agent's edit of the links, whichever way it came — a module's server (`fromServer`) or the door's `link_spaces`:
   * held while the parent that started its conversation is stopped, made as the agent's (`edit`), and, when it is a
   * parent's own link below it in the same project, logged with Take back. `here`: the conversation's place, when known.
   */
  byAgent(project: Project, params: SpacesLinkParams, who: AgentWho, here: Here | null): SpacesLinkResult {
    const held = here ? (this.deps.parentRefusal?.(here) ?? null) : null
    if (held) return declined(held)
    const done = this.edit(project, params, who)
    if (done.outcome === 'changed' && params.act === 'add' && here && here.project.id === project.id) this.deps.linkedBy?.(here, { from: [...params.from], to: [...params.to], kind: params.kind })
    return done
  }

  /** `spaces.parent`: the person's switch, from the page on their press. */
  parent(project: Project, raw: unknown): SpacesParentResult {
    const parsed = spacesParentParams.safeParse(raw ?? {})
    if (!parsed.success) return { outcome: 'declined', why: 'spaces.parent names a space ([] for the project itself) and runs: true or false.', mark: null }
    const { space, runs } = parsed.data
    if (space.length && !spaceAt(spaceTreeView(project.path), space)) return { outcome: 'declined', why: `There is no space ${space.join('/')} in this project.`, mark: null }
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
