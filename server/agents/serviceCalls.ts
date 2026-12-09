import {
  AGENT_TASKS,
  LIMITS,
  SERVICE_CALL_SAYS,
  agentTaskStartResult,
  callDeclined,
  callUnavailable,
  conversationPlaceSchema,
  inSubtree,
  nodeAt,
  placeSpaceIds,
  ROOT_SPACE_NAME,
  readServiceCall,
  prepareRefused,
  taskDraftSchema,
  type TaskDraft,
  serviceDescriptor,
  serviceRequest,
  servicesCallResult,
  agentTaskStopResult,
  tasksStop,
  tasksTake,
  STOP_SAYS,
  stopCannotNoRoute,
  stopTarget,
  type StartedRecord,
  SERVICE_CALLER_HEADER,
  SERVICE_PASS_HEADER,
  HOST_CALLER,
  type ActivityItem,
  type ConversationPlace,
  type ServiceAsker,
  type ServiceProvider,
  type ServicesCallResult,
  type TasksReportParams,
} from 'kehikot-module-protocol'
import { mintServerPass, relayServiceCall, type Relayed } from 'kehikot-module-protocol/serve'

import { taskAgentFor } from '../../src/shared/adoption.ts'
import { hold } from '../../src/shared/grants.ts'
import {
  ORCHESTRATOR_START_SAYS,
  START_LIMITS,
  START_SAYS,
  STARTS_LISTED_MS,
  STEP_SAYS,
  runsIn,
  startDetail,
  startItemId,
  startLabel,
  worksSaid,
  type StartOffer,
  type StartState,
  type StartsRule,
} from '../../src/shared/serviceCalls.ts'
import { because } from '../base/traffic.ts'
import { sessionIdOf } from '../messages/agentMessages.ts'
import type { Here } from '../messages/doorPlaces.ts'
import { phaseOf, preparedKey, type AgentStarts, type Seen, type StartRow, type TreeLimits } from './agentStarts.ts'
import { ANSWER_WITHIN_MS } from './agentSession.ts'
import type { AtWork } from './atWork.ts'
import { spaceTree } from '../projects/spaces.ts'
import type { StepAt, StepFolders, StepMade } from './stepFolders.ts'

/**
 * A module's call of another module's service, relayed by this host (`services.call`, protocol 2.116.0).
 * How a call is read, what is open and what only the host says is the protocol's (`readServiceCall`,
 * `SERVICE_OPS`); the relaying is its `relayServiceCall`, as this host's own (`vouchHost`), within its
 * bounds. What is here is this host's: who the provider is, where it is filed and works, the person's
 * yes, and the limits. Two operations are open: `agent.tasks.start`, and (2.125.0) `agent.tasks.stop` of a
 * conversation the calling module started, held to this host's record of starts. No module is named, and the caller
 * never learns which one answered.
 *
 * ## The agent is the kehikko's
 *
 * `taskAgentFor`, through `taskAgentOn`: the kehikko's primary agent, or its only one — one choice, never a second one. One that is not running is brought up (`wakeForTask`). Two that
 * can and none primary: the person is shown the cubes; a conversation is told to ask the person.
 *
 * ## From a page: the person's press, and then the host's dialog, every time
 *
 * The page holds the press (`src/host/serviceCalls.ts`) and asks what it would show (`offer`); Start in
 * the dialog is `start`. Both are reached on routes that are the page's alone (`SERVICE_CALL_ROUTES`), and
 * no MCP tool reaches either. What the dialog showed is what is sent: both read the body with the same
 * reader. The same title and brief within ten minutes is the same start, however often it is pressed.
 *
 * ## From a module's server: for a conversation, within limits, with no dialog
 *
 * `server` answers one only for the conversation a place token names. The project, the place and who
 * asked are that conversation's, whatever the call says. The limits (`START_LIMITS`, and the person's two
 * numbers, `STARTS_MOST`) are counted from the rows of `agent_starts`, so a restart forgets none of them, and
 * the person's rule (Settings › Conversations, where the numbers are) turns it off. Each leaves a line in the Inbox (`kehikko.starts`).
 *
 * What a place token proves, and does not: it names one conversation's record, and the module that issued
 * it vouches for that record at its registered address. It is not a credential. Every module whose door a
 * conversation called holds its token, and may call as that conversation at any time; and a module that
 * runs conversations can say it has ones it does not. So the limits are counted per PROJECT, not per
 * conversation or module: a module's server that forges everything it can still starts at most as many at
 * work and an hour there as the person said, each one said in the Inbox, with an agent the person chose, and none at
 * all when the person says Never. A program on this computer that does as it likes is not held by this.
 *
 * ## For a step: a space of its own, and its worktree
 *
 * A call that names a step of the calling module's plan (protocol 2.117.0) is held to that plan, and works in a
 * space of its own under the step's space, in that space's worktree (`stepFolders.ts`). The dialog shows both as
 * they are or would be, making nothing; they are made after Start (or, for a conversation, after the limits let it),
 * under the row that counts it, which says so while it lasts (`making`) and then points at the worktree's row. Only
 * an agent whose descriptor takes a folder is sent it; any other works in the project folder, and is said to. A
 * worktree that cannot be had fails the start, and nothing is sent — except in a project with no repository, which
 * has none and says so. A module's server is answered within its wait: still making, the start is accepted
 * (`pending`), and what became of it is its Inbox line.
 */

export interface ServiceCallDeps {
  starts: AgentStarts
  known(module: string): boolean
  may(module: string, capability: string): boolean
  nameOf(module: string): string
  /** The folder of a project work can be started in: one of the person's, there, and picked. Null otherwise. */
  pathOf(project: number): string | null
  /** The kehikko a key names; with none, the kehikko of `space` (none: the root space's), else the project's first (`kehikkoOf`). */
  kehikkoAt(project: number, key: string | null, space?: readonly string[]): { id: number; key: string; name: string } | null
  /** Which agent does it on a kehikko (`taskAgentOn`). */
  taskAgent(project: number, root: string, kehikko: string | null): { agent: Agent | null; choose: Agent[]; update: Agent[]; placed: boolean; kehikko?: string | null } | null
  providers(service: string, root: string): ServiceProvider[]
  originOf(module: string): Promise<string | null>
  /** Bring a module up that is not running (`agentWake.ts`), for at most so long. */
  wake(module: string, within?: number): Promise<{ ok: true } | { ok: false; why: string }>
  /** The place behind a token, as its module's record says now. */
  resolve(token: string): Promise<{ here: Here | null }>
  /** A project's id that travels, by this host's. */
  uidOf(project: number): string | null
  /** The person's rule for agents starting agents. */
  rule(): StartsRule
  /** Whether a conversation is at work now (`atWork.ts`). */
  atWork(one: { module: string; token: string; project: string }): Promise<AtWork>
  /** The whole list of what conversations started in a project: the host's own Inbox list. */
  list(project: number, items: ActivityItem[]): void
  /** A start of the person's failed with the dialog answered already: said in their Inbox. */
  failed(row: StartRow, why: string): void
  /** Something about a project's starts changed: every page reads again. */
  news(project: number): void
  /** A start for a step: its space and that space's worktree (`stepFolders.ts`). Absent: a call that names a step is declined. */
  steps?: Pick<StepFolders, 'read' | 'offer' | 'make'> & Partial<Pick<StepFolders, 'offerIn' | 'makeIn'>>
  /** The project's tree of spaces (`spaceTree`); for tests. */
  tree?(root: string): ReturnType<typeof spaceTree>
  /** How long a module's server waits while they are made (`MAKING_ANSWER_MS`); for tests. */
  makingAnswerMs?: number
  /**
   * A parent space by its row (protocol 2.128.0, `server/agents/orchestrator/`): whether its running is on, and the
   * person's limits and depth for parents with the topmost running parent above it. Absent, or null: there is none,
   * and a started conversation starts nothing further.
   */
  parentOf?(parent: number): ParentOf | null
  /**
   * Stacked starts (`watch.ts`): the unmerged branch a start a parent made in one of these
   * spaces may stand on — a blocks link into it marked so, whose blocker's run finished its turn with its change open —
   * and the blocker's row; null for none. Absent: every worktree starts from the base.
   */
  stackOn?(project: number, spaces: readonly (readonly string[])[]): { branch: string; blocker: number } | null
  /** A worktree was made on a blocker's branch: kept, so its run is told once if that change is closed unmerged. */
  stacked?(project: number, start: number, blocker: number, branch: string): void
  fetch?: typeof fetch
}

interface Agent {
  module: string
  name: string
}

/** What `taskAgentOn` reads. */
export interface TaskAgentDeps {
  providers(service: string, root: string): ServiceProvider[]
  /**
   * The agent modules placed on a kehikko of the project, in order, and its chosen primary (Kehikko
   * settings; null when none). Which of them does a task is `taskAgentFor`.
   */
  agentsOn(project: number, kehikko: string): { agents: string[]; primary: string | null; names?: Readonly<Record<string, string>>; kehikko?: string | null }
  /** The modules known to provide `agent.tasks` that are not answering now: they can, once brought up. */
  resting?(): readonly { module: string; name: string }[]
}

/**
 * Which agent does the task on that kehikko (`taskAgentFor`): its primary, its only agent module, or
 * the one that can; `choose` when two or more can and none is primary. One not running now can too
 * (`resting`): it is brought up when it is started. With NO agent module on the kehikko, the installed
 * ones that can (`placed: false`): never a dead end for want of a container. Nothing at no kehikko.
 */
export function taskAgentOn(
  deps: TaskAgentDeps,
  project: number,
  root: string,
  kehikko: string | null,
): { agent: Agent | null; choose: Agent[]; update: Agent[]; placed: boolean; kehikko: string | null } | null {
  if (!kehikko) return null
  const named = new Map<string, Agent>()
  for (const one of deps.resting?.() ?? []) named.set(one.module, { module: one.module, name: one.name })
  for (const one of deps.providers(AGENT_TASKS, root)) named.set(one.module, { module: one.module, name: one.name })
  const able = [...named.keys()]
  const on = deps.agentsOn(project, kehikko)
  const placed = on.agents.length > 0
  const pick = placed ? taskAgentFor(on.agents, able, on.primary) : taskAgentFor(able, able, null)
  /* No agent there can: the ones that might after an update (an older version, before `agent.tasks`). */
  const update = !pick.agent && !pick.choose.length ? on.agents.map((module) => ({ module, name: on.names?.[module] ?? module })) : []
  return { agent: pick.agent ? (named.get(pick.agent) ?? null) : null, choose: pick.choose.flatMap((one) => named.get(one) ?? []), update, placed, kehikko: on.kehikko ?? null }
}

/** What the starts need to know of a parent space (protocol 2.128.0). */
export interface ParentOf {
  /** Not switched off, and not stopped. */
  on: boolean
  atWork: number
  startsAnHour: number
  depth: number
  /** The topmost running parent above it (itself, or one above; `[]` the root): what its starts count under. */
  top: readonly string[]
  /** The parent space itself (`[]` the root): whose subtree its conversation starts work in (`#outside`). */
  space: readonly string[]
}

/** Where a conversation's start would be in a parent's tree: none (an ordinary one), or which parent and how deep. */
type TreeAt = { id: number; depth: number } | null

/** A start a parent's conversation asked for (`start_in_space`), as `ServiceCalls.parent` takes it. */
export interface ParentStart {
  project: number
  /** The parent space's row. */
  parent: number
  /** The parent's conversation, by its token. */
  who: Seen
  /** The space it works in, by ids. With a step, the step's own space is made under the step's (`stepFolders.ts`). */
  space: readonly string[]
  step?: { module: string; epic: string; id: string }
  title: string
  brief: string
}

/** What came of a parent's start: started (or accepted, still making), refused for a limit (it may wait in its queue), or declined. */
export type ParentStarted =
  | { outcome: 'started'; row: StartRow; why: string }
  | { outcome: 'limit'; limit: 'hour' | 'running'; why: string }
  | { outcome: 'declined'; why: string }

/** Where the person stands, as the page says it. */
export interface PageStanding {
  epic: string | null
  parts: readonly string[]
  space?: readonly string[]
}

export interface PageCall {
  module: string
  project: number
  kehikko: string | null
  /** The `services.call` params, as the module sent them. */
  params: unknown
  /** Where the person stands: where a start that names no space works (protocol 2.138.0). Absent: Root. */
  from?: PageStanding
}

type Call = Extract<ReturnType<typeof readServiceCall>, { ok: true }>
interface StartBody {
  title: string
  brief: string
}

/** How long a module's server waits here for an agent that is not running to come up: what is left of its own wait is the relay's. */
export const WAKE_FOR_CONVERSATION_MS = 3000
/** How many started conversations are asked about at once: at 60 an hour a project may have had 1440 of them in a day. */
export const ASKED_AT_ONCE = 64
/** How many starts whose conversation is not known are looked for when a conversation may be one of them: the newest. The rest stay a doubt. */
const LOOKED_FOR = 8

/** How long a module's server is kept waiting while a step's space and worktree are made: well within its own wait (`LIMITS.SERVICE_CALL_MS`). */
export const MAKING_ANSWER_MS = 4000

/** The operations this host knows how to relay: one the protocol opens later is not relayed by this one. */
const isStart = (call: Call): boolean => call.service === AGENT_TASKS && call.op === 'start'
/** 2.125.0: a module asks to stop a conversation it started. Held to this host's record of starts; never counted against the start limits. */
const isStop = (call: Call): boolean => call.service === AGENT_TASKS && call.op === 'stop'
const bodyOf = (call: Call): StartBody => call.body as unknown as StartBody

/** A start a module's server is told of while its step's worktree is still being made: accepted, and its outcome is its Inbox line. */
const ACCEPTED: ServicesCallResult = servicesCallResult.parse({ outcome: 'answered', why: '', answer: { outcome: 'started', pending: true, why: '' } })

/**
 * ONE START PATH (protocol 2.138.0): where a start works. A step's start works in the step's own space, made under the
 * step's (`step`); every other start in a space that is there (`space`): the one the call names, else the asker's own.
 * Null only for a conversation that only reads (protocol 2.126.0), which needs no worktree. A page's Start, a module's
 * call and a parent's `start_in_space` are read into this the same way, held to one guard (`#outside`) and had by one
 * maker (`#make`, through `StepFolders.makeIn`).
 */
export type StartTarget = { step: StepAt } | { space: string[] } | null

export class ServiceCalls {
  constructor(private readonly deps: ServiceCallDeps) {}

  /** Whether where a start works is made for it here: a step's start, or a space's when this host has the one maker. */
  #makes(at: StartTarget): boolean {
    if (at === null) return false
    return 'step' in at ? true : !!this.deps.steps?.makeIn
  }

  #tree(root: string): ReturnType<typeof spaceTree> {
    return (this.deps.tree ?? spaceTree)(root)
  }

  /**
   * Where a call's start works (`StartTarget`): the step it names (held to the calling module's plan), else the space
   * it names, else `own` — the space of whoever asks (the person's standing, or the conversation's place). Nothing is
   * made here.
   */
  #target(project: number, root: string, module: string, call: Call, own: readonly string[]): { ok: true; at: StartTarget } | { ok: false; result: ServicesCallResult } {
    if (call.body.prepare !== undefined) return { ok: true, at: null }
    const step = this.#step(project, module, call)
    if (!step.ok) return step
    if (step.at) return { ok: true, at: { step: step.at } }
    const named = Array.isArray(call.body.space) ? (call.body.space as string[]) : null
    /* A space the call names must be there now; the asker's own is where it stands, made or refused by the maker. */
    if (named?.length && !nodeAt(this.#tree(root), named)) return { ok: false, result: callDeclined(START_SAYS.noSpace) }
    return { ok: true, at: { space: named ?? [...own] } }
  }

  /**
   * THE GUARD every start is held to, beside the limits: a conversation starts work only in its own space's subtree
   * (`inSubtree`, Root's being everything); the person (`own` null) anywhere. A step's start is judged by the space it
   * is made under. The words, or null.
   */
  #outside(root: string, own: readonly string[] | null, at: StartTarget): string | null {
    if (own === null || at === null) return null
    const where = 'step' in at ? at.step.under : at.space
    if (inSubtree(own, where)) return null
    const tree = this.#tree(root)
    const said = (ids: readonly string[]) => (ids.length ? ids.map((_one, n) => nodeAt(tree, ids.slice(0, n + 1))?.name || ids[n]).join(' › ') : ROOT_SPACE_NAME)
    return START_SAYS.outside(said(where), said(own))
  }

  /** The step a call names, held to the calling module's plan; null for none. */
  #step(project: number, module: string, call: Call): { ok: true; at: StepAt | null } | { ok: false; result: ServicesCallResult } {
    if (call.body.step === undefined) return { ok: true, at: null }
    if (!this.deps.steps) return { ok: false, result: callDeclined(SERVICE_CALL_SAYS.noStep) }
    return this.deps.steps.read(project, module, call.body)
  }

  /** Why this agent may not be sent this start (protocol 2.126.0: one that only reads, to an agent that cannot be held to reading), or null. */
  #cannotPrepare(root: string, call: Call, agent: Agent): string | null {
    if (call.body.prepare === undefined) return null
    const provider = this.deps.providers(AGENT_TASKS, root).find((one) => one.module === agent.module)
    return prepareRefused(call.body, provider ? serviceDescriptor(AGENT_TASKS, provider.descriptor) : null, agent.name)
  }

  /** A start that only reads is marked so on its row, with the draft as the calling module's own (protocol 2.126.0): what every door is told. */
  #markPrepared(id: number, call: Call, module: string): void {
    if (call.body.prepare === undefined) return
    const draft = call.body.draft ? taskDraftSchema.safeParse({ ...(call.body.draft as object), module }) : null
    this.deps.starts.prepared(id, draft?.success ? (draft.data as TaskDraft) : null)
  }

  /** Which of these agents run in a folder they are given (`takes: ['folder']`). */
  #takes(root: string, agents: readonly Agent[]): string[] {
    return this.deps
      .providers(AGENT_TASKS, root)
      .filter((one) => agents.some((agent) => agent.module === one.module) && tasksTake(serviceDescriptor(AGENT_TASKS, one.descriptor), 'folder'))
      .map((one) => one.module)
  }

  /* ---- from a page ---- */

  /** A page's call, read again here: the capability, the operation, the body, and where it works (`#target`). */
  #pageCall(ask: PageCall): { ok: true; call: Call; root: string; target: StartTarget } | { ok: false; result: ServicesCallResult } {
    const no = (why: string) => ({ ok: false as const, result: callDeclined(why) })
    if (!this.deps.known(ask.module)) return no(START_SAYS.noModule)
    const held = hold('services.call', (capability) => this.deps.may(ask.module, capability))
    if (held.held) return no(held.why)
    const call = readServiceCall(ask.params, { kind: 'page', pressed: true })
    if (!call.ok) return call
    if (!isStart(call) && !isStop(call)) return { ok: false, result: callUnavailable(SERVICE_CALL_SAYS.none) }
    const root = this.deps.pathOf(ask.project)
    if (!root) return no(START_SAYS.noProject)
    if (isStop(call)) return { ok: true, call, root, target: null }
    /* The person may start work anywhere (`#outside` holds only a conversation); a call that names no space works where they stand. */
    const target = this.#target(ask.project, root, ask.module, call, placeSpaceIds(ask.from ?? null))
    return target.ok ? { ok: true, call, root, target: target.at } : target
  }

  /** What the dialog shows for a page's call, or what the call is answered with instead. Starts nothing, and makes nothing. */
  async offer(ask: PageCall): Promise<{ offer: StartOffer } | { result: ServicesCallResult }> {
    const read = this.#pageCall(ask)
    if (!read.ok) return { result: read.result }
    if (isStop(read.call)) {
      /* Shown in the same dialog, on the same fresh press: which conversation, whose agent, and why it is stopped. */
      const target = this.#stopTarget(ask.project, ask.module, read.call)
      if (!target.ok) return { result: target.result }
      const at = this.deps.kehikkoAt(ask.project, ask.kehikko)
      return {
        offer: {
          from: { module: ask.module, name: this.deps.nameOf(ask.module) },
          service: read.call.service,
          op: read.call.op,
          title: target.row?.title ?? target.session,
          brief: STOP_SAYS.reason,
          agent: target.row?.agent ?? null,
          choose: [],
          update: [],
          placed: true,
          at,
          folder: target.row?.folder ?? read.root,
          runs: '',
          had: null,
          step: null,
        },
      }
    }
    const { title, brief } = bodyOf(read.call)
    const at = this.deps.kehikkoAt(ask.project, ask.kehikko)
    const picked = this.deps.taskAgent(ask.project, read.root, at?.key ?? null)
    /* Protocol 2.126.0: one that only reads goes only to an agent that can be held to reading; said at once, before any dialog. */
    const cannot = picked?.agent ? this.#cannotPrepare(read.root, read.call, picked.agent) : null
    if (cannot) return { result: callDeclined(cannot) }
    const runs = runsIn(read.root)
    const target = read.target
    const had = this.deps.starts.same(ask.project, title, brief, target && 'step' in target ? target.step.step : null, preparedKey(read.call.body))
    const offered = [...(picked?.agent ? [picked.agent] : []), ...(picked?.choose ?? [])]
    const takes = this.#takes(read.root, offered)
    const step = target === null || !this.deps.steps ? null : 'step' in target ? await this.deps.steps.offer(ask.project, target.step, takes) : this.deps.steps.offerIn ? await this.deps.steps.offerIn(ask.project, target.space, takes) : null
    return {
      offer: {
        from: { module: ask.module, name: this.deps.nameOf(ask.module) },
        service: read.call.service,
        op: read.call.op,
        title,
        brief,
        agent: picked?.agent ?? null,
        choose: (picked?.choose ?? []).slice(0, LIMITS.SERVICE_PROVIDERS),
        update: (picked?.update ?? []).slice(0, LIMITS.SERVICE_PROVIDERS),
        placed: picked?.placed ?? false,
        at,
        folder: runs.folder,
        runs: runs.said,
        had: had ? this.#state(had) : null,
        step,
      },
    }
  }

  /**
   * The person pressed Start in the dialog: started with the agent it named (one it offered), at their
   * own place. Answers within `ANSWER_WITHIN_MS` with how far it got; the rest is news.
   */
  async start(ask: PageCall & { from: PageStanding; agent: string | null; again: boolean }): Promise<StartState> {
    const failed = (why: string): StartState => ({ id: 0, agent: { module: ask.agent ?? '', name: ask.agent ? this.deps.nameOf(ask.agent) : '' }, title: '', phase: 'failed', why, where: null, session: null, at: this.deps.starts.now() })
    const read = this.#pageCall(ask)
    if (!read.ok) return failed(read.result.why)
    if (isStop(read.call)) return this.#stopPressed(ask.project, ask.module, read.call)
    const at = this.deps.kehikkoAt(ask.project, ask.kehikko)
    const picked = this.deps.taskAgent(ask.project, read.root, at?.key ?? null)
    const offered = [...(picked?.agent ? [picked.agent] : []), ...(picked?.choose ?? [])]
    const agent = ask.agent ? offered.find((one) => one.module === ask.agent) : picked?.agent
    if (!agent) return failed(offered.length ? `${ask.agent ? this.deps.nameOf(ask.agent) : 'No agent'} cannot start it on this kehikko now. Open it again to choose another.` : START_SAYS.noAgent)
    const { title, brief } = bodyOf(read.call)
    const place: ConversationPlace | null = at ? { epic: ask.from.epic, parts: [...ask.from.parts], kehikko: at.key, ...(ask.from.epic && ask.from.space?.length ? { space: [...ask.from.space] } : {}) } : null
    const cannot = this.#cannotPrepare(read.root, read.call, agent)
    if (cannot) return failed(cannot)
    const target = read.target
    const { row, made } = this.deps.starts.byPerson(
      { project: ask.project, module: ask.module, asker: null, agent, title, brief, place, folder: runsIn(read.root).folder, step: target && 'step' in target ? target.step.step : null, making: this.#makes(target), prepared: preparedKey(read.call.body) },
      ask.again,
    )
    if (!made) return this.#state(row)
    this.#markPrepared(row.id, read.call, ask.module)
    let told = false
    const run = this.#go(row, read.call, { module: ask.module }, target).then(() => {
      const now = this.deps.starts.get(row.id)
      if (told && now?.outcome === 'failed') this.deps.failed(now, now.why)
      this.deps.news(row.project)
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([run, new Promise<void>((done) => (timer = setTimeout(done, ANSWER_WITHIN_MS)))])
    clearTimeout(timer)
    told = true
    return this.#state(this.deps.starts.get(row.id) ?? row)
  }

  /**
   * A start the person pressed on the host's own page, not through a module (Plan sub-spaces and Organize in a space's
   * header, `Orchestration.ask`): the same path as a page's Start — the kehikko's agent (`taskAgent`: its primary, or
   * its only one), a row made by the person (`byPerson`, so the same press twice within ten minutes is made once), the
   * space's own worktree (`#go`) — asked as this host (`HOST_CALLER`). `brief` is written for the agent picked, which
   * spells skills its own way. Answers within `ANSWER_WITHIN_MS` with the agent, or why nothing started, in words.
   */
  async byHost(ask: { project: number; kehikko: string | null; space: readonly string[]; title: string; brief: (agent: Agent) => string }): Promise<{ ok: true; agent: Agent } | { ok: false; why: string }> {
    const root = this.deps.pathOf(ask.project)
    if (!root) return { ok: false, why: START_SAYS.noProject }
    const at = this.deps.kehikkoAt(ask.project, ask.kehikko, ask.space)
    const picked = this.deps.taskAgent(ask.project, root, at?.key ?? null)
    const agent = picked?.agent
    if (!agent) return { ok: false, why: START_SAYS.unpicked(picked) }
    const space = [...ask.space]
    const brief = ask.brief(agent)
    const call = readServiceCall({ service: AGENT_TASKS, op: 'start', body: { title: ask.title, brief, space } }, { kind: 'page', pressed: true })
    if (!call.ok) return { ok: false, why: call.result.why || START_SAYS.notPut }
    const target: StartTarget = { space }
    const place: ConversationPlace | null = at ? { epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: at.key, ...(space.length ? { space } : {}) } : null
    const { row, made } = this.deps.starts.byPerson({ project: ask.project, module: HOST_CALLER, asker: null, agent, title: ask.title, brief, place, folder: runsIn(root).folder, step: null, making: this.#makes(target), prepared: null })
    if (!made) return { ok: true, agent: row.agent }
    let told = false
    const run = this.#go(row, call, { module: HOST_CALLER }, target).then(() => {
      const now = this.deps.starts.get(row.id)
      if (told && now?.outcome === 'failed') this.deps.failed(now, now.why)
      this.deps.news(row.project)
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([run, new Promise<void>((done) => (timer = setTimeout(done, ANSWER_WITHIN_MS)))])
    clearTimeout(timer)
    told = true
    const state = this.#state(this.deps.starts.get(row.id) ?? row)
    return state.phase === 'failed' ? { ok: false, why: state.why || START_SAYS.notPut } : { ok: true, agent }
  }

  /** One start as it stands. */
  state(project: number, id: number): StartState | null {
    const row = this.deps.starts.get(id)
    return row && row.project === project ? this.#state(row) : null
  }

  #state(row: StartRow): StartState {
    const at = row.place?.kehikko ? this.deps.kehikkoAt(row.project, row.place.kehikko) : null
    return {
      id: row.id,
      agent: row.agent,
      title: row.title,
      ...phaseOf(row, this.deps.starts.now()),
      where: at?.name ?? null,
      session: row.conversation ?? row.handle,
      at: row.at,
      ...(row.outcome === 'making' ? { making: true } : {}),
      ...(row.works ? { works: row.works } : {}),
      ...(row.stopped !== null ? { stopped: true, ...(row.stopSaid ? { stopSaid: row.stopSaid } : {}) } : {}),
    }
  }

  /* ---- from a module's server ---- */

  /** A module's server calls, for the conversation its token names. `asked`: the project the question names, when it does. */
  async server(module: string, raw: unknown, asked: { named: boolean; project: string | null }): Promise<ServicesCallResult> {
    const token = raw && typeof raw === 'object' ? (raw as { token?: unknown }).token : undefined
    const found = typeof token === 'string' ? await this.deps.resolve(token).catch(() => ({ here: null })) : { here: null }
    const here = found.here?.via === 'token' && found.here.module ? found.here : null
    const call = readServiceCall(raw, { kind: 'server', placed: here !== null })
    if (!call.ok) return call.result
    const by = here!
    if (asked.named && asked.project !== by.project.path) return callDeclined(START_SAYS.elsewhere)
    if (!by.conversation) return callDeclined(START_SAYS.unnamed)
    /* A stop (2.125.0): for the conversation the token names, within no start limit — stopping starts nothing. */
    if (isStop(call)) return this.#stop(by.project.id, module, call, { module, session: sessionIdOf(by.conversation, token as string) })
    if (!isStart(call)) return callUnavailable(SERVICE_CALL_SAYS.none)
    const who = { module: by.module!, conversation: by.conversation, token: token as string }
    const may = await this.#mayAsk(who, by.project.id)
    if ('refused' in may) return callDeclined(may.refused)
    const tree = may.tree
    const root = this.deps.pathOf(by.project.id)
    if (!root) return callDeclined(START_SAYS.noProject)
    /* One start path: where it works (the space it names, the step's own, else this conversation's own space), held to its subtree. */
    const own = placeSpaceIds(placeOf(by))
    const target = this.#target(by.project.id, root, module, call, own)
    if (!target.ok) return target.result
    const outside = this.#outside(root, own, target.at)
    if (outside) return callDeclined(outside)
    const picked = this.deps.taskAgent(by.project.id, root, this.deps.kehikkoAt(by.project.id, by.key)?.key ?? null)
    if (!picked?.agent) return picked?.choose.length ? callDeclined(START_SAYS.unpicked(picked)) : callUnavailable(START_SAYS.noAgent)
    const cannot = this.#cannotPrepare(root, call, picked.agent)
    if (cannot) return callDeclined(cannot)
    const { title, brief } = bodyOf(call)
    const asker = { module: who.module, session: sessionIdOf(who.conversation, who.token) }
    const limits = this.#limitsOf(tree)
    const atWork = await this.#atWork(by.project.id, root, tree, limits)
    /* The person may have said Never while they were asked about. */
    if (this.deps.rule() === 'never') return callDeclined(START_SAYS.never)
    const claimed = this.deps.starts.byConversation(
      { project: by.project.id, module, asker, agent: picked.agent, title, brief, place: placeOf(by), folder: runsIn(root).folder, step: target.at && 'step' in target.at ? target.at.step.step : null, making: this.#makes(target.at), parent: tree, prepared: preparedKey(call.body) },
      atWork,
      limits,
    )
    if (!claimed.ok) return callDeclined(claimed.why)
    this.#markPrepared(claimed.row.id, call, module)
    const told = () => {
      this.#tell(by.project.id)
      this.deps.news(by.project.id)
    }
    const going = this.#go(claimed.row, call, { module, session: asker.session }, target.at, WAKE_FOR_CONVERSATION_MS).then((result) => {
      told()
      return result
    })
    if (!this.#makes(target.at)) return going
    /* Its space and worktree may take a minute or two: said in the Inbox while they are made, and accepted if they are not made in time. */
    told()
    let timer: ReturnType<typeof setTimeout> | undefined
    const early = await Promise.race([going, new Promise<null>((done) => (timer = setTimeout(() => done(null), this.deps.makingAnswerMs ?? MAKING_ANSWER_MS)))])
    clearTimeout(timer)
    return early ?? ACCEPTED
  }

  /**
   * Why a conversation may start none at all, or null: the person's rule, and that it was started itself.
   * When it may be one whose conversation is not known, that one is looked for first: found, it is known
   * by its token, and no longer a doubt about another.
   */
  async #mayAsk(who: Seen, project: number): Promise<{ refused: string } | { tree: TreeAt }> {
    const { starts } = this.deps
    if (this.deps.rule() === 'never') return { refused: START_SAYS.never }
    void project
    if (starts.wasStarted(who) === 'perhaps') await Promise.all(starts.inDoubt(who).slice(0, LOOKED_FOR).map((row) => this.#find(row)))
    const was = starts.wasStarted(who)
    if (was === 'yes') {
      /* What a parent started starts further while the person's depth lets it, and only then (protocol 2.128.0). */
      const row = starts.rowOf(who)
      const of = row?.parent != null ? (this.deps.parentOf?.(row.parent) ?? null) : null
      if (!row || row.parent === null || !of) return { refused: START_SAYS.depth }
      if (!of.on || row.stopped !== null) return { refused: ORCHESTRATOR_START_SAYS.stopped }
      if (row.depth >= of.depth) return { refused: ORCHESTRATOR_START_SAYS.depth(of.depth) }
      return { tree: { id: row.parent, depth: row.depth + 1 } }
    }
    return was === 'perhaps' ? { refused: START_SAYS.perhapsDepth } : { tree: null }
  }

  /** The person's limits for parents, for a start a parent made, counted under its topmost running parent; undefined for any other. */
  #limitsOf(tree: TreeAt): TreeLimits | undefined {
    const of = tree ? (this.deps.parentOf?.(tree.id) ?? null) : null
    return of ? { running: of.atWork, hour: of.startsAnHour, top: of.top } : undefined
  }

  /**
   * Which of the conversations started in a project are at work, each asked of its module now; one nothing
   * says it of is taken to be. The newest are asked first, so many at once, and no more once there is no
   * room for another: the ones left count as at work, which changes nothing then.
   */
  async #atWork(project: number, root: string, tree: TreeAt = null, limits?: TreeLimits): Promise<ReadonlyMap<number, boolean>> {
    const rows = (tree && limits ? this.deps.starts.underParents(project, limits.top) : this.deps.starts.maybeAtWork(project, null)).reverse()
    const most = limits?.running ?? this.deps.starts.most().running
    const working = async (row: StartRow, token: string) => (await this.deps.atWork({ module: row.agent.module, token, project: root })) !== 'no'
    const ask = async (row: StartRow): Promise<[number, boolean]> => {
      const { phase } = phaseOf(row, this.deps.starts.now())
      if (phase === 'starting') return [row.id, true]
      const token = row.token ?? (await this.#find(row))
      /* Its module said it failed, and it may run on all the same: as whichever it may be does. None: it is not there. */
      if (phase === 'failed' && token === null) {
        const maybe = await Promise.all(this.#tokens(row, true).map((one) => working(row, one)))
        return [row.id, maybe.includes(true)]
      }
      /* Never said to have started, and found nowhere: it holds its place for an hour, not for the day. */
      if (token === null && phase === 'unknown') return [row.id, this.deps.starts.now() - row.at <= START_LIMITS.hourMs]
      return [row.id, token === null || (await working(row, token))]
    }
    const found = new Map<number, boolean>()
    const full = () => [...found.values()].filter(Boolean).length >= most
    for (let from = 0; from < rows.length && !full(); from += ASKED_AT_ONCE) {
      for (const [id, working] of await Promise.all(rows.slice(from, from + ASKED_AT_ONCE).map(ask))) found.set(id, working)
    }
    return found
  }

  /**
   * The place token of a start's conversation, by the start's row: the row's own, or one found as `#find` finds it
   * and bound to the row. Null when none is found. Whose turn a step is asks it (`stepStatus.ts`), so a start
   * whose row has no token yet is asked about as one the relay found.
   */
  async tokenOf(id: number): Promise<string | null> {
    const row = this.deps.starts.get(id)
    if (!row) return null
    return row.token ?? (await this.#find(row))
  }

  /** The token of a conversation that was started: one its module issued since, whose record is about it. Kept. */
  async #find(row: StartRow): Promise<string | null> {
    /* Nothing was said to know it by. */
    if (row.handle === null && row.conversation === null) return null
    const said = await Promise.all(this.#tokens(row).map(async (token) => ({ token, here: (await this.deps.resolve(token).catch(() => ({ here: null }))).here })))
    const one = said.find(({ here }) => here?.via === 'token' && here.conversation && (here.conversation === row.conversation || here.conversation === row.handle))
    if (one) this.deps.starts.bound(row.id, one.token)
    return one?.token ?? null
  }

  #tokens(row: StartRow, whileIt = false): string[] {
    const uid = this.deps.uidOf(row.project)
    return uid ? this.deps.starts.tokensSince(uid, row, whileIt) : []
  }

  /* ---- for a parent space (protocol 2.128.0) ---- */

  /**
   * A start a parent space's conversation asked for at the host's door (`start_in_space`): the asker is that
   * conversation, the person's limits for parents apply under the topmost running parent above it, a step's space and
   * worktree are made as for any start for a step, and the same ten-minute window holds. A run a parent started that
   * is itself a parent starts one deeper, while the person's depth lets it. Never with Never.
   */
  async parent(ask: ParentStart): Promise<ParentStarted> {
    const declined = (why: string): ParentStarted => ({ outcome: 'declined', why })
    if (this.deps.rule() === 'never') return declined(START_SAYS.never)
    const of = this.deps.parentOf?.(ask.parent) ?? null
    if (!of) return declined('Only a space’s own conversation starts work in its sub-spaces.')
    if (!of.on) return declined(ORCHESTRATOR_START_SAYS.stopped)
    const was = this.deps.starts.rowOf(ask.who)
    if (was && was.stopped !== null) return declined(ORCHESTRATOR_START_SAYS.stopped)
    const depth = was && was.parent !== null ? was.depth + 1 : 1
    if (depth > of.depth) return declined(ORCHESTRATOR_START_SAYS.depth(of.depth))
    const tree: TreeAt = { id: ask.parent, depth }
    const root = this.deps.pathOf(ask.project)
    if (!root) return declined(START_SAYS.noProject)
    const call = readServiceCall(
      { service: AGENT_TASKS, op: 'start', body: { title: ask.title, brief: ask.brief, ...(ask.step ? { step: { epic: ask.step.epic, id: ask.step.id } } : { space: [...ask.space] }) }, token: ask.who.token },
      { kind: 'server', placed: true },
    )
    if (!call.ok) return declined(call.result.why)
    const module = ask.step?.module ?? ask.who.module
    /* One start path: the parent's own space is whose subtree it may start in, as for any conversation. */
    const target = this.#target(ask.project, root, module, call, of.space)
    if (!target.ok) return declined(target.result.why)
    const outside = this.#outside(root, of.space, target.at)
    if (outside) return declined(outside)
    /* One space has one kehikko: the work starts on the sub-space's own. */
    const at = this.deps.kehikkoAt(ask.project, null, ask.space)
    const picked = this.deps.taskAgent(ask.project, root, at?.key ?? null)
    if (!picked?.agent) return declined(START_SAYS.unpicked(picked))
    const place = conversationPlaceSchema.safeParse({ epic: ask.space[0], parts: ask.space.length > 1 ? [ask.space[1]] : [], kehikko: at?.key ?? null, space: [...ask.space] })
    const asker = { module: ask.who.module, session: sessionIdOf(ask.who.conversation, ask.who.token) }
    const limits = this.#limitsOf(tree)
    const atWork = await this.#atWork(ask.project, root, tree, limits)
    if (this.deps.rule() === 'never') return declined(START_SAYS.never)
    const claimed = this.deps.starts.byConversation(
      { project: ask.project, module, asker, agent: picked.agent, title: ask.title, brief: ask.brief, place: place.success ? place.data : null, folder: runsIn(root).folder, step: target.at && 'step' in target.at ? target.at.step.step : null, making: this.#makes(target.at), parent: tree },
      atWork,
      limits,
    )
    if (!claimed.ok) return 'limit' in claimed ? { outcome: 'limit', limit: claimed.limit, why: claimed.why } : declined(claimed.why)
    const told = () => {
      this.#tell(ask.project)
      this.deps.news(ask.project)
    }
    told()
    const going = this.#go(claimed.row, call, { module, session: asker.session }, target.at, WAKE_FOR_CONVERSATION_MS).then((result) => {
      told()
      return result
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const early = await Promise.race([going, new Promise<null>((done) => (timer = setTimeout(() => done(null), this.deps.makingAnswerMs ?? MAKING_ANSWER_MS)))])
    clearTimeout(timer)
    const row = this.deps.starts.get(claimed.row.id) ?? claimed.row
    if (early && early.outcome !== 'answered') return declined(early.why || row.why)
    return { outcome: 'started', row, why: '' }
  }

  /* ---- a draft's conversation, which only reads (protocol 2.126.0) ---- */

  /**
   * The conversations open now that only read for a module's draft: the newest start per draft, not failed, not
   * stopped, whose conversation is known — what the page shows beneath that module's container, framed as its agent's
   * view. A draft closed (`stop { forDraft }`) leaves this list at once.
   */
  drafts(project: number): DraftConversation[] {
    const rows = this.deps.starts.since(project, this.deps.starts.now() - DRAFT_KEPT_MS).filter((row) => row.prepare && row.draft && row.stopped === null && row.outcome !== 'failed')
    const newest = new Map<string, StartRow>()
    for (const row of rows) newest.set(`${row.module}\n${row.draft!.id}`, row)
    return [...newest.values()].flatMap((row) => {
      const session = row.conversation ?? row.handle
      return session ? [{ id: row.id, module: row.module, draft: row.draft!, agent: row.agent, session }] : []
    })
  }

  /* ---- a module's stop of a conversation it started (protocol 2.125.0) ---- */

  /** This host's record of what it started in a project, as a stop reads it: who asked, the conversation, its step. Oldest first. */
  #started(project: number): { record: StartedRecord; row: StartRow }[] {
    return this.deps.starts.since(project, 0).flatMap((row) => {
      const session = row.conversation ?? row.handle
      return session ? [{ record: { module: row.module, session, step: row.step ? { epic: row.step.epic, id: row.step.id } : null, draft: row.draft?.id ?? null, space: row.space }, row }] : []
    })
  }

  /** Which conversation a stop is for, and the start that is (`stopTarget`): only one this module started. */
  #stopTarget(project: number, module: string, call: Call): { ok: true; session: string; row: StartRow | null } | { ok: false; result: ServicesCallResult } {
    const started = this.#started(project)
    const target = stopTarget(call.body, module, started.map((one) => one.record))
    if (!target.ok) return target
    const row = started.findLast((one) => one.record.module === module && one.record.session === target.session)?.row ?? null
    return { ok: true, session: target.session, row }
  }

  /**
   * Relay a stop to the agent module that runs the conversation, at its `stop` route, as this host's own: the
   * project, the session and the reason are the host's. Nothing is relayed for a conversation this module did not
   * start (`notYours`), and an agent with no `stop` route is answered `cannot` here.
   */
  async #stop(project: number, module: string, call: Call, asker: ServiceAsker): Promise<ServicesCallResult> {
    const target = this.#stopTarget(project, module, call)
    if (!target.ok) return target.result
    const root = this.deps.pathOf(project)
    if (!root) return callDeclined(START_SAYS.noProject)
    const agent = target.row?.agent.module
    const provider = agent ? this.deps.providers(AGENT_TASKS, root).find((one) => one.module === agent) : undefined
    const path = provider ? tasksStop(serviceDescriptor(AGENT_TASKS, provider.descriptor)) : null
    if (!provider || !path) return stopCannotNoRoute()
    const origin = await this.deps.originOf(provider.module).catch(() => null)
    if (!origin) return callUnavailable(SERVICE_CALL_SAYS.none)
    const request = serviceRequest(call, { project: root, session: target.session, why: STOP_SAYS.reason }, asker)
    if (!request) return callDeclined(START_SAYS.notPut)
    const relayed = await because(`agent.tasks.stop for ${asker.module}`, () =>
      relayServiceCall({ origin, path, spec: call.spec, request, pass: mintServerPass(), ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}) }),
    )
    return relayed.result
  }

  /** The person pressed Stop in the dialog: the stop relayed, and what came of it said as the dialog's outcome. */
  async #stopPressed(project: number, module: string, call: Call): Promise<StartState> {
    const target = this.#stopTarget(project, module, call)
    const row = target.ok ? target.row : null
    /* Protocol 2.126.0: a draft closed — its conversation leaves the page at once, whatever its agent answers; it only read. */
    if (row && call.body.forDraft !== undefined) {
      this.deps.starts.stopped([row.id])
      this.deps.news(project)
    }
    const result = await this.#stop(project, module, call, { module })
    const answer = result.answer as { outcome?: string; why?: string } | null
    const outcome = answer?.outcome === 'stopped' ? 'stopped' : result.outcome === 'answered' ? (answer?.outcome === 'notYours' ? 'notYours' : 'cannot') : 'cannot'
    const why = answer?.why || result.why || STOP_SAYS.cannot
    return {
      id: row?.id ?? 0,
      agent: row?.agent ?? { module: '', name: '' },
      title: row?.title ?? '',
      phase: outcome === 'stopped' ? 'started' : 'failed',
      why,
      where: null,
      session: null,
      at: this.deps.starts.now(),
      stop: { outcome, why },
    }
  }

  /**
   * The person stopped a parent space: every run of its tree that may be at work is held (its line says so, with
   * Open), and its module is asked to stop it where it offers `agent.tasks` `stop` (protocol 2.122.0). What each said,
   * by row: `stopped`, `gone`, `cannot` (with why), or `none` where the module offers no stop — the hold stands either way.
   */
  async stopTree(project: number, parent: number, why: string, only?: number): Promise<{ id: number; outcome: 'stopped' | 'gone' | 'cannot' | 'none'; why: string }[]> {
    const { starts } = this.deps
    /* `only`: one run, the person's Take back of that start. */
    const rows = starts.maybeAtWork(project, parent).filter((row) => only === undefined || row.id === only)
    starts.stopped(rows.map((row) => row.id))
    this.#tell(project)
    this.deps.news(project)
    const root = this.deps.pathOf(project)
    const said = await Promise.all(
      rows.map(async (row) => {
        const session = row.conversation ?? row.handle
        const provider = root ? this.deps.providers(AGENT_TASKS, root).find((one) => one.module === row.agent.module) : undefined
        const path = provider ? tasksStop(serviceDescriptor(AGENT_TASKS, provider.descriptor)) : null
        const origin = path ? await this.deps.originOf(row.agent.module).catch(() => null) : null
        if (!session || !path || !origin) return { id: row.id, outcome: 'none' as const, why: `${row.agent.name} can’t stop a run yet; Kehikot holds it apart instead.` }
        const said = await askStop({ origin, path, project: root ?? row.folder, session, why, ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}) })
        return { id: row.id, ...said }
      }),
    )
    /* Each run's line in the Inbox says what its module said, in words: stopped, or why not and that it is held (host slice H3). */
    for (const one of said) {
      const row = rows.find((r) => r.id === one.id)!
      starts.stopSaid(one.id, one.outcome === 'stopped' || one.outcome === 'gone' ? `${row.agent.name} stopped it.` : `${row.agent.name} could not stop it: ${one.why || 'it did not say why.'} Kehikot holds it apart.`)
    }
    if (said.length) this.#tell(project)
    return said
  }

  /** The person resumed a parent space: its tree's runs are no longer held. */
  unstopTree(project: number, parent: number): void {
    this.deps.starts.unstopped(project, parent)
    this.#tell(project)
    this.deps.news(project)
  }


  /* ---- a step's space and worktree, then the relay, and what comes of it ---- */

  /** A start, under its row: for a step, its space and worktree first, and nothing is sent when they cannot be had. */
  async #go(row: StartRow, call: Call, asker: ServiceAsker, target: StartTarget, wakeMs?: number): Promise<ServicesCallResult> {
    if (!target || !this.#makes(target)) return this.#run(row, call, asker, wakeMs)
    const had = await this.#make(row, target)
    if (!had.ok) return had.result
    return this.#run(had.row, call, asker, wakeMs, had.sent)
  }

  /** Where a start works, had for a start whose row says it is making it: a step's own space and its worktree, or a space's worktree. Fails closed. */
  async #make(row: StartRow, target: Exclude<StartTarget, null>): Promise<{ ok: true; row: StartRow; sent: { folder: string; branch: string; space: string[] } | null } | { ok: false; result: ServicesCallResult }> {
    const { starts } = this.deps
    const failed = (why: string) => {
      starts.ended(row.id, 'failed', why.slice(0, LIMITS.REASON))
      return { ok: false as const, result: callUnavailable(why.slice(0, LIMITS.REASON)) }
    }
    if (!this.deps.steps) return failed(SERVICE_CALL_SAYS.noStep)
    const under = 'step' in target ? target.step.under : target.space
    /* A start a parent made may stand on its blocker's unmerged branch, where the link is marked so. */
    const stack = row.parent !== null ? (this.deps.stackOn?.(row.project, [under, ...(row.place?.space ? [row.place.space] : [])]) ?? null) : null
    /* Past the person's limit of folders, one more only for a start the person pressed, whose dialog said so. */
    const making: Promise<StepMade | { ok: false; why: string }> =
      'step' in target
        ? this.deps.steps.make(row.project, target.step, row.module, stack?.branch, row.asker === null)
        : this.deps.steps.makeIn!(row.project, target.space, row.module, stack?.branch, row.asker === null)
    const made = await making.catch((error: unknown) => ({ ok: false as const, why: STEP_SAYS.failed(error instanceof Error ? error.message : String(error)) }))
    if (!made.ok) return failed(made.why)
    if (stack && made.checkout?.outcome === 'made') this.deps.stacked?.(row.project, row.id, stack.blocker, stack.branch)
    const root = this.deps.pathOf(row.project) ?? row.folder
    const takes = made.checkout !== null && this.#takes(root, [row.agent]).length > 0
    const space = made.space
    const place = conversationPlaceSchema.safeParse({ epic: space[0] ?? null, parts: space.length > 1 ? [space[1]] : [], kehikko: row.place?.kehikko ?? null, ...(space.length ? { space } : {}) })
    const works = worksSaid(made.checkout, row.agent.name, takes, space)
    if (!starts.made(row.id, { space, checkout: made.checkout?.id ?? null, place: place.success ? place.data : row.place, works })) {
      return { ok: false, result: callUnavailable(STEP_SAYS.stopped) }
    }
    return { ok: true, row: starts.get(row.id) ?? row, sent: { ...(takes && made.checkout ? { folder: made.checkout.folder, branch: made.checkout.branch } : { folder: '', branch: '' }), space } }
  }

  /** The agent brought up when it is not running, and the call handed to it as this host's own. Its row says what came of it. */
  async #run(row: StartRow, call: Call, asker: ServiceAsker, wakeMs?: number, sent: { folder: string; branch: string; space: string[] } | null = null): Promise<ServicesCallResult> {
    try {
      return await this.#relay(row, call, asker, wakeMs, sent)
    } catch (error) {
      this.deps.starts.ended(row.id, 'unknown', `${row.agent.name} could not be asked: ${error instanceof Error ? error.message : String(error)}.`.slice(0, LIMITS.REASON))
      return callUnavailable(SERVICE_CALL_SAYS.silent)
    }
  }

  async #relay(row: StartRow, call: Call, asker: ServiceAsker, wakeMs: number | undefined, sent: { folder: string; branch: string; space: string[] } | null): Promise<ServicesCallResult> {
    const { starts } = this.deps
    /* Nothing was sent: the start failed, and may be tried again. */
    const unsent = (why: string, told: string): ServicesCallResult => {
      starts.ended(row.id, 'failed', why.slice(0, LIMITS.REASON))
      return callUnavailable(told)
    }
    const up = await this.deps.wake(row.agent.module, wakeMs)
    if (!up.ok) return unsent(up.why, 'The agent that would do it is not running, and did not come up in time. Ask again in a moment.')
    const root = row.folder
    const provider = this.deps.providers(call.service, root).find((one) => one.module === row.agent.module)
    const descriptor = provider ? serviceDescriptor(AGENT_TASKS, provider.descriptor) : null
    const origin = provider ? await this.deps.originOf(provider.module) : null
    if (!descriptor || !origin) return unsent(`${row.agent.name} cannot start it now: it is not running here, or its version is too old to take one.`, SERVICE_CALL_SAYS.none)
    /* Protocol 2.126.0: never sent as one that writes. */
    const cannot = prepareRefused(call.body, descriptor, row.agent.name)
    if (cannot) return unsent(cannot, cannot)
    /* The folder and branch go only to an agent that takes them; to any other, nothing of the kind (`taskTaken`). */
    const there = sent?.folder && tasksTake(descriptor, 'folder') ? { folder: sent.folder, branch: sent.branch } : {}
    /* Protocol 2.138.0: the space it works in, as this host decided it, to every agent. */
    const request = serviceRequest(call, { project: this.deps.pathOf(row.project) ?? root, place: row.place, ...there, ...(sent ? { space: sent.space } : {}) }, asker, descriptor.takes ?? [])
    if (!request) return unsent(START_SAYS.notPut, START_SAYS.notPut)
    const reason = `agent.tasks.start for ${asker.module}, ${asker.session ? 'asked by a conversation' : 'the person pressed'}`
    const relayed = await because(reason, () =>
      relayServiceCall({ origin, path: descriptor.start, spec: call.spec, request, pass: mintServerPass(), ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}) }),
    )
    this.#became(row, relayed)
    return relayed.result
  }

  #became(row: StartRow, { result, whole }: Relayed): void {
    const { starts } = this.deps
    const said = (verb: string, why: string) => `${row.agent.name} ${verb}: ${why.replace(/\.$/, '')}.`.slice(0, LIMITS.REASON)
    if (result.outcome === 'unavailable') return starts.ended(row.id, 'unknown', said('may not have started it', result.why))
    if (result.outcome === 'declined') return starts.ended(row.id, 'failed', said('didn’t start it', result.why))
    const got = agentTaskStartResult.safeParse(whole)
    if (!got.success) return starts.ended(row.id, 'unknown', said('may not have started it', SERVICE_CALL_SAYS.unreadable))
    if (got.data.outcome === 'declined') return starts.ended(row.id, 'failed', said('didn’t start it', got.data.why || 'it gave no reason'))
    if (!got.data.session) return starts.ended(row.id, 'unknown', `${row.agent.name} said it started it, and not which conversation that is. Look in its container.`)
    starts.answered(row.id, got.data.session, got.data.pending)
    this.#lookFor(starts.get(row.id))
  }

  /** The conversation of a start whose module just said what became of it: its record is read while it names it so, since it may go on under another id from here. */
  #lookFor(row: StartRow | null): void {
    if (row?.asker && row.token === null && row.outcome !== 'accepted') void this.#find(row).catch(() => null)
  }

  /** What became of a start its module accepted (`tasks.report`). True when it was one of these, whichever run of the host made it. */
  reported(module: string, report: TasksReportParams): boolean {
    const row = this.deps.starts.reported(module, report)
    if (!row) return false
    this.#lookFor(row)
    if (row.asker) this.#tell(row.project)
    else if (row.outcome === 'failed') this.deps.failed(row, row.why)
    this.deps.news(row.project)
    return true
  }

  /** A conversation was heard of with its token: whether it is one that was started is remembered by that. */
  saw(here: Here | null, token: string): void {
    if (here?.via === 'token' && here.module && here.conversation) this.deps.starts.saw({ module: here.module, conversation: here.conversation, token })
  }

  /** A project's lines, said again as they are. */
  restate(project: number): void {
    this.#tell(project)
  }

  /** The Inbox's lines for what conversations started in a project: whole, as every list of the host's is. */
  #tell(project: number): void {
    const { starts } = this.deps
    const rows = starts.startedByConversations(project, starts.now() - STARTS_LISTED_MS).slice(-LIMITS.ACTIVITY_ITEMS)
    this.deps.list(
      project,
      rows.flatMap((row): ActivityItem[] => {
        const state = this.#state(row)
        /* Not answered yet: nothing to say of it — unless its step's worktree is being made, which takes a while. */
        if (state.phase === 'starting' && row.handle === null && !state.making) return []
        const place = row.place
        return [
          {
            id: startItemId(row.id),
            state: state.making ? 'working' : 'done',
            label: startLabel(state),
            detail: startDetail({ by: this.deps.nameOf(row.asker!.module), session: row.asker!.session, through: this.deps.nameOf(row.module) }, state.stopSaid || state.why || state.works || ''),
            ...(place ? { place: { ...(place.epic ? { epic: place.epic, ...(place.parts.length ? { parts: [...place.parts] } : {}) } : {}), ...(place.kehikko ? { kehikko: place.kehikko } : {}) } } : {}),
            since: row.at,
            priority: 'low',
          },
        ]
      }),
    )
  }
}

/** How long a draft's conversation is offered beneath its module: a day, like the starts listed. */
export const DRAFT_KEPT_MS = 24 * 60 * 60_000

/** A conversation that only reads for a module's draft, as the page shows it beneath that module (protocol 2.126.0). */
export interface DraftConversation {
  id: number
  /** The module whose draft it is: the one that asked. */
  module: string
  draft: TaskDraft
  agent: { module: string; name: string }
  session: string
}

/** Who asked when the host itself started one (rows from before protocol 2.128.0): the host's own id. */
export const HOST_ASKER = 'kehikko'

/** How long a module is given to say it stopped a run. */
const STOP_ANSWER_MS = 8000

/** `agent.tasks` `stop` (protocol 2.122.0), asked as this host's own (`vouchHost`): what the module said, read with the protocol's reader. */
async function askStop(ask: { origin: string; path: string; project: string; session: string; why: string; fetch?: typeof fetch }): Promise<{ outcome: 'stopped' | 'gone' | 'cannot'; why: string }> {
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), STOP_ANSWER_MS)
  try {
    const response = await (ask.fetch ?? fetch)(`${new URL(ask.origin).origin}${ask.path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: mintServerPass() },
      body: JSON.stringify({ project: ask.project, session: ask.session.slice(0, 128), why: ask.why.slice(0, LIMITS.REASON) }),
      redirect: 'error',
      signal: control.signal,
    })
    const read = agentTaskStopResult.safeParse(await response.json().catch(() => null))
    return read.success ? { outcome: read.data.outcome, why: read.data.why } : { outcome: 'cannot', why: 'Its answer could not be read; Kehikot holds the run apart instead.' }
  } catch {
    return { outcome: 'cannot', why: 'It did not answer; Kehikot holds the run apart instead.' }
  } finally {
    clearTimeout(timer)
  }
}


/** A conversation's place, as one started for it is filed: its own. */
function placeOf(here: Here): ConversationPlace | null {
  const place = conversationPlaceSchema.safeParse({ epic: here.epic, parts: here.parts, kehikko: here.key, ...(here.epic && here.space?.length ? { space: here.space } : {}) })
  return place.success ? place.data : null
}
