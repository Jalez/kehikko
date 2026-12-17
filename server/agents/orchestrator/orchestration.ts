import { randomBytes } from 'node:crypto'
import {
  AGENT_TASK_CALL_BRIEF_MAX,
  LIMITS,
  ORCHESTRATION,
  findSpace,
  linkKey,
  orchestrationStepSchema,
  sameSpace,
  strictlyBelowAny,
  watchRefusal,
  watchRemoveSchema,
  watchSchema,
  watchUntil,
  nodeOf,
  type OrchestratorWatch,
  type ActivityItem,
  type PlanSpaceEdge,
  type SkillPrefix,
  type SpaceNode,
  type SpaceStep,
  type ParentMark,
} from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import { startActNow, startActSaid, startPendingSaid } from './startAct.ts'
import { namesOf } from './spaceNames.ts'
import { spaceArgOf, spaceNamed } from '../../../src/shared/spaceAddress.ts'
import {
  PARENT_ACT_LISTED_MS,
  SUB_SPACES_WORDS,
  familyOnce,
  rootedOnce,
  parentActItem,
  subSpacesShapeOf,
  type SubSpacesAsk,
  type SubSpacesShape,
  type LiveConversation,
  type ParentCaller,
  type ParentChange,
  type ParentLine,
  type ParentsView,
  type StopRun,
} from '../../../src/shared/orchestrator.ts'
import { keyOf as nodeKey, ROOT_SPACE_NAME } from '../../../src/shared/spaces.ts'
import type { StartsRule } from '../../../src/shared/serviceCalls.ts'
import { sessionIdOf } from '../../messages/agentMessages.ts'
import { spaceStore } from '../../base/spaceStore.ts'
import { spaceOfRecord, type Here } from '../../messages/doorPlaces.ts'
import { isKehikotAct, undoKehikkoAct } from '../../projects/kehikotTidy.ts'
import type { Project } from '../../projects/projects.ts'
import { linkTakenBack } from './takeBackLink.ts'
import { closeRunBy, closeTakenBack } from './closeRun.ts'
import type { AgentStarts, Seen } from '../agentStarts.ts'
import type { ParentOf, ServiceCalls } from '../serviceCalls.ts'
import { SUB_SPACE_DRIVEN } from '../../../src/shared/subSpaceRule.ts'
import type { ParentRow, ParentStore, QueuedStart } from './store.ts'
import { NOT_PLACED, PARENT_SAYS } from './parentSays.ts'
import { heldLines, type HeldReads } from './heldReads.ts'
import { heldSaid, holderOf } from './spaceHold.ts'
import { liveIndexOf } from './liveIndex.ts'
import { orchestrationRead } from './orchestrationRead.ts'
import { briefKey, restartRefusal, stalledNow } from './restartRefusal.ts'
import { cancelQueued, requeued } from './cancelStart.ts'

/**
 * Parent spaces, the host's half (protocol 2.128.0, 2.129.0): the parent space runs its sub-spaces, and nothing is
 * chosen or called an orchestrator. A space's conversation reports to its parent space's conversation and asks it
 * about the work; a parent works its sub-spaces through with the person. The project is the ROOT space (`[]`, named as
 * the project): a conversation placed at the project with no space is the parent of the top-level spaces.
 *
 * ## Who is a parent
 *
 * ONE rule, the same at the root and at every depth, decides both who is woken as a space's parent and who may use
 * the parent tools: `#claim` takes a door call's conversation as its space's parent, and `parentConversation` says
 * which live conversation that is. A conversation is a space's parent when the person or a parent space placed it
 * there — by the token its module was given (`via: 'token'`, the module's own record, which only the person and a
 * parent's start move) — in a space that has sub-spaces (or a top-level space, whose plan's steps become its
 * sub-spaces, or the root while the project has spaces), unless the person switched that space's running off. A place
 * the conversation named itself with `set_my_place`, or one Kehikot set by itself for a conversation that had none
 * (`settle` in `server/agents/placeRoutes.ts`, for a side job such as adoption), never makes one: such a conversation
 * gets no parent tools AND no parent wakes. The conversation a parent's news goes to is the one last seen claiming the
 * space so, while it is live there; never merely the newest conversation placed there. A run a parent started is of
 * that parent's tree (`tree`), however deep, and the guard holds it to the "never" list
 * (`server/mcp/orchestratorGuard.ts`); placed by its token in a space with sub-spaces, it is that space's parent too.
 *
 * ## What a parent may do, over its own subtree only
 *
 * `watch`, `read_orchestration`: each target strictly below its own space through any parent (`strictlyBelowAny`, #675), never a sibling, its own
 * parent or another branch; refusals are words. `start_in_space` is held to the ONE start guard every start meets
 * (`ServiceCalls.parent`): its own space or one in its subtree, in that space's worktree. Parent powers are ADDED to a conversation the person
 * talks to: nothing ordinary is taken from it.
 *
 * ## Stop
 *
 * The person's press, per parent, on the page alone: its conversation told at once (`SUB_SPACES_WORDS.stoppedTold`, as
 * Start tells it), its queue emptied, its watches ended, every run of its tree held
 * (their lines say so), and each run's module asked to stop it where it offers `agent.tasks` `stop`. While stopped,
 * no message reaches its tree or comes from it (`withheld`) and its tree's acting door calls are refused; its own
 * parent tools refuse. Resume is the person's press too, and so is Start sub-spaces in a space's header: its running
 * switched on and resumed, and its conversation told it may start work again — the starts are still its own, through
 * `start_in_space`, under the person's limits and the never-list.
 *
 * ## Its acts are items of the Inbox
 *
 * Every act (a start, a link, a watch, an answer, a cancel of a queued start) is kept in `parent_log` with what puts it back, and said as an item
 * of the host's own list `kehikko.orchestrator` (`parentActItem`): in the parent space's place, for a day, with Take
 * back on the item (`inbox.undo`). Taken back, it leaves the Inbox at once. `read_orchestration` reads the same items.
 */

export interface OrchestrationDeps {
  store: ParentStore
  /** Take back put a space's kehikko back: the pages read each space's kehikko again. */ swapped?(): void
  starts: AgentStarts
  calls: Pick<ServiceCalls, 'parent' | 'stopTree' | 'unstopTree'>
  projectById(id: number): Project | null
  /** The person's rule for agents starting agents (Settings › Conversations): Never stops everything. */
  rule(): StartsRule
  /** A project's spaces, as the tree every module reads. */
  tree(root: string): readonly SpaceNode[]
  /** The Inbox's open entries of a project: whose conversations are live where. */
  entries(project: number): readonly Entry[]
  nameOf(module: string): string
  /** Something of a project's parents changed: every page reads it again. */
  changed(project: number): void
  /** One line for the host log. */
  log?(line: string): void
  /** An acting door call of a parent's came: the watcher counts it against that parent's idle wakes (`watch.ts`). */
  acted?(parent: number): void
  /** The host's own Inbox list of parents (`PARENT_INBOX_MODULE`), said whole: their acts and the watcher's lines. */
  inbox?(project: number, items: ActivityItem[]): void
  /** `hostSay`: the host's word to one session (Start sub-spaces tells the space's conversation). */
  say?(project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string }
  /** A project's "after" edges between spaces (blocks links and plans' order, `spaces.links`): how a space's sub-spaces are chained. None when absent. */
  edges?(project: Project): readonly PlanSpaceEdge[]
  /** How an agent module's program spells a skill (`skillPrefixOf` of its manifest), or null when it does not say. */
  skillPrefixOf?(module: string): SkillPrefix | null
  held?: HeldReads
  /** A start the person pressed on the host's page (`ServiceCalls.byHost`): a conversation with the kehikko's agent in a space. */
  startIn?(ask: { project: number; kehikko: string | null; space: readonly string[]; title: string; brief: (agent: { module: string; name: string }) => string }): Promise<{ ok: true; agent: { module: string; name: string } } | { ok: false; why: string }>
}

/** Where a door call stands with parent spaces (`ParentCaller`). */
export type Caller = ParentCaller

/** What a tool says back, as the door's tools do (`Answer` in `server/mcp/door.ts`). */
export interface Answer {
  text: string
  failed: boolean
}

/* The refusals' words (`NOT_PLACED`, `PARENT_SAYS`) are their own file; re-exported for those that read them here. */
export { PARENT_SAYS }

const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

/** Whether a space is a parent: the root while the project has spaces, a top-level space (its plan's steps are its sub-spaces), or a space with sub-spaces. */
export function isParentSpace(tree: readonly SpaceNode[], ids: readonly string[]): boolean {
  /* Root is a node like any other: a parent while it has spaces. On the tree rooted once (`rootedOnce`): rooted again per call, the space states, the view's marks and the watch,
     which ask it of every space, copied the tree once per space and grew the host past a gigabyte (#611). */
  const node = nodeOf(rootedOnce(tree), ids)
  return node !== null && (ids.length === 1 || node.children.length > 0)
}

/**
 * The live conversation a parent's news goes to, by THE rule (see the essay): the one last seen claiming the space
 * (`#claim`, recorded on its row), while it is live there and the person did not switch the space off; else none.
 * Never the newest conversation that merely happens to be placed there. Pure, so the watcher's tests use it as is.
 */
export function parentConversationOf(row: Pick<ParentRow, 'off' | 'module' | 'session'>, live: readonly { module: string; session: string }[]): { module: string; session: string } | null {
  if (row.off || !row.module || !row.session) return null
  const session = row.session.slice(0, LIMITS.SHOW_ID)
  return live.find((one) => one.module === row.module && one.session.slice(0, LIMITS.SHOW_ID) === session) ?? null
}

/** The space a door call's conversation is in: its record's, or the root (`[]`) for one placed at the project with no space. */
export const spaceOfHere = (here: Pick<Here, 'space' | 'epic' | 'parts'>): string[] => (here.space && here.space.length ? [...here.space] : (spaceOfRecord({ epic: here.epic, parts: here.parts }) ?? []))

export { SUB_SPACE_DRIVEN }

/** What my_place says under a space's sub-spaces: it delegates (the person's decision; the protocol's `delegateLine`). */
export const DELEGATE_SAYS =
  SUB_SPACE_DRIVEN
  + ' Delegate: work that fits one of these sub-spaces goes to its conversation (start_in_space, or send_message to a live one) with a brief for just that task, rather than being done here or by your own subagents; when none fits and the work is substantial, create one with edit_space and start it there; do small glue yourself. Each reports back to you.'

/** What a parent's conversation was last told of its chain is kept under this prefix (`next-up:<next path>`, `#done`, `#none`; `watch.ts`). */
export const NEXT_UP_TOLD = 'next-up:'

export class Orchestration {
  readonly #draining = new Set<number>()
  /** The watcher's own lines of each project's list (the hour's cap), said with the acts. */
  readonly #lines = new Map<number, ActivityItem[]>()

  constructor(private readonly deps: OrchestrationDeps) {
    if (deps.inbox) deps.store.onLog = (parent) => {
      const row = deps.store.get(parent)
      if (row) this.sayInbox(row.project)
    }
  }

  /* ---- the Inbox ---- */

  /** One parent's acts as Inbox items: the last day's, not taken back, newest first. */
  #acts(project: Project, row: ParentRow): ActivityItem[] {
    const since = this.deps.store.now() - PARENT_ACT_LISTED_MS
    const names = this.#names(project, row.space)
    return this.deps.store
      .logged(row.id, 50)
      .filter((one) => one.takenBack === null && one.at >= since)
      .map((one) => parentActItem(startActNow(one, this.deps.starts), row.space, names))
  }

  /** The list said whole: every parent's acts, then the watcher's lines. */
  sayInbox(projectId: number): void {
    const project = this.deps.projectById(projectId)
    if (!project || !this.deps.inbox) return
    const acts = this.deps.store.all(projectId).flatMap((row) => this.#acts(project, row))
    this.deps.inbox(projectId, [...acts, ...(this.#lines.get(projectId) ?? [])])
  }

  /** The watcher's lines (`watch.ts`, the hour's cap), said with the acts. */
  lines(projectId: number, items: ActivityItem[]): void {
    this.#lines.set(projectId, items)
    this.sayInbox(projectId)
  }

  /* ---- who ---- */

  /** A parent by its row, as `ServiceCalls` needs it: on, the person's limits, and the topmost running parent above. */
  of(parent: number): ParentOf | null {
    const row = this.deps.store.get(parent)
    if (!row) return null
    const settings = this.deps.store.settings(row.project)
    return { on: !row.off && row.stoppedAt === null, atWork: settings.atWork, startsAnHour: settings.startsAnHour, depth: settings.depth, top: this.#top(row.project, row.space), space: [...row.space] }
  }

  /** The topmost parent above a space, itself included, whose running is not switched off: what a start counts under. */
  #top(project: number, space: readonly string[]): string[] {
    for (let n = 0; n <= space.length; n += 1) {
      const above = space.slice(0, n)
      if (!this.deps.store.find(project, above)?.off) return above
    }
    return [...space]
  }

  /**
   * THE rule's door half (see the essay): whether a door call's conversation is its space's parent — placed by its
   * token (by the person, or by a parent's start), in a parent space, not switched off. One that is becomes the
   * conversation the space's news goes to (`parentConversation`). `who` and every parent tool ask this, and nothing
   * else, so the one woken as a parent is the one that may act as one.
   */
  #claim(here: Here | null | undefined): { ok: true; project: Project; row: ParentRow; space: string[]; seen: Seen } | { ok: false; why: 'placed' | 'leaf' | 'off'; space?: string[] } {
    if (!here || here.via !== 'token' || !here.module || !here.conversation || !here.token) return { ok: false, why: 'placed' }
    const project = here.project.id
    const space = spaceOfHere(here)
    if (!isParentSpace(this.deps.tree(here.project.path), space)) return { ok: false, why: 'leaf', space }
    const had = this.deps.store.find(project, space)
    if (had?.off) return { ok: false, why: 'off', space }
    const row = had ?? this.deps.store.of(project, space)
    this.deps.store.seen(row.id, here.module, sessionIdOf(here.conversation, here.token), here.token)
    return { ok: true, project: here.project, row, space, seen: { module: here.module, conversation: here.conversation, token: here.token } }
  }

  /** Where a door call stands: the conversation of a parent space, a run of a parent's tree, or neither. */
  who(here: Here | null | undefined): Caller {
    const claimed = this.#claim(here)
    if (!here || here.via !== 'token' || !here.module || !here.conversation || !here.token) return { role: 'none' }
    const project = here.project.id
    const started = this.deps.starts.rowOf({ module: here.module, conversation: here.conversation, token: here.token })
    if (started?.parent != null) {
      const parent = this.deps.store.get(started.parent)
      return { role: 'tree', project, parent: started.parent, depth: started.depth, held: !parent || parent.stoppedAt !== null || started.stopped !== null }
    }
    if (!claimed.ok) return { role: 'none' }
    return { role: 'parent', project, parent: claimed.row.id, space: claimed.space, on: claimed.row.stoppedAt === null }
  }

  /**
   * A conversation named a place of its own with `set_my_place` (`NOT_PLACED`: no parent powers, no parent wakes): any
   * parent record that still names it by the token its call carried lets it go, Root's and every depth's alike.
   */
  released(token: string): void {
    const rows = this.deps.store.all().filter((row) => row.token === token)
    if (!this.deps.store.release(token)) return
    for (const project of new Set(rows.map((row) => row.project))) this.deps.changed(project)
  }

  /** An acting door call of a parent's came (`call` in `mcp.ts`): the watcher's backoff is reset. */
  acted(parent: number): void {
    this.deps.acted?.(parent)
  }

  /** Whether messages to or from this session are held: a run of a stopped parent's tree. */
  withheld(project: number, module: string, session: string): boolean {
    return this.deps.starts
      .since(project, 0)
      .some((one) => one.parent !== null && one.stopped !== null && one.agent.module === module && (one.conversation === session || one.handle === session || (one.conversation !== null && sessionIdOf(one.conversation, '') === session)))
  }

  /** The live conversations placed in a space (`[]`: at the project with no space), newest first, by the Inbox's open entries of their own. */
  liveIn(project: number, space: readonly string[]): { module: string; session: string }[] {
    const index = this.#batched?.project === project ? this.#batched.index : this.#liveIndex(project)
    return (index.get(nodeKey([...space])) ?? []).map((one) => ({ ...one }))
  }

  /*
   * A view asks `liveIn` once or twice per parent line, and each ask placed every live entry in the tree again
   * (`relocate`): lines × entries walks of a tree of hundreds of spaces, 7–20 % of a core on a 400-space project (#611).
   * Inside `batch` the entries are placed once, into an index by space, and every line reads it.
   */
  #batched: { project: number; index: Map<string, { module: string; session: string }[]> } | null = null

  /** `work` with the project's live conversations placed once for every `liveIn` it makes (a view, a look). Nests. */
  batch<T>(project: number, work: () => T): T {
    if (this.#batched?.project === project) return work()
    const was = this.#batched
    this.#batched = { project, index: this.#liveIndex(project) }
    try {
      return work()
    } finally {
      this.#batched = was
    }
  }

  /** Every live conversation by the key of the one space it is placed in (Root's key: placed in no space), newest first, once each (`liveIndexOf`). */
  #liveIndex(project: number): Map<string, { module: string; session: string }[]> {
    const root = this.deps.projectById(project)?.path
    return liveIndexOf(this.deps.entries(project), root ? this.deps.tree(root) : undefined)
  }

  /** The conversation a parent's news goes to, by THE rule (`parentConversationOf`); null for none. */
  conversationOf(row: ParentRow): { module: string; session: string } | null {
    return parentConversationOf(row, this.liveIn(row.project, row.space))
  }

  /** A space's parent conversation by its path (`conversationOf`); null when it has none, or no row yet. */
  parentConversation(project: number, space: readonly string[]): { module: string; session: string } | null {
    const row = this.deps.store.find(project, space)
    return row ? this.conversationOf(row) : null
  }

  /** The one conversation that speaks for a space: its parent conversation, else the newest live in it; null when nobody is. */
  spokesOf(project: number, space: readonly string[]): { module: string; session: string } | null {
    return this.parentConversation(project, space) ?? this.liveIn(project, space)[0] ?? null
  }

  /* ---- words ---- */

  #names(project: Project, ids: readonly string[]): string[] {
    return ids.length ? namesOf(this.deps.tree(project.path), ids) : [ROOT_SPACE_NAME]
  }

  #said(project: Project, ids: readonly string[]): string {
    return this.#names(project, ids).join(' › ')
  }

  #live(project: number, space: readonly string[]): LiveConversation[] {
    return this.liveIn(project, space).map((one) => ({ ...one, name: this.deps.nameOf(one.module) }))
  }

  /** One parent of a space as `my_place` says it: its name and path, and its live conversation to report to, or the person. */
  #parentLine(project: Project, parentIds: readonly string[], label: string): string {
    const parentName = parentIds.length ? `${this.#said(project, parentIds)} (${parentIds.join('/')})` : `${ROOT_SPACE_NAME}, the root space`
    const conversation = this.parentConversation(project.id, parentIds)
    const live = conversation ? { ...conversation, name: this.deps.nameOf(conversation.module) } : undefined
    if (this.deps.store.find(project.id, parentIds)?.off) return `${label}: ${parentName}. The person switched off its running of its sub-spaces: work with the person directly.`
    if (live)
      return `${label}: ${parentName}. Its conversation is ${live.name} ${live.session} (module ${live.module}): report to it with send_message when you are done or blocked, and ask it about the work. It works out with the person what only they decide.`
    return `${label}: ${parentName}. It has no live conversation now: work with the person directly.`
  }

  /**
   * The family paragraph of `my_place` (protocol 2.128.0, 2.129.0): the parent space and its live conversation (or the
   * person), and the sub-spaces with their conversations, and what this conversation may do as their parent.
   */
  familyWords(here: Pick<Here, 'project' | 'space' | 'epic' | 'parts' | 'via'>): string[] {
    const project = here.project
    const tree = this.deps.tree(project.path)
    const space = spaceOfHere(here)
    const family = familyOnce(tree, space)
    if (!family) return []
    const lines: string[] = []
    const ownName = this.#names(project, space).at(-1)!
    if (space.length === 0) lines.push(`This conversation is in the root space, called ${ROOT_SPACE_NAME}: it has no parent and works with the person directly.`)
    else {
      const others = family.alsoUnder ?? []
      lines.push(this.#parentLine(project, space.slice(0, -1), others.length ? 'Its home parent space (where its folder and worktree are)' : 'Its parent space'))
      for (const steps of others) lines.push(this.#parentLine(project, steps.map((step) => step.id), 'It is also a sub-space of'))
      if (others.length) lines.push('Report to each of these parents’ conversations, and ask either about the work; a start in this space may come from any of them, one at a time.')
      /* Its siblings at its home, so a space moved in a reorganization knows its neighbours (`reorganize.ts`). */
      const level = familyOnce(tree, space.slice(0, -1))?.children ?? []
      const siblings = level.filter((one) => one.ids.join('/') !== space.join('/'))
      lines.push(siblings.length ? `Its sibling spaces: ${siblings.map((one) => `${one.name || one.id} (${one.ids.join('/')})`).join(', ')}.` : 'It has no sibling spaces.')
    }
    if (!isParentSpace(tree, space)) {
      lines.push('It has no sub-spaces.')
      return lines
    }
    const kids = family.children.map((child) => {
      const ids = child.ids
      const count = this.liveIn(project.id, ids).length
      const forWhat = this.#forWhat(project.path, ids)
      const also = child.also ? `, also under ${ownName}; home: ${this.#said(project, ids.slice(0, -1)) || ROOT_SPACE_NAME}` : ''
      return `${child.name || child.id} (${ids.join('/')}${also}, ${count === 0 ? 'no conversation' : count === 1 ? '1 conversation' : `${count} conversations`})${forWhat ? ` — for: ${forWhat}` : ''}`
    })
    const listed = kids.length ? `Its sub-spaces: ${kids.join(', ')}.` : 'Its plan’s steps are its sub-spaces once they have spaces of their own.'
    if (this.deps.store.find(project.id, space)?.off) {
      lines.push(`${listed} The person switched off ${ownName}’s running of its sub-spaces: this conversation is an ordinary one here, and they work with the person directly.`)
      return lines
    }
    const powers =
      here.via === 'token'
        ? 'As their parent, this conversation may start work in them (start_in_space), watch them (watch) and read what is open below it (read_orchestration), and is told what they report; it works out with the person what only they decide.'
        : `Their parent is a conversation the person or a parent space placed here. ${NOT_PLACED}`
    lines.push(`${listed} ${powers}`)
    /* The person's decision (2.138.0, the protocol's `delegateLine`): a space delegates; said where its sub-spaces are listed, at every depth. */
    if (here.via === 'token') lines.push(DELEGATE_SAYS)
    return lines
  }

  /**
   * What a sub-space is for, in one line: the outcomes its planners keep as its own (`own.doneWhen`, protocol 2.138.0),
   * the open ones first, at most three. Empty when none says.
   */
  #forWhat(root: string, ids: readonly string[]): string {
    try {
      const outcomes = spaceStore
        .plansUnder(root, ids)
        .filter((one) => sameSpace(one.ids, ids))
        .flatMap((one) => one.own?.doneWhen ?? [])
      const open = [...outcomes.filter((one) => !one.done), ...outcomes.filter((one) => one.done)]
      const said = open.slice(0, 3).map((one) => one.text.replace(/\s+/g, ' ').trim()).filter(Boolean)
      return said.length ? `${said.join('; ')}${open.length > 3 ? '; …' : ''}` : ''
    } catch {
      return ''
    }
  }

  /* ---- the page ---- */

  #flat(tree: readonly SpaceNode[]): { ids: string[]; names: string[]; children: number }[] {
    const out: { ids: string[]; names: string[]; children: number }[] = []
    const walk = (nodes: readonly SpaceNode[], ids: string[], names: string[]) => {
      for (const node of nodes) {
        const here = { ids: [...ids, node.id], names: [...names, node.name], children: familyOnce(tree, [...ids, node.id])?.children.length ?? 0 } // own and listed (#675)
        out.push(here)
        walk(node.children, here.ids, here.names)
      }
    }
    walk(tree, [], [])
    return out
  }

  #atWork(project: number, parent: number): number {
    return this.deps.starts.maybeAtWork(project, parent).filter((row) => row.outcome !== 'failed').length
  }

  #line(project: Project, ids: string[], names: string[], shape: ParentLine['shape'], rows: ReadonlyMap<string, ParentRow>): ParentLine {
    const row = rows.get(ids.join('/')) ?? null
    return {
      id: row?.id ?? null,
      ids,
      names,
      shape,
      off: row?.off ?? false,
      stoppedAt: row?.stoppedAt ?? null,
      live: this.#live(project.id, ids),
      conversation: this.#parentOf(project.id, row),
      atWork: row ? this.#atWork(project.id, row.id) : 0,
      queued: row ? this.deps.store.queued(row.id).length : 0,
      watches: row ? this.deps.store.openWatches(row.id).map((one) => ({ id: one.id, about: this.#aboutSaid(project, one.about), when: one.when, why: one.why, until: one.until, log: one.log })) : [],
    }
  }

  /** A space's parent conversation for the page, by THE rule, whatever its switch says (Start switches it on). */
  #parentOf(project: number, row: ParentRow | null): LiveConversation | null {
    const one = row ? parentConversationOf({ ...row, off: false }, this.liveIn(project, row.space)) : null
    return one ? { ...one, name: this.deps.nameOf(one.module) } : null
  }

  /**
   * What Project settings › Sub-space runs, a space's header and the space picker show: the root, then every space with sub-spaces,
   * each with how its sub-spaces stand (`subSpacesShapeOf`). A space it does not list has none: its header plans them.
   */
  view(project: Project): ParentsView {
    /* One snapshot of the project's tree (`spaceStore.reading`) and one placing of its live conversations (`batch`) for
       every line: each line asks for both again (`liveIn`). */
    return spaceStore.reading(project.path, () => this.batch(project.id, () => this.#view(project)))
  }

  #view(project: Project): ParentsView {
    const tree = this.deps.tree(project.path)
    const edges = this.deps.edges?.(project) ?? []
    const parents: ParentLine[] = []
    /* How each parent's sub-spaces stand, once per version of the tree and the edges (`spaceStore.derive`, #611):
       `chainOf` walks the tree for every parent line, a few hundred times per view, and the page reads the view every
       time the Inbox or the spaces move. Filled as lines ask. */
    const shapes = spaceStore.derive(project.path, `shapes\n${JSON.stringify(edges)}`, () => new Map<string, SubSpacesShape>())
    const shapeAt = (ids: string[]) => {
      const key = nodeKey(ids)
      let shape = shapes.get(key)
      if (shape === undefined) shapes.set(key, (shape = subSpacesShapeOf(tree, edges, ids)))
      return shape
    }
    /* The project's rows read once, not a query per line (#611). */
    const rows = new Map(this.deps.store.all(project.id).map((row) => [row.space.join('/'), row]))
    const lineAt = (ids: string[], names: string[]) => this.#line(project, ids, names, shapeAt(ids), rows)
    if (tree.length) parents.push(lineAt([], [ROOT_SPACE_NAME]))
    for (const one of this.#flat(tree)) if (one.children > 0) parents.push(lineAt(one.ids, one.names))
    return { settings: this.deps.store.settings(project.id), never: this.deps.rule() === 'never', parents }
  }

  /** Every parent space of a project by its key, and whether it runs its sub-spaces (the person's switch). The root, which is no key, is apart. */
  marks(project: Project): Map<string, ParentMark> {
    const tree = this.deps.tree(project.path)
    const out = new Map<string, ParentMark>()
    /* The project's rows read once, not one query per space (#611): every read of the spaces' states asks for these. */
    const rows = new Map(this.deps.store.all(project.id).map((row) => [row.space.join('/'), row]))
    for (const ids of this.#parentSpaces(tree)) {
      const row = rows.get(ids.join('/'))
      out.set(nodeKey(ids), row?.off ? 'off' : row?.stoppedAt != null ? 'stopped' : 'on')
    }
    return out
  }

  /* Which spaces of a tree are parents, once per tree: the tree a reader is handed is the one shared view per version
     (`spaceTreeView`), and every read of the spaces' states asked it of every space again (big-projects). */
  readonly #parents = new WeakMap<readonly SpaceNode[], string[][]>()
  #parentSpaces(tree: readonly SpaceNode[]): string[][] {
    let found = this.#parents.get(tree)
    if (!found) this.#parents.set(tree, (found = this.#flat(tree).filter((one) => isParentSpace(tree, one.ids)).map((one) => one.ids)))
    return found
  }

  /** The person's limits and answering switch (Project settings › Sub-space runs), one set per project. */
  configure(project: Project, change: ParentChange): { ok: true } | { ok: false; why: string } {
    if (Object.keys(change).length) this.deps.store.setSettings(project.id, change)
    this.deps.changed(project.id)
    return { ok: true }
  }

  /** The person's switch of one space's running of its sub-spaces (the space's own menu in the picker, or `spaces.parent`). */
  setOff(project: Project, raw: unknown, off: unknown): { ok: true } | { ok: false; why: string } {
    if (typeof off !== 'boolean') return { ok: false, why: 'off is true or false.' }
    const at = this.#parentAt(project, raw)
    if (!at.ok) return at
    this.deps.store.setOff(project.id, at.ids, off)
    this.deps.changed(project.id)
    return { ok: true }
  }

  /** A parent space the page names (`[]`: Root), or why not: a space with sub-spaces, at any depth. */
  #parentAt(project: Project, raw: unknown): { ok: true; ids: string[] } | { ok: false; why: string } {
    let ids: string[] = []
    if (!(Array.isArray(raw) && raw.length === 0)) {
      const space = this.#space(project, raw)
      if (!space.ok) return space
      ids = space.ids
    }
    return isParentSpace(this.deps.tree(project.path), ids) ? { ok: true, ids } : { ok: false, why: `${this.#said(project, ids)} has no sub-spaces.` }
  }

  #aboutSaid(project: Project, about: OrchestratorWatch['about']): string {
    return 'space' in about ? this.#said(project, about.space) : `step ${about.step.id} of ${about.step.epic}`
  }

  #rowIn(project: Project, parent: unknown): ParentRow | null {
    const row = typeof parent === 'number' ? this.deps.store.get(parent) : null
    return row && row.project === project.id ? row : null
  }

  /** The person's Stop of one parent: see the essay. What each run's module said is in the answer. */
  async stop(project: Project, parent: unknown): Promise<{ ok: true; runs: StopRun[] } | { ok: false; why: string }> {
    const row = this.#rowIn(project, parent)
    if (!row) return { ok: false, why: 'That space has nothing to stop.' }
    const { store } = this.deps
    store.stop(row.id)
    store.emptyQueue(row.id)
    store.endWatches(row.id)
    /* Stopped is true from here: every open view is told now, not after each run's module has answered (up to eight
       seconds each, `askStop`), and again below with what they said. */
    this.deps.changed(project.id)
    const name = this.#said(project, row.space)
    /* Its conversation is told at once, as Start tells it: it stops handing out work now, not at its next refused start. */
    const to = this.conversationOf(row)
    const told = to ? (this.deps.say?.(project.id, to, SUB_SPACES_WORDS.stoppedTold(name)) ?? null) : null
    const runs = await this.deps.calls.stopTree(project.id, row.id, `The person stopped ${name}’s running of its sub-spaces.`)
    const toldSaid = !to ? 'no conversation to tell' : told && !told.ok ? `its conversation was not told: ${told.why}` : 'its conversation was told'
    this.deps.log?.(`kehikko: ${project.name} › ${name} was stopped running its sub-spaces; ${runs.length} run(s) held (${runs.map((one) => one.outcome).join(', ') || 'none'}); ${toldSaid}.`)
    this.deps.changed(project.id)
    return { ok: true, runs }
  }

  resume(project: Project, parent: unknown): { ok: true } | { ok: false; why: string } {
    const row = this.#rowIn(project, parent)
    if (!row) return { ok: false, why: 'That space has nothing to resume.' }
    this.deps.store.resume(row.id)
    this.#tellNextUpAgain(row.id)
    this.deps.calls.unstopTree(project.id, row.id)
    this.deps.changed(project.id)
    return { ok: true }
  }

  /**
   * The person's Start sub-spaces (`[]`: Root), from a space's header or its own menu in the space picker: ONE path.
   * Its running switched on and resumed, and its live conversation told it may start work again. It starts nothing
   * itself: the starts are the conversation's, through `start_in_space`, under the person's limits and the never-list.
   * With no live conversation, or Never, it is switched on and nobody is told; it says so.
   */
  start(project: Project, raw: unknown): { ok: true; said: string } | { ok: false; why: string } {
    const at = this.#parentAt(project, raw)
    if (!at.ok) return at
    const { ids } = at
    const name = this.#names(project, ids).at(-1)!
    const row = this.deps.store.setOff(project.id, ids, false)
    if (row.stoppedAt !== null) this.resume(project, row.id)
    else this.#tellNextUpAgain(row.id)
    this.deps.changed(project.id)
    if (this.deps.rule() === 'never') return { ok: true, said: `Switched on. ${PARENT_SAYS.never}` }
    const to = this.conversationOf(this.deps.store.get(row.id)!)
    if (!to) return { ok: true, said: `Switched on. ${SUB_SPACES_WORDS.noConversation(name)}` }
    const told = this.deps.say?.(project.id, to, SUB_SPACES_WORDS.told(this.#said(project, ids)))
    return { ok: true, said: told && !told.ok ? `Started. Its conversation was not told: ${told.why}` : 'Started. Its conversation was told it may start work in its sub-spaces.' }
  }

  /**
   * The person's Plan sub-spaces or Organize (`kind`), from a space's header (`[]`: Root): ONE path at every depth, for
   * a space with sub-spaces or none. Its conversation — the one that claimed it, else the newest live there — is told in
   * one host line to run the spaces skill, spelled as its program spells skills, and to propose the shape and wait for
   * the person's yes (`SUB_SPACES_WORDS.asked`). With no conversation there, one is started with the kehikko's agent
   * (`startIn`, the person's own start), that line its brief. It changes nothing itself. What came of it, in words, and whom it went to (`Plannings`).
   */
  async ask(project: Project, raw: unknown, kind: unknown, kehikko: unknown): Promise<import('./planning.ts').AskDone> {
    if (kind !== 'plan' && kind !== 'organize') return { ok: false, why: 'kind is plan or organize.' }
    let ids: string[] = []
    if (!(Array.isArray(raw) && raw.length === 0)) {
      const space = this.#space(project, raw)
      if (!space.ok) return space
      ids = space.ids
    }
    const name = this.#said(project, ids)
    const line = (module: string) => SUB_SPACES_WORDS.asked(kind as SubSpacesAsk, name, this.deps.skillPrefixOf?.(module) ?? null)
    const to = this.spokesOf(project.id, ids)
    if (to) {
      if (!this.deps.say) return { ok: false, why: SUB_SPACES_WORDS.noTeller }
      const told = this.deps.say(project.id, to, line(to.module))
      return told.ok ? { ok: true, said: SUB_SPACES_WORDS.askedSaid(this.deps.nameOf(to.module)), ids, name, to: { module: to.module, session: to.session }, message: told.id } : { ok: false, why: SUB_SPACES_WORDS.notTold(name, told.why) }
    }
    if (!this.deps.startIn) return { ok: false, why: SUB_SPACES_WORDS.noStarter }
    const got = await this.deps.startIn({ project: project.id, kehikko: typeof kehikko === 'string' && kehikko ? kehikko : null, space: ids, title: clip(SUB_SPACES_WORDS.askTitle(kind, name), LIMITS.TITLE), brief: (agent) => line(agent.module) })
    return got.ok ? { ok: true, said: SUB_SPACES_WORDS.startedSaid(got.agent.name), ids, name, started: got.agent.module } : got
  }

  /** Running resumed: what its conversation was told of its chain is let go, so the watcher's next look tells its next up again (`watch.ts`). */
  #tellNextUpAgain(parent: number): void {
    this.deps.store.untell(parent, this.deps.store.toldKeys(parent, NEXT_UP_TOLD))
  }

  /** The person's Take back of one act, by its id (an Inbox item's `act:<n>`): a start stops its run, a link is removed, a watch ends, a cancel queues its start again. */
  async takeBack(project: Project, id: number): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const line = this.deps.store.logById(id)
    const row = line ? this.#rowIn(project, line.parent) : null
    if (!row || !line) return { ok: false, why: 'That act is not kept any more.' }
    if (line.takenBack !== null) return { ok: false, why: 'That act was taken back already.' }
    if (line.act === 'answer') return { ok: false, why: PARENT_SAYS.noAnswerBack }
    let said = ''
    if (line.act === 'start') {
      const queued = typeof line.undo?.queued === 'number' ? line.undo.queued : null
      const start = typeof line.undo?.start === 'number' ? line.undo.start : null
      if (queued !== null && this.deps.store.dequeue(row.id, queued)) said = 'Taken out of its queue: it will not start.'
      else if (start !== null) {
        const [run] = await this.deps.calls.stopTree(project.id, row.id, 'The person took this start back.', start)
        said = run ? (run.outcome === 'stopped' ? 'Its run was stopped.' : `Its run is held: ${run.why || 'its module did not stop it.'}`) : 'Its run is not at work any more.'
      } else said = 'It had not started.'
    } else if (line.act === 'cancel') {
      const back = requeued(this.deps.store, row.id, line.undo)
      if (!back.ok) return back
      said = back.said
    } else if (line.act === 'link') {
      const done = linkTakenBack(project, this.deps.store, line)
      if (!done.ok) return done
      said = done.said
    } else if (line.act === 'watch') {
      const watch = typeof line.undo?.watch === 'string' ? line.undo.watch : null
      said = watch && this.deps.store.endWatch(row.id, watch) ? 'The watch was removed.' : 'That watch had ended.'
    } else if (line.act === 'close') said = closeTakenBack(this.deps.store.db, line)
    else if (isKehikotAct(line.act)) { said = undoKehikkoAct(this.deps.store.db, project.id, line.act, line.undo); this.deps.swapped?.() }
    this.deps.store.takenBack(id)
    /* Kept for the parent to be told once, so it does not do it again (the watcher's, protocol `taken-back`). */
    this.deps.store.addEvent(row.id, 'taken-back', { act: String(id), kind: line.act })
    this.deps.changed(project.id)
    return { ok: true, said }
  }

  /* ---- the door's tools ---- */

  #space(project: Project, raw: unknown): { ok: true; ids: string[]; names: string[] } | { ok: false; why: string } {
    const asked = spaceArgOf({ space: raw })
    if (!asked) return { ok: false, why: 'A space is named by its path of ids (["auth", "login"] or "auth/login"), by one id, or [] for Root.' }
    const found = spaceNamed(this.deps.tree(project.path), asked)
    if (!found.ok) return { ok: false, why: found.why }
    return { ok: true, ids: found.ids, names: found.path.map((one: SpaceStep) => one.name) }
  }

  /**
   * The calling conversation as a parent, for one of its tools, or why not, in words: placed by its token, in a space
   * that is a parent, not switched off, (unless only reading) not stopped.
   */
  #asParent(here: Here | null | undefined, tool: string, reading = false): { ok: true; project: Project; row: ParentRow; space: string[]; name: string; seen: Seen } | { ok: false; why: string } {
    const claimed = this.#claim(here)
    if (!claimed.ok) {
      if (!here || claimed.why === 'placed') return { ok: false, why: PARENT_SAYS.named(tool) }
      const name = this.#said(here.project, claimed.space ?? [])
      return { ok: false, why: claimed.why === 'off' ? PARENT_SAYS.off(name) : PARENT_SAYS.noSubSpaces(tool, name) }
    }
    const { project, row, space, seen } = claimed
    const name = this.#said(project, space)
    if (!reading && row.stoppedAt !== null) return { ok: false, why: PARENT_SAYS.stopped(name) }
    return { ok: true, project, row, space, name, seen }
  }

  /** `close_run`: a run this parent started that finished, never started, stalled or is unknown stops counting, with Undo in the Inbox (#737, #790). */
  closeRun(here: Here | null | undefined, _caller: Caller, args: Record<string, unknown>): Answer {
    const me = this.#asParent(here, 'close_run')
    if (!me.ok) return { text: me.why, failed: true }
    return closeRunBy({ db: this.deps.store.db, starts: this.deps.starts, store: this.deps.store, runState: (start) => this.deps.held?.runState(me.project.id, start), stalled: (row) => stalledNow(this.deps.store, this.deps.entries(me.project.id), me.row.id, row), said: (ids) => this.#said(me.project, ids), changed: () => this.deps.changed(me.project.id) }, me, args.start)
  }

  async startInSpace(here: Here | null | undefined, _caller: Caller, args: Record<string, unknown>): Promise<Answer> {
    const me = this.#asParent(here, 'start_in_space')
    if (!me.ok) return { text: me.why, failed: true }
    const { project } = me
    if (this.deps.rule() === 'never') return { text: PARENT_SAYS.never, failed: true }
    const space = this.#space(project, args.space)
    if (!space.ok) return { text: `${space.why} Nothing was started.`, failed: true }
    const title = typeof args.title === 'string' ? args.title.trim() : ''
    const brief = typeof args.brief === 'string' ? args.brief.trim() : ''
    if (!title || title.length > LIMITS.TITLE) return { text: `title is one line of at most ${LIMITS.TITLE} characters. Nothing was started.`, failed: true }
    if (!brief) return { text: 'brief says what the run is to do. Nothing was started.', failed: true }
    let step: QueuedStart['step']
    if (args.step !== undefined) {
      const read = orchestrationStepSchema.safeParse(args.step)
      if (!read.success) return { text: 'step is { module, epic, id }: a step of a plan, as its plan’s module lists it. Nothing was started.', failed: true }
      step = read.data
    }
    /* Where it works and whether it may — a step's own space made under the step's, or the space named, in this space's
       subtree — is the one start path's (`ServiceCalls.parent`, the same guard every start is held to). */
    const ask: QueuedStart = { space: space.ids, ...(step ? { step } : {}), title, brief }
    /* The same brief again while its last run is blocked on a permission prompt, or stalled, would stall the same way (#742). */
    const again = restartRefusal({ ...this.deps, entries: this.deps.entries(project.id) }, { project: project.id, parent: me.row.id, space: space.ids, title, brief }, space.names.join(' › '))
    return again ? { text: again, failed: true } : this.#start(project, me.row, me.seen, ask, space.names)
  }

  /** The brief a parent's start carries: who started it first (its parent space and that conversation), then the parent's words. */
  briefOf(project: Project, row: ParentRow, who: Pick<Seen, 'module' | 'conversation' | 'token'>, brief: string): string {
    const name = this.#said(project, row.space)
    const session = sessionIdOf(who.conversation, who.token).slice(0, LIMITS.SHOW_ID)
    const line = `Started by the conversation of your parent space ${name}${row.space.length ? '' : ', the root space'}: ${this.deps.nameOf(who.module)} ${session} (module ${who.module}). Report to it with send_message to that session (never to your own place, which it does not read) when you are done or blocked, and ask it about the work; it works out with the person what only they decide.`
    return `${line}\n\n${brief}`.slice(0, AGENT_TASK_CALL_BRIEF_MAX)
  }

  /** The words a start in `space` is refused with while another parent's run holds it (`spaceHold.ts`), or null. */
  #held(project: Project, row: ParentRow, space: readonly string[], where: string): string | null {
    const run = holderOf(this.deps.starts.maybeAtWork(project.id), space, row.id, this.liveIn(project.id, space))
    const holder = run?.parent != null ? this.deps.store.get(run.parent) : null
    return run ? heldSaid(where, run, holder ? this.#said(project, holder.space) : 'another parent') : null
  }

  async #start(project: Project, row: ParentRow, who: Seen, ask: QueuedStart, names: readonly string[], queuedId?: number): Promise<Answer> {
    const where = names.join(' › ')
    const held = this.#held(project, row, ask.space, where) // one start at a time per space, whichever parent asks (#675)
    if (held) return { text: held, failed: true }
    const got = await this.deps.calls.parent({ project: project.id, parent: row.id, who, space: ask.space, ...(ask.step ? { step: ask.step } : {}), title: ask.title, brief: this.briefOf(project, row, who, ask.brief) })
    if (got.outcome === 'started') {
      const said = startActSaid(got.row, clip(ask.title, 80), where, got.row.agent.name)
      this.deps.store.log(row.id, 'start', said, { start: got.row.id, brief: briefKey(ask.brief) })
      this.deps.changed(project.id)
      return { text: [`${said}: start ${got.row.id}.`, got.row.outcome === 'started' ? '' : startPendingSaid(got.row.agent.name), got.row.works].filter(Boolean).join(' '), failed: false }
    }
    if (got.outcome === 'limit' && queuedId === undefined) {
      const log = this.deps.store.log(row.id, 'start', `Queued “${clip(ask.title, 80)}” in ${where}`, null)
      const id = this.deps.store.enqueue(row.id, ask, log)
      if (id === null) {
        this.deps.store.takenBack(log)
        return { text: `${got.why} ${PARENT_SAYS.queueFull}`, failed: true }
      }
      this.deps.store.relog(log, `Queued “${clip(ask.title, 80)}” in ${where}`, { queued: id })
      this.deps.changed(project.id)
      return { text: `${got.why} It waits in your queue (${this.deps.store.queued(row.id).length} of ${ORCHESTRATION.QUEUED}) and starts when a limit frees.`, failed: false }
    }
    this.deps.changed(project.id)
    return { text: got.why, failed: true }
  }

  /** Start what waits in a parent's queue while its limits let it: oldest first, stopping at the first that still waits. */
  async drain(project: Project, parent: number): Promise<number> {
    if (this.#draining.has(parent)) return 0
    const row = this.deps.store.get(parent)
    if (!row || row.off || row.stoppedAt !== null || !row.module || !row.session || !row.token || this.deps.rule() === 'never') return 0
    const who: Seen = { module: row.module, conversation: row.session, token: row.token }
    this.#draining.add(parent)
    let started = 0
    try {
      for (const one of this.deps.store.queued(parent)) {
        if (this.#held(project, row, one.start.space, '')) break // held by another parent's run: it waits, as for a limit (#675)
        const got = await this.deps.calls.parent({ project: project.id, parent, who, space: one.start.space, ...(one.start.step ? { step: one.start.step } : {}), title: one.start.title, brief: this.briefOf(project, row, who, one.start.brief) })
        if (got.outcome === 'limit') break
        if (this.deps.store.dequeue(parent, one.id)) this.deps.changed(project.id) // left the queue, started or refused: news (`spaces.runs`, 2.161.0)
        if (one.log !== null) {
          this.deps.store.relog(
            one.log,
            got.outcome === 'started' ? startActSaid(got.row, clip(one.start.title, 80), this.#said(project, one.start.space), got.row.agent.name) : `Queued “${clip(one.start.title, 80)}” could not start: ${clip(got.why, 160)}`,
            got.outcome === 'started' ? { start: got.row.id, brief: briefKey(one.start.brief) } : null,
          )
        }
        if (got.outcome === 'started') started++
      }
    } finally {
      this.#draining.delete(parent)
    }
    return started
  }

  watch(here: Here | null | undefined, _caller: Caller, args: Record<string, unknown>): Answer {
    const me = this.#asParent(here, 'watch')
    if (!me.ok) return { text: me.why, failed: true }
    const { project, row } = me
    const { store } = this.deps
    if (args.remove !== undefined) {
      const read = watchRemoveSchema.safeParse(args)
      if (!read.success) return { text: 'remove names one of your open watches by its id, and nothing else.', failed: true }
      return store.endWatch(row.id, read.data.remove) ? { text: `Watch ${read.data.remove} was removed.`, failed: false } : { text: `No open watch ${read.data.remove} is yours.`, failed: true }
    }
    const read = watchSchema.safeParse(args)
    if (!read.success) {
      const issue = read.error.issues[0]
      return { text: `A watch names one space or step (about), one condition (when: done, unblocked, needs-someone, merged or report), and why in one line: ${issue?.path.join('.') || 'it'} — ${issue?.message ?? 'malformed'}. Nothing was watched.`, failed: true }
    }
    const ask = read.data
    if ('space' in ask.about) {
      const found = findSpace(this.deps.tree(project.path), { ids: ask.about.space })
      if (!found.ok) return { text: `${found.why} Nothing was watched.`, failed: true }
      if (!strictlyBelowAny(rootedOnce(this.deps.tree(project.path)), me.space, ask.about.space)) return { text: `${PARENT_SAYS.notUnder(found.path.map((one) => one.name).join(' › '), me.name)} Nothing was watched.`, failed: true }
    } else if (!(me.space.length === 0 || (me.space.length === 1 && me.space[0] === ask.about.step.epic))) {
      return { text: `${PARENT_SAYS.notUnder(`step ${ask.about.step.id} of ${ask.about.step.epic}`, me.name)} Nothing was watched.`, failed: true }
    }
    const now = store.now()
    const open: OrchestratorWatch[] = store.openWatches(row.id).map((one) => ({ id: one.id, about: one.about, when: one.when, until: one.until, fired: one.fired }))
    const refused = watchRefusal(open, ask, now)
    if (refused) return { text: refused, failed: true }
    const id = `w${randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x')}`
    const until = watchUntil(ask, now)
    const about = this.#aboutSaid(project, ask.about)
    const log = store.log(row.id, 'watch', `Watching ${about}: ${ask.when}`, { watch: id })
    store.watch(row.id, id, ask.about, ask.when, ask.why, until, log)
    this.deps.changed(project.id)
    return { text: `Watch ${id} is open until ${until}: ${about}, when ${ask.when}. It fires once, then ends. The person sees it in their Inbox and may take it back.`, failed: false }
  }

  /** Its sub-spaces and open business, in words (`orchestrationRead.ts`): each run with its session and what holds it. */
  async readOrchestration(here: Here | null | undefined, _caller: Caller): Promise<Answer> {
    const me = this.#asParent(here, 'read_orchestration', true)
    if (!me.ok) return { text: me.why, failed: true }
    const { project, row } = me
    const top = this.#top(project.id, row.space)
    /* Its budget as its wake counts it, and the reports it may read, from held state only (#689, #688). */
    const held = heldLines(this.deps.held, this.deps.starts, { project: project.id, parent: row.id, space: row.space, top, topName: top.length ? this.#said(project, top) : ROOT_SPACE_NAME, limits: this.deps.store.settings(project.id), here: here!, now: this.deps.store.now(), said: (ids) => this.#said(project, ids) })
    const ask = { ...me, held, never: this.deps.rule() === 'never', acts: this.#acts(project, row) }
    return { text: orchestrationRead(this.deps, { ...ask, about: (one) => this.#aboutSaid(project, one) }), failed: false }
  }

  /** `cancel_start` (#744): one of its own queued starts taken out before it starts, as its act with Take back (`cancelStart.ts`). */
  cancelStart(here: Here | null | undefined, _caller: Caller, args: Record<string, unknown>): Answer {
    const me = this.#asParent(here, 'cancel_start')
    if (!me.ok) return { text: me.why, failed: true }
    const done = cancelQueued(this.deps.store, me.row, (space) => this.#said(me.project, space), args)
    if (!done.failed) this.deps.changed(me.project.id)
    return done
  }

  /**
   * A link an agent's conversation added between spaces (`spaces.link` from a module's server, `answers/spaceMap.ts`):
   * when that conversation is a parent's and both ends are below it, it is logged with Take back.
   */
  linkedBy(here: Here, link: { from: readonly string[]; to: readonly string[]; kind: 'blocks' | 'shares' }): void {
    const caller = this.who(here)
    if (caller.role !== 'parent') return
    if (![link.from, link.to].every((ids) => strictlyBelowAny(rootedOnce(this.deps.tree(here.project.path)), caller.space, ids))) return
    const project = here.project
    const from = this.#space(project, [...link.from])
    const to = this.#space(project, [...link.to])
    if (!from.ok || !to.ok) return
    const key = linkKey({ from: from.ids, to: to.ids, kind: link.kind })
    this.deps.store.log(caller.parent, 'link', `Linked ${from.names.join(' › ')} ${link.kind === 'blocks' ? 'blocks' : 'shares with'} ${to.names.join(' › ')}`, { key })
    this.deps.changed(project.id)
  }

  /** Why an agent's edit of the spaces is refused for this conversation: a run of a stopped parent's tree acts on nothing. */
  editRefusal(here: Here): string | null {
    const caller = this.who(here)
    return caller.role === 'tree' && caller.held ? PARENT_SAYS.heldLink : null
  }
}
